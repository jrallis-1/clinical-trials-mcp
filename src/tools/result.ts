import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { NotFoundError, UpstreamError } from "../clients/http.js";

/** Structured content plus a JSON text block for clients that ignore structuredContent. */
export function ok<T extends object>(data: T): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>,
  };
}

/** Errors go back to the model as tool results it can act on, not as protocol errors. */
export function fail(err: unknown): CallToolResult {
  let message: string;
  if (err instanceof NotFoundError)
    message =
      err.source === "openFDA"
        ? "openFDA: no label found for that name. Try the generic or brand name."
        : `${err.source}: nothing found. Check the NCT id or try a broader search.`;
  else if (err instanceof UpstreamError)
    message = `${err.source} is unavailable right now (${err.message}). Try again shortly.`;
  else message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: message }], isError: true };
}

export async function run<T extends object>(fn: () => Promise<T>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;
