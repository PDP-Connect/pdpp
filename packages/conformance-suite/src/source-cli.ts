#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { runSourceSuite } from "./source/runner.ts";
import { parseSourceTarget } from "./source/target.ts";

const usage = `pnpm --filter @pdpp/conformance-suite conformance:source --target <manifest.json> --allow-target-reads

--allow-target-reads confirms permission to make read-only requests to every
address in the manifest, using only synthetic or explicitly consenting data.
Set PDPP_SOURCE_OWNER_TOKEN in the environment for full owner reads.
The JSON report is printed to stdout. Exit codes are 0 (observations passed),
1 (a check failed) and 2 (incomplete evidence or invalid run configuration).
`;

const exitCodes = { pass: 0, fail: 1, "not-tested": 2 };

interface CliOutput {
  stderr: (message: string) => void;
  stdout: (message: string) => void;
}

export async function runSourceCli(argv: string[], token: string | undefined, output: CliOutput): Promise<number> {
  let args: ReturnType<typeof parseArgs>["values"];
  try {
    ({ values: args } = parseArgs({
      args: argv,
      options: {
        target: { type: "string" },
        "allow-target-reads": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch {
    output.stderr(usage);
    return 2;
  }
  if (args.help) {
    output.stdout(usage);
    return 0;
  }
  if (typeof args.target !== "string" || args["allow-target-reads"] !== true) {
    output.stderr(usage);
    return 2;
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(args.target, "utf-8"));
  } catch {
    output.stderr("Provide a readable JSON source target manifest.\n");
    return 2;
  }
  let target: ReturnType<typeof parseSourceTarget>;
  try {
    target = parseSourceTarget(manifest);
  } catch (error) {
    output.stderr(`${error instanceof Error ? error.message : "Invalid source target manifest."}\n`);
    return 2;
  }

  const report = await runSourceSuite(target, token);
  output.stdout(`${JSON.stringify(report, null, 2)}\n`);
  return exitCodes[report.status];
}

if (import.meta.main) {
  runSourceCli(process.argv.slice(2), process.env.PDPP_SOURCE_OWNER_TOKEN, {
    stdout: (message) => process.stdout.write(message),
    stderr: (message) => process.stderr.write(message),
  }).then(
    (status) => {
      process.exitCode = status;
    },
    () => {
      process.stderr.write("Source run stopped before it could produce a report.\n");
      process.exitCode = 2;
    }
  );
}
