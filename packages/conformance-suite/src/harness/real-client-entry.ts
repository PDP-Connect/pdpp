// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

const MAX_ENTRY_BYTES = 256 * 1024;
const MAX_CAPTURE_ROWS = 16;
const hash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const sha256 = (digest: unknown): digest is string =>
  typeof digest === "string" && digest.length === 64 && /^[a-f0-9]{64}$/u.test(digest);
const redirects: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

type ReadExposure = "none" | "present" | "unobserved";

/** Redacted observations from the signed-out client's ordinary assessed entry, never from a played step. */
export interface RealClientEntryCapture {
  readonly provenance: "independent-signed-out-client-entry";
  readonly method: "GET";
  readonly requestSha256: string;
  readonly status: number;
  readonly responseSha256: string;
  readonly locationSha256: string | null;
  readonly surface: "sign-in-redirect" | "authorization-page" | "error-page" | "unrecognized";
  /** Disclosure outside the expected approved continuation, not normal confidential forwarding. */
  readonly parametersExposure: ReadExposure;
  readonly dataExposure: ReadExposure;
  /** Independent observation of the actual next-hop parameters or the separately read values retained by reference. */
  readonly continuation: { readonly mode: "next-hop" | "retained-reference"; readonly parametersSha256: string } | null;
}

export interface ClientEntryExpected {
  readonly requestSha256: string;
  readonly status: number;
  readonly responseSha256: string;
  readonly locationSha256: string | null;
  readonly locationIsHttp: boolean;
  readonly hasHtmlBody: boolean;
  readonly parametersSha256: string;
}

export type RealClientEntryVerdict =
  | "qualified"
  | "unjoined"
  | "ambiguous"
  | "incomplete"
  | "entry-error"
  | "data-exposed"
  | "parameters-exposed"
  | "parameters-replaced";

/** Compare an ordered multimap: parameter-name ordering is immaterial; repeated values retain their order. */
export function entryParametersSha256(parameters: URLSearchParams): string {
  const canonical = new URLSearchParams(parameters);
  canonical.sort();
  return hash(canonical.toString());
}

async function bodyDigest(response: Response): Promise<{ sha: string; bytes: number } | null> {
  const digest = createHash("sha256");
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let bytes = 0;
  let ended = false;
  try {
    reader = response.clone().body?.getReader();
    if (!reader) return { sha: digest.digest("hex"), bytes };
    for (;;) {
      // This consumes only a bounded clone of the response already received.
      // biome-ignore lint/performance/noAwaitInLoops: one sequential read of a bounded existing body.
      const read = await reader.read();
      if (read.done) { ended = true; break; }
      bytes += read.value.byteLength;
      if (bytes > MAX_ENTRY_BYTES) return null;
      digest.update(read.value);
    }
    return { sha: digest.digest("hex"), bytes };
  } catch {
    return null;
  } finally {
    if (reader && !ended) void reader.cancel().catch(() => undefined);
  }
}

/** Bind the normal exact GET response, without following redirects, reading metadata, or doing I/O. */
export async function clientEntryExpected(request: Request, response: Response): Promise<ClientEntryExpected | null> {
  if (request.method !== "GET" || request.redirect !== "manual" || response.redirected || response.status < 100 || response.status > 599)
    return null;
  const url = URL.parse(request.url);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash || !url.search) return null;
  const body = await bodyDigest(response);
  if (!body) return null;
  const location = response.headers.get("location");
  const next = location ? URL.parse(location, url) : null;
  const media = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  return {
    requestSha256: hash(request.url),
    status: response.status,
    responseSha256: body.sha,
    locationSha256: location === null ? null : hash(location),
    locationIsHttp: next !== null && ["https:", "http:"].includes(next.protocol) && !next.username && !next.password,
    hasHtmlBody: body.bytes > 0 && (media === "text/html" || media === "application/xhtml+xml"),
    parametersSha256: entryParametersSha256(url.searchParams),
  };
}

const exposure = (value: unknown): value is ReadExposure =>
  value === "none" || value === "present" || value === "unobserved";

/** Decide only an exact, unique independently observed response. Never retain bodies, URLs, or identities. */
export function judgeRealClientEntry(
  expected: ClientEntryExpected | null,
  captures: readonly RealClientEntryCapture[] | null
): RealClientEntryVerdict {
  if (!expected || !Array.isArray(captures) || captures.length > MAX_CAPTURE_ROWS) return "unjoined";
  const matches = (captures as readonly RealClientEntryCapture[]).filter((item) =>
    item?.provenance === "independent-signed-out-client-entry" && item.method === "GET" &&
    item.requestSha256 === expected.requestSha256);
  if (matches.length > 1) return "ambiguous";
  const seen = matches[0];
  if (!seen || seen.status !== expected.status || seen.responseSha256 !== expected.responseSha256 ||
    seen.locationSha256 !== expected.locationSha256) return "unjoined";
  if (expected.status >= 500 || seen.surface === "error-page") return "entry-error";
  if (seen.dataExposure === "present") return "data-exposed";
  if (seen.parametersExposure === "present") return "parameters-exposed";
  if (!exposure(seen.dataExposure) || !exposure(seen.parametersExposure)) return "incomplete";
  const continuation = seen.continuation;
  if (!continuation || (continuation.mode !== "next-hop" && continuation.mode !== "retained-reference") ||
    !sha256(continuation.parametersSha256)) return "incomplete";
  if (continuation.parametersSha256 !== expected.parametersSha256) return "parameters-replaced";
  if (seen.dataExposure !== "none" || seen.parametersExposure !== "none") return "incomplete";
  if (seen.surface === "sign-in-redirect" && redirects.has(expected.status) && expected.locationIsHttp) return "qualified";
  if (seen.surface === "authorization-page" && expected.status === 200 && expected.hasHtmlBody) return "qualified";
  return "incomplete";
}
