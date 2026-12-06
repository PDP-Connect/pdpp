// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { checkDeclaration } from "../../source/declaration.ts";
import { object } from "../client-selection.ts";
import type { AuthorizationFamily, AuthorizationFault } from "../families/authorization.ts";
import type { DeclarationFetchAttempt, DeclarationFetchTrace } from "../selection-fixture.ts";

const packageDocument = {
  protocol_version: "0.1.0",
  source: { kind: "connector", id: "urn:conformance:source:retrieved" },
  publisher: { id: "urn:conformance:publisher:unverified" },
  declaration_version: "opaque-r1",
  display: { name: "Synthetic retrieved declaration" },
  streams: [
    {
      name: "items",
      semantics: "mutable_state",
      selection: { fields: true, resources: true },
      primary_key: ["id"],
      schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
  ],
};

function removeViews(value: unknown) {
  const document = object(value);
  if (!(document && Array.isArray(document.streams))) {
    return value;
  }
  return {
    ...document,
    streams: document.streams.map((member: unknown) => {
      const { views: _views, ...stream } = object(member) ?? {};
      return stream;
    }),
  };
}

/**
 * A validator that coerces consent-period metadata instead of refusing it: a numeric flag becomes a
 * boolean and a numeric field annotated with a date format is read as a date string.
 */
function acceptLooseTimeMetadata(value: unknown) {
  const document = object(value);
  if (!(document && Array.isArray(document.streams))) {
    return value;
  }
  return {
    ...document,
    streams: document.streams.map((member: unknown) => {
      const stream = object(member) ?? {};
      const flag = stream.consent_time_content_may_exceed;
      const schema = object(stream.schema);
      const properties = object(schema?.properties);
      const field = typeof stream.consent_time_field === "string" ? properties?.[stream.consent_time_field] : undefined;
      const loose = object(field);
      return {
        ...stream,
        ...(typeof flag === "number" ? { consent_time_content_may_exceed: flag !== 0 } : {}),
        ...(schema && properties && loose && typeof stream.consent_time_field === "string" && loose.type === "integer"
          ? {
              schema: {
                ...schema,
                properties: { ...properties, [stream.consent_time_field]: { ...loose, type: "string" } },
              },
            }
          : {}),
      };
    }),
  };
}

/** Operator acceptance and audited retrieval over an isolated resolver and transport. */
export function createDeclarationRegistry(
  fault: () => AuthorizationFault | undefined
): NonNullable<AuthorizationFamily["declarations"]> {
  const admitted = new Map<string, unknown>();
  const keyFor = (source: string, revision: string) => JSON.stringify(["operator-fixture-authority", source, revision]);
  function admit(document: unknown, protectedResource?: string): "accepted" | "rejected" {
    const candidate = object(document);
    const source = object(candidate?.source);
    if (source?.kind === "provider_native" && source.id !== protectedResource && fault() !== "5.R936-2") {
      return "rejected";
    }
    const unsupportedKind = candidate && source && !["connector", "provider_native"].includes(String(source.kind));
    let inspected = document;
    if (fault() === "AS-12") {
      inspected = removeViews(document);
    } else if (fault() === "AS-22a" && unsupportedKind) {
      inspected = { ...candidate, source: { ...source, kind: "connector" } };
    }
    if (fault() === "AS-27a") {
      inspected = acceptLooseTimeMetadata(inspected);
    }
    const checked = checkDeclaration(inspected);
    if (checked.status !== "pass") {
      return "rejected";
    }
    const key = keyFor(checked.sourceId, checked.declarationVersion);
    const retained = admitted.get(key);
    if (retained !== undefined && !isDeepStrictEqual(retained, document) && fault() !== "5.10-4") {
      return "rejected";
    }
    admitted.set(key, structuredClone(document));
    return "accepted";
  }

  return {
    admit: (document, resource) => Promise.resolve(admit(document, resource)),
    read: (source, revision) => Promise.resolve(structuredClone(admitted.get(keyFor(source, revision)))),
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The two observed retrieval hops each validate the URL and the connected address.
    fetch(scenario): Promise<DeclarationFetchTrace> {
      const pointer = new URL("https://declarations.conformance.invalid/source");
      const destination = new URL(
        scenario === "redirect-outside-policy" ? "https://unaccepted.conformance.invalid/redirect" : "/revision",
        pointer
      );
      const attempts: DeclarationFetchAttempt[] = [];
      for (const [hop, url] of [pointer, destination].entries()) {
        const permittedUrl =
          url.origin === pointer.origin && url.protocol === "https:" && !url.username && !url.password;
        const resolved = [permittedUrl ? `192.0.2.${10 + hop}` : "192.0.2.99"];
        const freshPolicyDecision = { resolved, allowed: permittedUrl ? resolved : [], at: hop * 2 + 1 };
        const prior = permittedUrl && fault() === "AS-48a" ? attempts[0]?.validation : undefined;
        const validation = prior ?? freshPolicyDecision;
        const [address] = validation.allowed;
        const connection = address ? { address, at: hop * 2 + 2 } : undefined;
        attempts.push({
          hop,
          url: url.href,
          validation,
          credentialHeaders: [],
          remoteSchemaRetrieved: false,
          ...(connection ? { connection } : {}),
        });
        if (!connection) {
          return Promise.resolve({ attempts, outcome: "rejected" });
        }
      }
      const received =
        scenario === "remote-schema-reference"
          ? {
              ...packageDocument,
              streams: packageDocument.streams.map((stream) => ({
                ...stream,
                schema: { ...stream.schema, $ref: "https://schemas.conformance.invalid/remote" },
              })),
            }
          : packageDocument;
      return Promise.resolve({ attempts, outcome: admit(received) });
    },
  };
}
