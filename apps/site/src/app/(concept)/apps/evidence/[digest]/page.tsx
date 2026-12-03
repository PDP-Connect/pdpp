// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PdppConceptDoc, PdppConceptPage } from "@/components/layout/concept-page.tsx";
import { Text } from "@/components/typography/text.tsx";
import { formatDate } from "@/lib/app-directory.ts";
import { readConnectorEvidence } from "@/lib/app-directory-sources.ts";

const DIGEST = /^[a-f0-9]{64}$/u;
const reportSchema = z.object({
  schema: z.literal("pdpp.connector-test-evidence/1"),
  connector_key: z.string(),
  version: z.string(),
  collection_profile_version: z.string(),
  artifact_digest: z.string(),
  revision: z.string(),
  run_date: z.iso.date(),
  scope: z.string(),
  checks: z
    .array(
      z.object({
        name: z.string(),
        verdict: z.enum(["PASS", "FAIL", "UNKNOWN", "WEAK", "ADVISORY", "SKIP"]),
        required: z.boolean(),
      })
    )
    .min(1),
});
const labels = {
  PASS: "Passed",
  FAIL: "Failed",
  UNKNOWN: "Needs evidence",
  WEAK: "Partially tested",
  ADVISORY: "Advisory",
  SKIP: "Skipped",
};

export async function generateStaticParams() {
  return (await readConnectorEvidence()).map((report) => ({ digest: report.report_sha256 }));
}

export default async function Page({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  if (!DIGEST.test(digest)) {
    notFound();
  }
  const route = `/conformance/connector-evidence/${digest}.json`;
  const bytes = await readFile(path.join(process.cwd(), "public", route.slice(1))).catch(() => null);
  if (!bytes || createHash("sha256").update(bytes).digest("hex") !== digest) {
    notFound();
  }
  const report = reportSchema.parse(JSON.parse(bytes.toString("utf8")));
  return (
    <PdppConceptPage>
      <PdppConceptDoc>
        <div className="mx-auto flex max-w-3xl flex-col gap-5 pt-10">
          <Link className="text-primary text-sm" href="/apps">
            Connectors
          </Link>
          <Text as="h1" size="title">
            {report.connector_key} test evidence
          </Text>
          <Text as="p" color="muted" size="small">
            Version {report.version} · Collection Profile {report.collection_profile_version} ·{" "}
            {formatDate(report.run_date)}
          </Text>
          <Text as="p" size="body">
            {report.scope}.
          </Text>
          <div className="border-border overflow-hidden rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="border-border bg-muted border-b">
                <tr>
                  <th className="px-4 py-3" scope="col">
                    Check
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {report.checks.map((check) => (
                  <tr key={check.name}>
                    <th className="px-4 py-3 font-medium" scope="row">
                      {check.name}
                      {check.required && (
                        <span className="text-muted-foreground block text-xs">Required for review</span>
                      )}
                    </th>
                    <td className="px-4 py-3">{labels[check.verdict]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <a download href={route}>
              Download report JSON
            </a>
            <a href={`https://github.com/PDP-Connect/data-connectors/commit/${report.revision}`}>
              View tested source revision
            </a>
          </div>
          <details className="text-muted-foreground text-sm break-all">
            <summary>Artifact identity</summary>
            <p>
              <code>{report.artifact_digest}</code>
            </p>
          </details>
        </div>
      </PdppConceptDoc>
    </PdppConceptPage>
  );
}
