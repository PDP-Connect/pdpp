// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { DeclaredDeploymentSource } from "../requirements/applicability.ts";
import { DEPLOYMENT_FACTS } from "../requirements/applicability.ts";
import type { AttestationContext } from "./attestation.ts";
import {
  assertAttestationContext,
  canonical,
  signedEnvelopeRefusals,
  statementSha256,
  subjectSha256,
} from "./attestation.ts";
import type { SubjectPins } from "./subject.ts";

export class DeclaredDeploymentError extends Error {}

export interface DeclaredFactsInput {
  readonly context: AttestationContext;
  readonly document: unknown;
  readonly file: string;
  readonly readArtifact: (name: string) => Uint8Array | undefined;
}

type FactId = keyof typeof DEPLOYMENT_FACTS;
type FactValue<Id extends FactId> = Exclude<ReturnType<(typeof DEPLOYMENT_FACTS)[Id]["parse"]>, undefined>;

export interface VerifiedDeployment {
  readonly fact: <Id extends FactId>(
    id: Id
  ) =>
    | {
        readonly value: FactValue<Id>;
        readonly provenance: DeclaredDeploymentSource;
      }
    | undefined;
}

interface DeploymentIdentity {
  readonly subject?: SubjectPins;
  readonly targetId: string;
  readonly targetVersion: string;
}

function refuse(detail: string): never {
  throw new DeclaredDeploymentError(`Declared deployment refused: ${detail}`);
}

function object(value: unknown, fields: readonly string[], label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(value, field))
  ) {
    refuse(`Invalid ${label}.`);
  }
  return value as Record<string, unknown>;
}

const SHA256 = /^[0-9a-f]{64}$/u;

function corroboration(value: unknown, read: DeclaredFactsInput["readArtifact"]) {
  if (!Array.isArray(value)) {
    refuse("Corroboration must be an array.");
  }
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    const { artifact, sha256 } = object(entry, ["artifact", "sha256"], "corroboration item");
    if (
      typeof artifact !== "string" ||
      !artifact.trim() ||
      seen.has(artifact) ||
      typeof sha256 !== "string" ||
      !SHA256.test(sha256)
    ) {
      refuse("Corroboration needs unique artifact names and lowercase SHA-256 digests.");
    }
    seen.add(artifact);
    const bytes = read(artifact);
    if (bytes !== undefined && createHash("sha256").update(bytes).digest("hex") !== sha256) {
      refuse(`Corroboration digest does not match artifact ${artifact}.`);
    }
    return { artifact, ...(bytes !== undefined && { sha256 }) };
  });
}

function verifiedEnvelope(input: DeclaredFactsInput, target: DeploymentIdentity) {
  // Missing signatures are refused by the shared envelope check, including an omitted signature field.
  const document = object(
    input.document,
    [
      "schemaVersion",
      "deployment",
      "facts",
      "kind",
      "signer",
      "issuedAt",
      "expiresAt",
      "subjectSha256",
      "requirementIds",
      "statement",
      ...(input.document && Object.hasOwn(input.document, "signature") ? ["signature"] : []),
    ],
    "file"
  );
  const { schemaVersion, facts, kind, requirementIds, signature, signer, issuedAt, expiresAt, statement } = document;
  if (schemaVersion !== 1 || kind !== "self-signed" || !Array.isArray(facts)) {
    refuse("Invalid file version, kind or fact list.");
  }
  if (!Array.isArray(requirementIds) || requirementIds.length !== 0) {
    refuse("requirementIds must be empty.");
  }
  const deployment = object(document.deployment, ["targetId", "targetVersion"], "deployment identity");
  if (
    deployment.targetId !== target.targetId ||
    deployment.targetVersion !== target.targetVersion ||
    (target.subject && subjectSha256(target.subject) !== subjectSha256(input.context.subject))
  ) {
    refuse("Deployment identity does not match the run.");
  }
  const payloadText = canonical({ type: "pdpp.declared-deployment", schemaVersion, deployment, facts });
  if (statement !== payloadText) {
    refuse("The statement does not match the structured facts.");
  }
  if (
    typeof signer !== "string" ||
    typeof issuedAt !== "string" ||
    typeof expiresAt !== "string" ||
    typeof document.subjectSha256 !== "string"
  ) {
    refuse("Invalid signature envelope.");
  }
  const envelope = {
    kind,
    requirementIds: [],
    signer,
    issuedAt,
    expiresAt,
    statement,
    subjectSha256: document.subjectSha256,
    signature: typeof signature === "string" ? signature : "",
  } as const;
  assertAttestationContext(input.context);
  const [refusal] = signedEnvelopeRefusals(envelope, input.context, "deployment");
  if (refusal) {
    refuse(refusal.detail);
  }

  return { envelope, facts };
}

/** A fact can reach the planner only after the complete document and all available corroboration verify. */
export function verifyDeclaredDeployment(input: DeclaredFactsInput, target: DeploymentIdentity): VerifiedDeployment {
  const { envelope, facts } = verifiedEnvelope(input, target);
  const payloadSha256 = statementSha256(envelope);
  const verified = new Map<string, { value: unknown; provenance: DeclaredDeploymentSource }>();
  for (const item of facts) {
    const { id, value, corroboration: attachments } = object(item, ["id", "value", "corroboration"], "fact item");
    if (typeof id !== "string" || !Object.hasOwn(DEPLOYMENT_FACTS, id)) {
      refuse("Unknown deployment fact ID.");
    }
    if (verified.has(id)) {
      refuse(`Duplicate deployment fact ID ${id}.`);
    }
    const entry = DEPLOYMENT_FACTS[id as FactId];
    const parsed = entry.parse(value);
    if (parsed === undefined) {
      refuse(`Invalid value for deployment fact ${id}.`);
    }
    verified.set(id, {
      value: parsed,
      provenance: {
        source: "Declared",
        ...(entry.contradiction === "none-possible" && { runCheck: entry.contradiction }),
        file: input.file,
        payloadSha256,
        corroboration: corroboration(attachments, input.readArtifact),
      },
    });
  }
  return {
    fact<Id extends FactId>(id: Id) {
      const entry = verified.get(id);
      return entry && { value: entry.value as FactValue<Id>, provenance: entry.provenance };
    },
  };
}
