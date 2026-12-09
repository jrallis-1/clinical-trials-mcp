/**
 * A small tool-using agent: Gemini decides, the MCP server acts.
 *
 * The agent is a real MCP client. It discovers tools with tools/list and runs them with
 * tools/call, so it would work unchanged against any MCP server. Gemini gets each tool's JSON
 * Schema as-is (parametersJsonSchema), with no hand-written schema adapter.
 */
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { FetchLike } from "./clients/http.js";

export interface GeminiConfig {
  apiKey: string;
  model: string;
  fetch?: FetchLike;
}

export type AgentEvent =
  | { type: "tool_call"; step: number; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; step: number; name: string; ok: boolean; ms: number; result: unknown }
  | { type: "answer"; text: string; steps: number; tokens?: number }
  | { type: "error"; message: string };

const SYSTEM = `You help people explore public clinical research data with tools for ClinicalTrials.gov and FDA drug labels.
- State only facts that came from tool results in this conversation. Never answer from memory: if you have not called a tool yet, call one. If the tools did not return it, say it was not found.
- Never invent trial ids, numbers or label text.
- Cite what you used: trial URLs (https://clinicaltrials.gov/study/NCT...) and label links.
- For eligibility, use check_eligibility and say clearly it is a pre-screen; the study team decides.
- Never ask for names or other identifiers. Age, sex and healthy-volunteer status are enough.
- For drug labels, link the DailyMed URL the tool returns.
- This is research information, not medical advice. Keep answers short and structured.
- Format: plain Markdown (short headings, bullets, bold, simple tables). No LaTeX or math notation: write "eGFR < 30 mL/min/1.73 m2".`;

const MAX_TOOL_RESULT_CHARS = 12_000;

interface Part {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  thoughtSignature?: string;
  thought?: boolean;
}
interface Content {
  role: "user" | "model";
  parts: Part[];
}
interface GeminiResponse {
  candidates?: { content?: Content; finishReason?: string }[];
  usageMetadata?: { totalTokenCount?: number };
  error?: { message?: string };
}

async function callGemini(cfg: GeminiConfig, signal: AbortSignal | undefined, body: unknown): Promise<GeminiResponse> {
  const doFetch = cfg.fetch ?? fetch;
  const res = await doFetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": cfg.apiKey },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    },
  );
  const data = (await res.json()) as GeminiResponse;
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${data.error?.message ?? "error"}`);
  return data;
}

function clip(value: unknown): unknown {
  const text = JSON.stringify(value);
  return text.length <= MAX_TOOL_RESULT_CHARS
    ? value
    : { truncated: true, json: `${text.slice(0, MAX_TOOL_RESULT_CHARS)}…` };
}

export interface AgentOptions {
  question: string;
  client: Client;
  gemini: GeminiConfig;
  maxSteps?: number;
  maxOutputTokens?: number;
  onEvent: (e: AgentEvent) => void | Promise<void>;
  signal?: AbortSignal;
}

export async function runAgent(o: AgentOptions): Promise<void> {
  const maxSteps = o.maxSteps ?? 6;
  const { tools } = await o.client.listTools();
  const functionDeclarations = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    parametersJsonSchema: t.inputSchema,
  }));

  const contents: Content[] = [{ role: "user", parts: [{ text: o.question }] }];
  let tokens = 0;

  for (let step = 1; step <= maxSteps + 1; step++) {
    if (o.signal?.aborted) return;
    const lastRound = step > maxSteps;
    const data = await callGemini(o.gemini, o.signal, {
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents,
      // on the last round tools are withheld, so the model must answer with what it has
      ...(lastRound ? {} : { tools: [{ functionDeclarations }] }),
      // the first round must use a tool, so answers start from data rather than memory
      ...(step === 1 ? { toolConfig: { functionCallingConfig: { mode: "ANY" } } } : {}),
      generationConfig: {
        temperature: 0,
        maxOutputTokens: o.maxOutputTokens ?? 2048,
        thinkingConfig: { thinkingLevel: "low" }, // thinking tokens count against the output limit
      },
    });
    tokens += data.usageMetadata?.totalTokenCount ?? 0;
    const content = data.candidates?.[0]?.content;
    if (!content?.parts?.length) {
      await o.onEvent({ type: "error", message: `No answer from the model (${data.candidates?.[0]?.finishReason})` });
      return;
    }
    // keep the model turn verbatim: Gemini needs its thought signatures back on the next call
    contents.push({ role: "model", parts: content.parts });

    const calls = content.parts.filter((p) => p.functionCall);
    if (calls.length === 0) {
      const text = content.parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("")
        .trim();
      await o.onEvent({ type: "answer", text, steps: step - 1, tokens });
      return;
    }

    const responses: Part[] = [];
    for (const { functionCall } of calls) {
      const { name, args = {} } = functionCall!;
      await o.onEvent({ type: "tool_call", step, name, args });
      const started = Date.now();
      const result = (await o.client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        structuredContent?: unknown;
        content?: { type: string; text?: string }[];
      };
      const payload = result.structuredContent ?? result.content?.map((c) => c.text).join("\n");
      await o.onEvent({
        type: "tool_result",
        step,
        name,
        ok: !result.isError,
        ms: Date.now() - started,
        result: payload,
      });
      responses.push({
        functionResponse: { name, response: result.isError ? { error: payload } : { result: clip(payload) } },
      });
    }
    contents.push({ role: "user", parts: responses });
  }
  await o.onEvent({ type: "error", message: "The agent stopped without a final answer." });
}
