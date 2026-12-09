/**
 * Cloudflare Turnstile: a human check on the expensive endpoint (/api/chat).
 * Off unless both TURNSTILE_SITEKEY and TURNSTILE_SECRET are set. /mcp never uses it:
 * MCP clients are programs and cannot solve a challenge (it is rate limited instead).
 */

export interface TurnstileConfig {
  siteKey: string;
  secret: string;
}

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(
  cfg: TurnstileConfig,
  token: string | null | undefined,
  ip?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: cfg.secret, response: token });
  if (ip && ip !== "unknown") body.set("remoteip", ip);
  try {
    const res = await fetchImpl(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false; // fail closed: an unverifiable request is not a human-verified one
  }
}

/** Browser side: render an "interaction-only" widget once and hand out one fresh token per request. */
export const TURNSTILE_CLIENT = `
  var TS_KEY = "__TS_KEY__", tsToken = null, tsId = null;
  if (TS_KEY) {
    window.__tsLoad = function () {
      tsId = turnstile.render("#ts", { sitekey: TS_KEY, appearance: "interaction-only",
        callback: function (t) { tsToken = t; }, "expired-callback": function () { tsToken = null; } });
    };
    var tss = document.createElement("script");
    tss.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=__tsLoad&render=explicit";
    tss.async = true; document.head.appendChild(tss);
  }
  function tsHeader() {
    if (!TS_KEY) return {};
    var t = tsToken; tsToken = null;
    if (tsId !== null && window.turnstile) turnstile.reset(tsId);
    return t ? { "cf-turnstile-response": t } : {};
  }
`;
