// SPDX-License-Identifier: Apache-2.0

type Window = { readonly type?: "date" | "date-time"; readonly since?: string; readonly until?: string };
type Minimum = { readonly stream: string; readonly requiredFields: readonly string[] | null; readonly window: Window | null };

export interface ApprovalLinkRead {
  readonly requestDigest: string;
  readonly reviewDigest: string;
  readonly approvedMinimum: readonly Minimum[] | null;
}

interface Config {
  readonly baseUrl: string;
  readonly ownerBearer: () => Promise<string>;
}

type Http = (request: Request) => Promise<Response>;
const MAX_BYTES = 64 * 1024;
const hex = (value: unknown): value is string =>
  typeof value === "string" && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 512 && value.trim() === value;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function minimumOf(value: unknown): readonly Minimum[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 128) return undefined;
  const output: Minimum[] = [];
  const streams = new Set<string>();
  for (const raw of value as readonly unknown[]) {
    const row = object(raw);
    if (!row) return undefined;
    const { stream, requiredFields, window } = row;
    if (!identifier(stream) || streams.has(stream)) return undefined;
    if (requiredFields !== null && (!Array.isArray(requiredFields) ||
        requiredFields.length > 256 || !requiredFields.every(identifier))) return undefined;
    streams.add(stream);
    if (window === null) {
      output.push({ stream, requiredFields, window });
      continue;
    }
    const bounds = object(window);
    if (!bounds) return undefined;
    const { type, since, until } = bounds;
    if ((type !== undefined && type !== "date" && type !== "date-time") ||
        (since !== undefined && !identifier(since)) || (until !== undefined && !identifier(until))) return undefined;
    output.push({
      stream, requiredFields,
      window: { ...(type === undefined ? {} : { type }), ...(since === undefined ? {} : { since }),
        ...(until === undefined ? {} : { until }) },
    });
  }
  return output;
}

async function readLink(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  let ended = false;
  try {
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: consume only a single bounded response.
      const next = await reader.read();
      if (next.done) {
        ended = true;
        return object(JSON.parse(text + decoder.decode()));
      }
      bytes += next.value.byteLength;
      if (bytes > MAX_BYTES) return null;
      text += decoder.decode(next.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    if (!ended) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** A read of one owner-scoped grant, projecting only the durable approval-link fields. */
export function vanaApprovalLink(config: Config, http: Http): (grantId: string) => Promise<ApprovalLinkRead | null> {
  const base = URL.parse(config.baseUrl);
  return async (grantId) => {
    if (!base || !["http:", "https:"].includes(base.protocol) || base.username || base.password ||
        base.pathname !== "/" || base.search || base.hash || !identifier(grantId)) return null;
    try {
      const url = new URL("/pdpp/v1/owner/grants/consent", base);
      url.searchParams.set("grant_id", grantId);
      const headers = new Headers();
      headers.set("authorization", `Bearer ${await config.ownerBearer()}`);
      const ambientMode = "credentials";
      const request = new Request(url, { method: "GET", headers, redirect: "error", [ambientMode]: "omit" });
      const response = await http(request);
      if (response.status !== 200 || response.redirected || response.url !== request.url) return null;
      const found = await readLink(response);
      if (!found || found.grant_id !== grantId || !hex(found.requestDigest) || !hex(found.reviewDigest)) return null;
      const approvedMinimum = minimumOf(found.approvedMinimum);
      if (approvedMinimum === undefined) return null;
      return { requestDigest: found.requestDigest, reviewDigest: found.reviewDigest, approvedMinimum };
    } catch {
      return null;
    }
  };
}
