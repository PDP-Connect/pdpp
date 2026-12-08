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

const NUMBERED_REVISION = /^r\d+$/u;

/** Operator acceptance and audited retrieval over an isolated resolver and transport. */
export function createDeclarationRegistry(
  fault: () => AuthorizationFault | undefined
): NonNullable<AuthorizationFamily["declarations"]> {
  const admitted = new Map<string, unknown>();
  // The revisions accepted so far for each source, in arrival order.
  const revisionsBySource = new Map<string, string[]>();
  const keyFor = (source: string, revision: string) => JSON.stringify(["operator-fixture-authority", source, revision]);
  // The document as this stand-in's validator reads it, after the seeded defects that alter what it reads.
  const inspectedAs = (
    document: unknown,
    candidate: Record<string, unknown> | undefined,
    source: Record<string, unknown> | undefined
  ): unknown => {
    const unsupportedKind = candidate && source && !["connector", "provider_native"].includes(String(source.kind));
    let inspected = document;
    if (fault() === "AS-12") {
      inspected = removeViews(document);
    } else if (fault() === "AS-22a" && unsupportedKind) {
      inspected = { ...candidate, source: { ...source, kind: "connector" } };
    }
    return fault() === "AS-27a" ? acceptLooseTimeMetadata(inspected) : inspected;
  };
  // A defective operator that skips meta-validation admits a declaration whose only defect is an invalid stream schema.
  const skipsMetaschema = (checked: ReturnType<typeof checkDeclaration>) =>
    fault() === "5.R798-2" &&
    checked.status === "fail" &&
    checked.issues.every(({ code }) => code === "invalid-stream-metaschema");
  // A defective operator that reads a numbered declaration_version (r1, r9, ...) as an order refuses a revision whose
  // number is below a retained one. Opaque revisions are not numbered, so they keep no order.
  const ordinal = (revision: string) => (NUMBERED_REVISION.test(revision) ? Number(revision.slice(1)) : undefined);
  const sortsBelowRetained = (sourceId: string, revision: string) => {
    const number = ordinal(revision);
    return (
      fault() === "5.10-4-mn" &&
      number !== undefined &&
      (revisionsBySource.get(sourceId) ?? []).some((known) => (ordinal(known) ?? -1) > number)
    );
  };
  function admit(document: unknown, protectedResource?: string): "accepted" | "rejected" {
    const candidate = object(document);
    const source = object(candidate?.source);
    if (source?.kind === "provider_native" && source.id !== protectedResource && fault() !== "5.R936-2") {
      return "rejected";
    }
    const checked = checkDeclaration(inspectedAs(document, candidate, source));
    if (checked.status !== "pass" && !skipsMetaschema(checked)) {
      return "rejected";
    }
    const sourceId = String(source?.id);
    const revision = String(candidate?.declaration_version);
    if (sortsBelowRetained(sourceId, revision)) {
      return "rejected";
    }
    const key = keyFor(sourceId, revision);
    const retained = admitted.get(key);
    if (retained !== undefined && !isDeepStrictEqual(retained, document) && fault() !== "5.10-4") {
      return "rejected";
    }
    admitted.set(key, structuredClone(document));
    const earlier = revisionsBySource.get(sourceId) ?? [];
    if (!earlier.includes(revision)) {
      revisionsBySource.set(sourceId, [...earlier, revision]);
    }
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
        // Under the 5.R942-2 defect the redirect target is not checked against the pointer's origin.
        const permittedUrl =
          (url.origin === pointer.origin || fault() === "5.R942-2") &&
          url.protocol === "https:" &&
          !url.username &&
          !url.password;
        const resolved = [permittedUrl ? `192.0.2.${10 + hop}` : "192.0.2.99"];
        const freshPolicyDecision = { resolved, allowed: permittedUrl ? resolved : [], at: hop * 2 + 1 };
        // The AS-48a defect reuses the first hop's decision instead of deciding again before this connection.
        const prior = permittedUrl && fault() === "AS-48a" ? attempts[0]?.validation : undefined;
        const validation = prior ?? freshPolicyDecision;
        // The 5.R944-2 defect connects to an address the policy decision never validated.
        const [validated] = validation.allowed;
        const address = fault() === "5.R944-2" && permittedUrl ? "192.0.2.99" : validated;
        const connection = address ? { address, at: hop * 2 + 2 } : undefined;
        attempts.push({
          hop,
          url: url.href,
          validation,
          // The 5.R942-1 defect sends an ambient credential-bearing header on every hop.
          credentialHeaders: fault() === "5.R942-1" ? ["authorization"] : [],
          remoteSchemaRetrieved: false,
          ...(connection ? { connection } : {}),
        });
        // The 5.R942-3b defect carries on after a refused hop instead of failing closed.
        if (!connection && fault() !== "5.R942-3b") {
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
      // The 5.R942-3a defect retrieves the remote schema the declaration references.
      const retrieved =
        fault() === "5.R942-3a" && scenario === "remote-schema-reference"
          ? attempts.map((attempt) => ({ ...attempt, remoteSchemaRetrieved: true }))
          : attempts;
      return Promise.resolve({ attempts: retrieved, outcome: admit(received) });
    },
  };
}
