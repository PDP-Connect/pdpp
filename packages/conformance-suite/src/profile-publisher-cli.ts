#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { inspectProfilePublisherEvidence } from "./profile-publisher.ts";
import { INPUT, reason } from "./report/verdict.ts";

const usage = `pnpm --filter @pdpp/conformance-suite conformance:profile-publisher --observations </path/to/file.json>

Inspect one observation document offline. The JSON identifies a document
inspection and carries no run verdict. Exit codes are 0 (document checks passed),
1 (a document check failed), and 2 (incomplete evidence or invalid input).
`;

const exitCodes = { pass: 0, fail: 1, incomplete: 2 };

export function runProfilePublisherCli(argv: string[], output: Pick<typeof process, "stdout" | "stderr">) {
  let values: ReturnType<typeof parseArgs>["values"];
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        observations: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch {
    output.stderr.write(usage);
    return 2;
  }
  if (values.help) {
    output.stdout.write(usage);
    return 0;
  }
  if (typeof values.observations !== "string") {
    output.stderr.write(usage);
    return 2;
  }

  const deployment = {
    outcome: "not-run",
    reason: reason.input(INPUT.publisherSubjectMissing, "Offline inspection has no independently pinned run subject."),
  };
  const writeDiagnostic = (inspection: unknown) => {
    output.stdout.write(`${JSON.stringify({ kind: "document-inspection", runVerdict: false, deployment, inspection }, null, 2)}\n`);
  };
  try {
    const inspection = inspectProfilePublisherEvidence(readFileSync(values.observations));
    writeDiagnostic(inspection);
    return exitCodes[inspection.status];
  } catch {
    writeDiagnostic({ status: "incomplete", reason: "invalid-or-unsupported-observation" });
    output.stderr.write("Supply readable JSON observations with complete profile and deployment pins.\n");
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = runProfilePublisherCli(process.argv.slice(2), process);
}
