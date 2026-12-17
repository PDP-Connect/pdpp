// A declaration document posted as given to the operator's admission route, and the AS's decision on it with the
// request that was sent. The Personal Server adapter and the resources family share it.
import type { DeclarationOutcome } from "@pdpp/conformance-suite";

/**
 * POST a Core declaration document as given to the operator's admission route (`POST /pdpp/declarations`) and report
 * the AS's decision. Only 200 (accepted) and 400 with an error code (refused) decide the document; any other answer
 * returns null.
 */
export async function submitDeclarationDocumentTo(
  config: { readonly baseUrl: string; readonly operatorToken?: string | undefined },
  document: Readonly<Record<string, unknown>>
): Promise<DeclarationOutcome | null> {
  if (!config.operatorToken) {
    return null;
  }
  const url = `${config.baseUrl}/pdpp/declarations`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.operatorToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(document),
  }).catch(() => undefined);
  if (!response) {
    return null;
  }
  const body: unknown = await response.json().catch(() => undefined);
  const isJsonObject = typeof body === "object" && body !== null;
  const request = { method: "POST", url, headerNames: ["authorization", "content-type"] };
  if (response.status === 200 && isJsonObject) {
    // The acknowledgment names the digest of the bytes first accepted for the key (pdpp-declarations.ts:110-119).
    const digest = (body as { digest?: unknown }).digest;
    return {
      accepted: true,
      status: 200,
      body,
      decisionSource: "decoded-admission",
      request,
      ...(typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest) && { retainedDigest: digest }),
    };
  }
  const errorCode = (body as { error?: unknown } | undefined)?.error;
  if (response.status === 400 && isJsonObject && typeof errorCode === "string") {
    return { accepted: false, status: 400, body, errorCode, request };
  }
  return null;
}
