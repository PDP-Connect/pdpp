// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { redactCredentials } from "../harness/adapter.ts";
import { ReportPathError } from "./local-files.ts";

export interface EvidencePackIdentity {
  readonly suite: { readonly name: string; readonly version: string; readonly sha256: string };
  readonly spec: { readonly sha256: string; readonly version: string };
  readonly run: { readonly startedAt: string; readonly finishedAt: string };
  readonly target: { readonly id: string; readonly version: string; readonly roles: readonly string[] };
  readonly capabilityAnswers?: object;
}

export interface EvidencePackViews {
  readonly report: object;
  readonly markdown: string;
  readonly assessment: object;
  readonly requirements: object;
}

/** Redact incidental credential fields without rewriting typed evidence codes, keys or verdicts. */
const CREDENTIAL_FIELD =
  /^(?:authorization|proxy[-_]?authorization|cookie|set[-_]?cookie|password|passwd|credential(?:s)?|secret|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|private[-_]?key|dpop)$/iu;

function coverText(value: string): string {
  // Pass a single JSON string to the reader; quoted fields or a JSON-looking label
  // in an output cannot change the shape of a report.
  return JSON.parse(redactCredentials(JSON.stringify(value))) as string;
}

function safeJson(value: object): string {
  return JSON.stringify(value, (key, member: unknown) => {
    if (CREDENTIAL_FIELD.test(key)) return "[redacted]";
    return typeof member === "string" ? coverText(member) : member;
  }, 2) + "\n";
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Pack only the report views passed by the existing writers, not raw exchanges, config or argv. */
export function writeEvidencePack(directory: string, identity: EvidencePackIdentity, views: EvidencePackViews): void {
  const files = [
    ["report.json", safeJson(views.report)],
    ["report.md", coverText(views.markdown)],
    ["assessment.json", safeJson(views.assessment)],
    ["requirements.json", safeJson(views.requirements)],
  ] as const;
  const manifest = safeJson({
    format: "pdpp-evidence-pack-v1",
    disclosure: "redacted-report-views",
    commandMode: "full-suite",
    ...identity,
    files: Object.fromEntries(files.map(([name, contents]) => [name, { sha256: sha256(contents) }])),
  });
  const output = resolve(directory);
  try {
    mkdirSync(output, { mode: 0o700 });
  } catch {
    throw new ReportPathError("Choose a new evidence-pack directory in an existing writable folder.");
  }

  const written: string[] = [];
  try {
    // Publish the manifest last; its presence marks the pack as complete. Never replace a file.
    for (const [name, contents] of [...files, ["manifest.json", manifest] as const]) {
      const destination = join(output, name);
      const descriptor = openSync(destination, "wx", 0o600);
      written.push(destination);
      try {
        writeFileSync(descriptor, contents, { encoding: "utf8" });
      } finally {
        closeSync(descriptor);
      }
    }
  } catch {
    // Only remove paths created by this invocation. If anything else appeared, leave it alone.
    for (const path of written.reverse()) {
      try { unlinkSync(path); } catch { /* preserve the original failure */ }
    }
    try { rmdirSync(output); } catch { /* may contain files we did not write */ }
    throw new ReportPathError("Could not finish the evidence pack. Choose a new writable directory.");
  }
}
