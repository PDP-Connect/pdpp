#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { inspectProfilePublisherEvidence } from "./profile-publisher.ts";

const usage = `pnpm --filter @pdpp/conformance-suite conformance:profile-publisher --observations </path/to/file.json>

Evaluate one clause offline from scrubbed observations. The JSON result goes to
stdout. Exit codes are 0 (pass or documented inapplicability), 1 (a finding
failed), and 2 (incomplete evidence or invalid input).
`;

const exitCodes = { pass: 0, fail: 1, incomplete: 2, "not-applicable": 0 };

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

  try {
    const report = inspectProfilePublisherEvidence(readFileSync(values.observations));
    output.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return exitCodes[report.status];
  } catch {
    output.stderr.write("Supply readable JSON observations with complete profile and deployment pins.\n");
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = runProfilePublisherCli(process.argv.slice(2), process);
}
