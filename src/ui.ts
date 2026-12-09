// Demo page. Plain HTML + JS, no build step, so the same app serves it on Node and Workers.
// (The embedded script avoids backticks and template placeholders on purpose.)
import { TURNSTILE_CLIENT } from "./turnstile.js";

export const PAGE = /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>clinical-trials-mcp · demo</title>
<meta name="description" content="An MCP server over ClinicalTrials.gov and FDA drug labels, with a Gemini agent that uses it live.">
<meta property="og:title" content="clinical-trials-mcp">
<meta property="og:description" content="MCP server + live agent demo over ClinicalTrials.gov and openFDA.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 rx=%223%22 fill=%22%230f766e%22/%3E%3Cpath d=%22M7 3h2v4h4v2H9v4H7V9H3V7h4z%22 fill=%22white%22/%3E%3C/svg%3E">
<style>
  :root {
    --bg: #f6f8f8; --panel: #ffffff; --ink: #14212b; --muted: #5b6b76; --line: #dde5e8;
    --accent: #0f766e; --accent-soft: #e3f3f1; --warn: #9a3412; --warn-soft: #fff1e8; --ok: #166534;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: var(--ink); background: var(--bg); }
  header { background: var(--panel); border-bottom: 1px solid var(--line); }
  .wrap { max-width: 980px; margin: 0 auto; padding: 0 20px; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 0 6px; }
  h1 { font-size: 20px; margin: 0; letter-spacing: -0.01em; }
  h1 span { color: var(--accent); }
  .sub { color: var(--muted); margin: 2px 0 12px; max-width: 720px; }
  .links a { color: var(--accent); text-decoration: none; margin-left: 14px; font-size: 14px; }
  nav { display: flex; gap: 4px; }
  nav button { border: 0; background: none; padding: 10px 14px; font: inherit; color: var(--muted); cursor: pointer; border-bottom: 2px solid transparent; }
  nav button[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--accent); font-weight: 600; }
  main { padding: 22px 0 60px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 18px; }
  textarea, input, select { font: inherit; width: 100%; border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; background: #fff; color: var(--ink); }
  textarea:focus, input:focus, select:focus { outline: 2px solid var(--accent-soft); border-color: var(--accent); }
  .row { display: flex; gap: 10px; align-items: flex-start; }
  .btn { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 10px 18px; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .chip { border: 1px solid var(--line); background: var(--bg); border-radius: 999px; padding: 5px 12px; font-size: 13px; cursor: pointer; color: var(--ink); }
  .chip:hover { border-color: var(--accent); }
  .steps { margin-top: 18px; display: grid; gap: 8px; }
  .step { border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
  .step summary { list-style: none; cursor: pointer; padding: 10px 12px; display: flex; gap: 10px; align-items: center; }
  .step summary::-webkit-details-marker { display: none; }
  .badge { font: 600 12px var(--mono); background: var(--accent-soft); color: var(--accent); border-radius: 6px; padding: 2px 8px; }
  .badge.err { background: var(--warn-soft); color: var(--warn); }
  .args { font: 13px var(--mono); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .ms { font: 12px var(--mono); color: var(--muted); }
  pre { margin: 0; padding: 12px; background: #0f1b22; color: #d7e3e8; font: 12.5px/1.45 var(--mono); border-radius: 0 0 8px 8px; overflow: auto; max-height: 340px; }
  .answer { margin-top: 18px; border-left: 3px solid var(--accent); padding: 4px 0 4px 16px; }
  .answer a { color: var(--accent); }
  .answer ul { padding-left: 20px; }
  .answer p { margin: 6px 0; }
  .answer p.h { font-weight: 650; margin-top: 14px; }
  .answer table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 14px; }
  .answer th, .answer td { border: 1px solid var(--line); padding: 6px 8px; text-align: left; vertical-align: top; }
  .answer th { background: var(--bg); }
  .answer hr { border: 0; border-top: 1px solid var(--line); margin: 12px 0; }
  .meta { color: var(--muted); font-size: 13px; margin-top: 10px; }
  .error { margin-top: 14px; background: var(--warn-soft); color: var(--warn); border-radius: 8px; padding: 10px 12px; }
  .thinking { color: var(--muted); font-size: 14px; margin-top: 14px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 14px; }
  .grid2 > div { min-width: 0; }
  .grid2 h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 0 0 6px; }
  .grid2 pre { border-radius: 8px; min-height: 140px; }
  .desc { color: var(--muted); font-size: 14px; margin: 10px 0; }
  code.inline { font: 13px var(--mono); background: var(--bg); border: 1px solid var(--line); border-radius: 5px; padding: 1px 6px; }
  .copy { position: relative; margin: 8px 0 18px; }
  .copy pre { border-radius: 8px; }
  .disclaimer { color: var(--muted); font-size: 13px; margin-top: 26px; }
  [hidden] { display: none !important; }
  @media (max-width: 720px) { .grid2 { grid-template-columns: 1fr; } .row { flex-direction: column; } .btn { width: 100%; } }
</style>
</head>
<body>
<header>
  <div class="wrap">
    <div class="top">
      <h1>clinical-trials<span>-mcp</span></h1>
      <div class="links"><a href="https://github.com/jrallis-1/clinical-trials-mcp">GitHub</a><a href="/info">/info</a></div>
    </div>
    <p class="sub">An MCP server over ClinicalTrials.gov and FDA drug labels. Ask a question and watch a Gemini agent call the server's tools over MCP, or call the tools yourself.</p>
    <nav role="tablist">
      <button role="tab" aria-selected="true" data-tab="ask">Ask</button>
      <button role="tab" aria-selected="false" data-tab="tools">Tools</button>
      <button role="tab" aria-selected="false" data-tab="connect">Connect</button>
    </nav>
  </div>
</header>

<main class="wrap">
  <section id="tab-ask">
    <div class="panel">
      <div class="row">
        <textarea id="q" rows="2" maxlength="600" placeholder="e.g. Find recruiting phase 3 trials for type 2 diabetes in Greece"></textarea>
        <button class="btn" id="ask">Ask</button><div id="ts"></div>
      </div>
      <div class="chips" id="examples"></div>
    </div>
    <div id="thinking" class="thinking" hidden>Working…</div>
    <div class="steps" id="steps"></div>
    <div id="answer" class="answer" hidden></div>
    <div id="meta" class="meta" hidden></div>
    <div id="ask-error" class="error" hidden></div>
  </section>

  <section id="tab-tools" hidden>
    <div class="panel">
      <div class="row">
        <select id="tool"></select>
        <button class="btn" id="call">Call tool</button>
      </div>
      <p class="desc" id="tool-desc"></p>
      <textarea id="tool-args" rows="7" spellcheck="false" style="font: 13px var(--mono)"></textarea>
      <div class="grid2">
        <div><h3>JSON-RPC request → /mcp</h3><pre id="rpc-req"></pre></div>
        <div><h3>Response</h3><pre id="rpc-res"></pre></div>
      </div>
    </div>
  </section>

  <section id="tab-connect" hidden>
    <div class="panel">
      <p>This page talks to the same MCP endpoint your agent can use. It is stateless, read-only and needs no key.</p>
      <p><strong>Claude Code</strong></p>
      <div class="copy"><pre id="cc"></pre></div>
      <p><strong>Claude Desktop, Cursor and other clients</strong> (<code class="inline">mcpServers</code> config)</p>
      <div class="copy"><pre id="json"></pre></div>
      <p><strong>Raw HTTP</strong></p>
      <div class="copy"><pre id="curl"></pre></div>
      <p>Or run it locally over stdio: see the README.</p>
    </div>
  </section>

  <p class="disclaimer">Research information from public sources (ClinicalTrials.gov, openFDA), not medical advice. Eligibility results are a pre-screen; the study team decides. Do not enter names or other personal details. Requests are rate limited.</p>
</main>

<script>
${TURNSTILE_CLIENT}
  document.addEventListener("DOMContentLoaded", function () {
    var pq = sessionStorage.getItem("pending-q");
    if (pq) { sessionStorage.removeItem("pending-q"); var box = document.getElementById("q"); if (box) box.value = pq; }
  });
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var EXAMPLES = [
    "Find recruiting phase 3 trials for type 2 diabetes in Greece",
    "Are there recruiting semaglutide trials for obesity? Could a 45-year-old woman pass the basic criteria for the first one?",
    "What does the Ozempic label say in its boxed warning?",
    "Compare the contraindications of metformin and empagliflozin labels",
    "Summarize trial NCT04280705: design, primary outcome and who could join"
  ];
  var TOOL_EXAMPLES = {
    search_trials: { condition: "asthma", location: "Germany", statuses: ["RECRUITING"], pageSize: 5 },
    get_trial: { nctId: "NCT04280705" },
    check_eligibility: { nctId: "NCT04280705", patient: { ageYears: 54, sex: "FEMALE" } },
    drug_label: { name: "Ozempic", sections: ["boxed_warning", "indications_and_usage"], maxCharsPerSection: 600 }
  };

  // --- tabs ---
  document.querySelectorAll("nav button").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll("nav button").forEach(function (x) { x.setAttribute("aria-selected", String(x === b)); });
      ["ask", "tools", "connect"].forEach(function (t) { $("tab-" + t).hidden = t !== b.dataset.tab; });
      if (b.dataset.tab === "tools") loadTools();
    });
  });

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // Minimal, safe markdown: escape first, then bold, links, bullets, paragraphs.
  function inline(s) {
    return s
      .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>")
      .replace(/\\[([^\\]]+)\\]\\((https?:[^)\\s]+)\\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[\\s(])(https?:\\/\\/[^\\s)<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
      .replace(/(^|[^*])\\*([^*\\s][^*]*)\\*(?!\\*)/g, "$1<em>$2</em>");
  }

  function md(text) {
    // drop backslash escapes (\\* \\# \\> and stray ones like \\Note) so they do not show up as text
    var lines = esc(text.replace(/\\\\(.)/g, "$1")).split(/\\n/);
    var html = "", inList = false, table = null;
    function flushTable() {
      if (!table) return;
      html += "<table>" + table.map(function (cells, i) {
        var tag = i === 0 ? "th" : "td";
        return "<tr>" + cells.map(function (c) { return "<" + tag + ">" + c + "</" + tag + ">"; }).join("") + "</tr>";
      }).join("") + "</table>";
      table = null;
    }
    lines.forEach(function (raw) {
      if (/^\\s*\\|.*\\|\\s*$/.test(raw)) {
        if (/^\\s*\\|[\\s:|-]+\\|\\s*$/.test(raw)) return; // separator row
        var cells = raw.trim().slice(1, -1).split("|").map(function (c) { return inline(c.trim()); });
        (table = table || []).push(cells);
        return;
      }
      flushTable();
      var line = inline(raw);
      var item = line.match(/^\\s*[-*]\\s+(.*)/);
      if (item) { if (!inList) { html += "<ul>"; inList = true; } html += "<li>" + item[1] + "</li>"; return; }
      if (inList) { html += "</ul>"; inList = false; }
      var h = line.match(/^(#{1,4})\\s+(.*)/);
      if (h) { html += '<p class="h">' + h[2] + "</p>"; return; }
      if (/^\\s*(-{3,}|\\*{3,})\\s*$/.test(line)) { html += "<hr>"; return; }
      if (line.trim()) html += "<p>" + line + "</p>";
    });
    flushTable();
    return html + (inList ? "</ul>" : "");
  }

  function argSummary(args) {
    return Object.keys(args).map(function (k) { return k + "=" + JSON.stringify(args[k]); }).join("  ");
  }

  // --- Ask ---
  EXAMPLES.forEach(function (e) {
    var c = document.createElement("button");
    c.className = "chip"; c.textContent = e;
    c.onclick = function () { $("q").value = e; ask(); };
    $("examples").appendChild(c);
  });
  $("ask").onclick = ask;
  $("q").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } });

  var pending = {};
  function addCall(ev) {
    var d = document.createElement("details");
    d.className = "step";
    d.innerHTML = '<summary><span class="badge">' + esc(ev.step) + " · " + esc(ev.name) + '</span><span class="args">' +
      esc(argSummary(ev.args)) + '</span><span class="ms">calling…</span></summary><pre>' + esc(JSON.stringify(ev.args, null, 2)) + "</pre>";
    $("steps").appendChild(d);
    pending[ev.step + ":" + ev.name] = d;
  }
  function addResult(ev) {
    var d = pending[ev.step + ":" + ev.name];
    if (!d) return;
    var badge = d.querySelector(".badge");
    if (!ev.ok) badge.classList.add("err");
    d.querySelector(".ms").textContent = ev.ms + " ms" + (ev.ok ? "" : " · error");
    d.querySelector("pre").textContent = "// arguments\\n" + JSON.stringify(JSON.parse(d.querySelector("pre").textContent), null, 2) +
      "\\n\\n// result\\n" + (typeof ev.result === "string" ? ev.result : JSON.stringify(ev.result, null, 2));
  }

  async function ask() {
    var q = $("q").value.trim();
    if (q.length < 3) return;
    $("ask").disabled = true; $("steps").innerHTML = ""; pending = {};
    ["answer", "meta", "ask-error"].forEach(function (id) { $(id).hidden = true; });
    $("thinking").hidden = false;
    var started = Date.now();
    try {
      var res = await fetch("/api/chat", { method: "POST", headers: Object.assign({ "content-type": "application/json" }, tsHeader()), body: JSON.stringify({ question: q }) });
      if (!res.ok) { if (res.status === 403 && res.headers.get("cf-mitigated") === "challenge") { sessionStorage.setItem("pending-q", q); $("ask-error").textContent = "Your session check expired. Reloading the page..."; $("ask-error").hidden = false; setTimeout(function () { location.reload(); }, 1500); return; } var err = await res.json().catch(function () { return {}; }); throw new Error(err.error || ("HTTP " + res.status)); }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = "";
      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        var lines = buf.split("\\n"); buf = lines.pop();
        lines.forEach(function (line) {
          if (!line.trim()) return;
          var ev = JSON.parse(line);
          if (ev.type === "tool_call") addCall(ev);
          else if (ev.type === "tool_result") addResult(ev);
          else if (ev.type === "answer") {
            $("answer").innerHTML = md(ev.text || "(empty answer)"); $("answer").hidden = false;
            $("meta").textContent = ev.steps + " tool round" + (ev.steps === 1 ? "" : "s") + " · " + ((Date.now() - started) / 1000).toFixed(1) + " s" + (ev.tokens ? " · " + ev.tokens + " tokens" : "");
            $("meta").hidden = false;
          } else if (ev.type === "error") throw new Error(ev.message);
        });
      }
    } catch (e) {
      $("ask-error").textContent = e.message; $("ask-error").hidden = false;
    } finally {
      $("thinking").hidden = true; $("ask").disabled = false;
    }
  }

  // --- Tools (raw MCP over JSON-RPC) ---
  var tools = null, rpcId = 1;
  async function rpc(method, params) {
    var req = { jsonrpc: "2.0", id: rpcId++, method: method, params: params || {} };
    var res = await fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(req) });
    var body = await res.json();
    return { req: req, body: body, status: res.status };
  }
  async function loadTools() {
    if (tools) return;
    var r = await rpc("tools/list");
    tools = (r.body.result && r.body.result.tools) || [];
    $("tool").innerHTML = tools.map(function (t) { return '<option value="' + esc(t.name) + '">' + esc(t.name) + "</option>"; }).join("");
    $("rpc-req").textContent = JSON.stringify(r.req, null, 2);
    $("rpc-res").textContent = JSON.stringify(r.body, null, 2).slice(0, 4000) + "\\n…";
    selectTool();
  }
  function selectTool() {
    var t = tools.find(function (x) { return x.name === $("tool").value; });
    $("tool-desc").textContent = t ? t.description : "";
    $("tool-args").value = JSON.stringify(TOOL_EXAMPLES[$("tool").value] || {}, null, 2);
  }
  $("tool").onchange = selectTool;
  $("call").onclick = async function () {
    var args;
    try { args = JSON.parse($("tool-args").value || "{}"); } catch (e) { $("rpc-res").textContent = "Invalid JSON: " + e.message; return; }
    $("call").disabled = true; $("rpc-res").textContent = "…";
    try {
      var r = await rpc("tools/call", { name: $("tool").value, arguments: args });
      $("rpc-req").textContent = JSON.stringify(r.req, null, 2);
      $("rpc-res").textContent = JSON.stringify(r.body, null, 2);
    } catch (e) { $("rpc-res").textContent = e.message; }
    $("call").disabled = false;
  };

  // --- Connect ---
  var endpoint = location.origin + "/mcp";
  $("cc").textContent = "claude mcp add --transport http clinical-trials " + endpoint;
  $("json").textContent = JSON.stringify({ mcpServers: { "clinical-trials": { type: "http", url: endpoint } } }, null, 2);
  $("curl").textContent = "curl -s " + endpoint + " \\\\\\n  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \\\\\\n  -d '{\\"jsonrpc\\":\\"2.0\\",\\"id\\":1,\\"method\\":\\"tools/list\\"}'";
})();
</script>
</body>
</html>`;
