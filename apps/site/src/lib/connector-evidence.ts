// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const DIGEST = /^[a-f0-9]{64}$/u;
const reportSchema = z.object({
  schema: z.literal("pdpp.connector-test-evidence/1"),
  connector_key: z.string(),
  version: z.string(),
  environment: z.enum(["fixture", "provider-live"]),
  collection_profile_version: z.string(),
  artifact_digest: z.string(),
  revision: z.string(),
  run_date: z.iso.date(),
  scope: z.string(),
  checks: z
    .array(
      z.object({
        name: z.string().min(1),
        verdict: z.enum(["PASS", "FAIL", "UNKNOWN", "WEAK", "ADVISORY", "SKIP"]),
        required: z.boolean(),
      })
    )
    .min(1),
});
export function connectorEvidencePath(digest: string) {
  return `/conformance/connector-evidence/${digest}.json`;
}

export async function readConnectorReport(digest: string, siteRoot = process.cwd()) {
  if (!DIGEST.test(digest)) {
    return null;
  }
  try {
    const bytes = await readFile(path.join(siteRoot, "public", connectorEvidencePath(digest).slice(1)));
    if (createHash("sha256").update(bytes).digest("hex") !== digest) {
      return null;
    }
    const report = reportSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    if (!report.success || new Set(report.data.checks.map(({ name }) => name)).size !== report.data.checks.length) {
      return null;
    }
    return report.data;
  } catch {
    return null;
  }
}

export interface RequiredChecksSummary {
  label: string;
  outcome: "passed" | "open";
}

export function requiredChecksSummary(
  report: Pick<z.infer<typeof reportSchema>, "checks" | "environment">
): RequiredChecksSummary | undefined {
  const required = report.checks.filter((check) => check.required);
  if (required.length === 0) {
    return;
  }
  const passed = required.filter(({ verdict }) => verdict === "PASS").length;
  return {
    label: `${passed} of ${required.length} required ${report.environment === "fixture" ? "fixture" : "live-provider"} checks passed`,
    outcome: passed === required.length ? "passed" : "open",
  };
}
