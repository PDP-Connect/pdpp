// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isNonDecision } from "../harness/http.ts";
import { isObject } from "./declaration.ts";

export interface SourceTarget {
  data: "synthetic" | "consenting";
  declarationSha256: string;
  declarationUrl: URL;
  deploymentRevision: string;
  endpointInventoryComplete: boolean;
  endpoints: Array<{ url: URL; method: "GET" | "HEAD"; public: boolean }>;
  queryBase?: URL;
}

const sha256Pattern = /^[a-f0-9]{64}$/u;
const revisionPattern = /^[a-zA-Z0-9._-]{1,128}$/u;
const loopback = new Set(["127.0.0.1", "[::1]"]);

export function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function targetUrl(value: unknown, field: string): URL {
  const url = typeof value === "string" ? URL.parse(value) : null;
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.has(url.hostname)))
  ) {
    throw new Error(`Use an HTTPS URL or a loopback HTTP URL without credentials, queries or fragments in ${field}.`);
  }
  return url;
}

export function parseSourceTarget(value: unknown): SourceTarget {
  if (!(isObject(value) && isObject(value.declaration) && isObject(value.endpoint_inventory))) {
    throw new Error("The manifest must contain declaration and endpoint_inventory objects.");
  }
  if (value.data !== "synthetic" && value.data !== "consenting") {
    throw new Error("Set data to synthetic or consenting for an authorized deployment.");
  }
  if (typeof value.deployment_revision !== "string" || !revisionPattern.test(value.deployment_revision)) {
    throw new Error(
      "Set deployment_revision to a public revision label using letters, digits, periods, underscores or hyphens."
    );
  }
  if (typeof value.declaration.sha256 !== "string" || !sha256Pattern.test(value.declaration.sha256)) {
    throw new Error("Set declaration.sha256 to the lowercase SHA-256 of the approved declaration bytes.");
  }
  const { complete, endpoints } = value.endpoint_inventory;
  if (typeof complete !== "boolean" || !Array.isArray(endpoints) || endpoints.length > 100) {
    throw new Error("Set endpoint_inventory.complete to a boolean and list up to 100 endpoints.");
  }
  const parsedEndpoints = endpoints.map((endpoint: unknown, index: number): SourceTarget["endpoints"][number] => {
    if (!isObject(endpoint) || (endpoint.method !== "GET" && endpoint.method !== "HEAD")) {
      throw new Error(`Set endpoint_inventory.endpoints[${index}].method to GET or HEAD.`);
    }
    if (endpoint.public !== undefined && typeof endpoint.public !== "boolean") {
      throw new Error(`Use a boolean for endpoint_inventory.endpoints[${index}].public.`);
    }
    return {
      url: targetUrl(endpoint.url, `endpoint_inventory.endpoints[${index}].url`),
      method: endpoint.method,
      public: endpoint.public === true,
    };
  });
  return {
    declarationUrl: targetUrl(value.declaration.url, "declaration.url"),
    declarationSha256: value.declaration.sha256,
    deploymentRevision: value.deployment_revision,
    data: value.data,
    endpointInventoryComplete: complete,
    endpoints: parsedEndpoints,
    ...(value.query_base === undefined ? {} : { queryBase: targetUrl(value.query_base, "query_base") }),
  };
}

type ContractIssue = "missing-pdpp-version" | "invalid-pdpp-version" | "mismatched-pdpp-version";
type ReadResult =
  | { kind: "unavailable"; code: "body-limit" | "transport-error" }
  | { kind: "http"; status: number; body?: Uint8Array; contractIssue?: ContractIssue };

const MAX_BODY_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const CORE_HTTP_CONTRACT = "0.1";
const httpToken = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;

function checkContract(version: string | null): ContractIssue | undefined {
  if (version === null) {
    return "missing-pdpp-version";
  }
  // Fetch combines duplicate field lines with a comma, which cannot occur in one HTTP token.
  if (!httpToken.test(version)) {
    return "invalid-pdpp-version";
  }
  return version === CORE_HTTP_CONTRACT ? undefined : "mismatched-pdpp-version";
}

/**
 * Core API versioning: once the RS selects the requested contract it puts PDPP-Version on every response it
 * generates for the operation, errors included. A 401 is the authentication outcome, which the version rules do
 * not override, and a 5xx may come from a layer that never selected a contract; neither is held to the field.
 */
function selectsContract(status: number): boolean {
  return status !== 401 && status < 500;
}

/** Fetch only the supplied URL. Response contents never become request addresses. */
export async function readTarget(
  url: URL,
  method: "GET" | "HEAD",
  options: { readBody?: boolean; ownerToken?: string } = {}
): Promise<ReadResult> {
  try {
    const response = await fetch(url, {
      method,
      credentials: "omit",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers:
        options.ownerToken === undefined
          ? {}
          : {
              Accept: "application/json",
              Authorization: `Bearer ${options.ownerToken}`,
              "PDPP-Version": CORE_HTTP_CONTRACT,
            },
    });
    if (options.ownerToken !== undefined && !isNonDecision(response.status) && selectsContract(response.status)) {
      const contractIssue = checkContract(response.headers.get("pdpp-version"));
      if (contractIssue) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: "http", status: response.status, contractIssue };
      }
    }
    if (!(options.readBody && response.status === 200 && response.body)) {
      await response.body?.cancel();
      return { kind: "http", status: response.status };
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        return { kind: "unavailable", code: "body-limit" };
      }
      chunks.push(chunk);
    }
    return { kind: "http", status: response.status, body: Buffer.concat(chunks, size) };
  } catch {
    return { kind: "unavailable", code: "transport-error" };
  }
}

export function parseJson(body: Uint8Array | undefined): unknown {
  if (body === undefined) {
    return;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return undefined;
  }
}
