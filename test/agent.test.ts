import { describe, expect, it } from "vitest";
import { type AgentEvent, runAgent } from "../src/agent.js";
import { type AppConfig, configFromEnv, createApp } from "../src/app.js";
import { RateLimiter } from "../src/ratelimit.js";
import { connect, fakeFetch } from "./helpers.js";

/** Scripted Gemini: returns the queued responses in order and records each request body. */
function fakeGemini(responses: unknown[]) {
  const requests: any[] = [];
  const fetch = async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    const next = responses.shift();
    if (!next) throw new Error("no more scripted responses");
    return new Response(JSON.stringify(next), { status: 200 });
  };
  return { fetch, requests };
}

const call = (name: string, args: unknown) => ({
  candidates: [{ content: { role: "model", parts: [{ functionCall: { name, args }, thoughtSignature: "sig-1" }] } }],
  usageMetadata: { totalTokenCount: 100 },
});
const say = (text: string) => ({
  candidates: [{ content: { role: "model", parts: [{ text }] } }],
  usageMetadata: { totalTokenCount: 50 },
});

describe("runAgent", () => {
  it("lists MCP tools, runs the model's tool call and returns the answer", async () => {
    const { client } = await connect();
    const g = fakeGemini([call("get_trial", { nctId: "NCT04280705" }), say("ACTT is a phase 3 trial.")]);
    const events: AgentEvent[] = [];
    await runAgent({
      question: "What is NCT04280705?",
      client,
      gemini: { apiKey: "k", model: "m", fetch: g.fetch },
      onEvent: (e) => void events.push(e),
    });

    expect(events.map((e) => e.type)).toEqual(["tool_call", "tool_result", "answer"]);
    expect(events[1]).toMatchObject({ name: "get_trial", ok: true });
    expect(events[2]).toMatchObject({ text: "ACTT is a phase 3 trial.", steps: 1, tokens: 150 });

    // tools reach Gemini as JSON Schema straight from tools/list
    const decls = g.requests[0].tools[0].functionDeclarations;
    expect(decls.map((d: any) => d.name).sort()).toEqual([
      "check_eligibility",
      "drug_label",
      "get_trial",
      "search_trials",
    ]);
    expect(decls[0].parametersJsonSchema.type).toBe("object");
    // second request carries the model turn verbatim (thought signature) and the tool result
    const second = g.requests[1].contents;
    expect(second[1].parts[0].thoughtSignature).toBe("sig-1");
    expect(second[2].parts[0].functionResponse.response.result.nctId).toBe("NCT04280705");
  });

  it("passes tool errors back to the model instead of failing", async () => {
    const { client } = await connect();
    const g = fakeGemini([call("get_trial", { nctId: "NCT99999999" }), say("I could not find that trial.")]);
    const events: AgentEvent[] = [];
    await runAgent({
      question: "q",
      client,
      gemini: { apiKey: "k", model: "m", fetch: g.fetch },
      onEvent: (e) => void events.push(e),
    });
    expect(events[1]).toMatchObject({ type: "tool_result", ok: false });
    expect(g.requests[1].contents[2].parts[0].functionResponse.response.error).toBeDefined();
  });

  it("stops calling tools after maxSteps and forces an answer", async () => {
    const { client } = await connect();
    const g = fakeGemini([
      call("get_trial", { nctId: "NCT04280705" }),
      call("get_trial", { nctId: "NCT04280705" }),
      say("Final answer."),
    ]);
    const events: AgentEvent[] = [];
    await runAgent({
      question: "q",
      client,
      gemini: { apiKey: "k", model: "m", fetch: g.fetch },
      maxSteps: 2,
      onEvent: (e) => void events.push(e),
    });
    expect(g.requests).toHaveLength(3);
    expect(g.requests[2].tools).toBeUndefined(); // last round: no tools offered
    expect(events.at(-1)).toMatchObject({ type: "answer", text: "Final answer." });
  });
});

describe("/api/chat", () => {
  const cfg = (gemini: AppConfig["gemini"], perIp = 5): AppConfig => ({
    ...configFromEnv({}),
    gemini,
    trustProxy: true,
    http: { fetch: fakeFetch(), retries: 0 },
    chatLimits: { perIp, windowMs: 3_600_000, dailyCap: 100 },
  });
  const post = (app: ReturnType<typeof createApp>, question: string) =>
    app.request("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "9.9.9.9" },
      body: JSON.stringify({ question }),
    });

  it("streams agent events as NDJSON", async () => {
    const g = fakeGemini([
      call("drug_label", { name: "Ozempic", sections: ["boxed_warning"] }),
      say("Thyroid C-cell tumors."),
    ]);
    const res = await post(createApp(cfg({ apiKey: "k", model: "m", fetch: g.fetch })), "Ozempic boxed warning?");
    expect(res.headers.get("content-type")).toContain("ndjson");
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .filter((e) => e.type !== "ping");
    expect(events.map((e) => e.type)).toEqual(["tool_call", "tool_result", "answer"]);
  });

  it("validates the question and rate limits per IP", async () => {
    const g = fakeGemini([say("a"), say("b")]);
    const app = createApp(cfg({ apiKey: "k", model: "m", fetch: g.fetch }, 1));
    expect((await post(app, "x")).status).toBe(400);
    expect((await post(app, "first question")).status).toBe(200);
    expect((await post(app, "second question")).status).toBe(429);
  });
});

describe("RateLimiter", () => {
  it("enforces the daily cap across IPs and resets the next day", () => {
    let now = Date.parse("2026-12-09T10:00:00Z");
    const rl = new RateLimiter({ perIp: 10, windowMs: 60_000, dailyCap: 2 }, () => now);
    expect(rl.check("a").ok).toBe(true);
    expect(rl.check("b").ok).toBe(true);
    const capped = rl.check("c");
    expect(capped.ok).toBe(false);
    now = Date.parse("2026-12-10T00:00:01Z");
    expect(rl.check("c").ok).toBe(true);
  });

  it("frees a slot when the window slides", () => {
    let now = 0;
    const rl = new RateLimiter({ perIp: 1, windowMs: 1000, dailyCap: 100 }, () => now);
    expect(rl.check("a").ok).toBe(true);
    expect(rl.check("a").ok).toBe(false);
    now = 1001;
    expect(rl.check("a").ok).toBe(true);
  });
});
