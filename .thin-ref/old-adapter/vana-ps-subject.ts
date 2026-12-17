// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import type { SubjectPins } from "@pdpp/conformance-suite";

const SHA256 = /^[0-9a-f]{64}$/u;

/**
 * The subject this run assesses, read from the signed statements' subject.json that run.sh names in PDPP_VANA_SUBJECT.
 * run.sh names it only after `subject-pins.mjs --same-subject` has found its artifact and configuration digests equal to
 * the pins this run computed from its own trees, so the file states this run's build; the party is the one the statements
 * were signed for. The suite records the digest of this subject in the report, and screens a statement only against it.
 * Undefined when no file is named or it is not a subject: the suite then records no subject digest and screens nothing.
 */
export function subjectFrom(path: string | undefined): SubjectPins | undefined {
  if (!path) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
  const subject = value as Partial<SubjectPins> | null;
  const party = subject?.party as { id?: unknown; clientId?: unknown; issuer?: unknown } | undefined;
  if (
    !Array.isArray(subject?.artifactSha256) ||
    subject.artifactSha256.length === 0 ||
    !subject.artifactSha256.every((digest) => typeof digest === "string" && SHA256.test(digest)) ||
    typeof subject.configSha256 !== "string" ||
    !SHA256.test(subject.configSha256) ||
    typeof party?.id !== "string" ||
    party.id === "" ||
    [party.clientId, party.issuer].some((field) => field !== undefined && typeof field !== "string")
  ) {
    return undefined;
  }
  return subject as SubjectPins;
}
