// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import Link from "next/link";
import { notFound } from "next/navigation";
import { PdppConceptDoc, PdppConceptPage } from "@/components/layout/concept-page.tsx";
import { Text } from "@/components/typography/text.tsx";
import { formatDate } from "@/lib/app-directory.ts";
import { readConnectorEvidence, readConnectorSnapshot } from "@/lib/app-directory-sources.ts";
import { connectorEvidencePath, readConnectorReport, requiredChecksSummary } from "@/lib/connector-evidence.ts";

const labels = {
  PASS: "Passed",
  FAIL: "Failed",
  UNKNOWN: "Needs evidence",
  WEAK: "Partial evidence",
  ADVISORY: "Advisory",
  SKIP: "Skipped",
};

export async function generateStaticParams() {
  return (await readConnectorEvidence()).map((report) => ({ digest: report.report_sha256 }));
}

export default async function Page({ params }: { params: Promise<{ digest: string }> }) {
  const { digest } = await params;
  const [report, catalogue] = await Promise.all([
    readConnectorReport(digest),
    readConnectorSnapshot({ pinnedRevision: process.env.PDPP_UAT_CATALOGUE_REVISION }),
  ]);
  if (!report) {
    notFound();
  }
  const route = connectorEvidencePath(digest);
  const name =
    catalogue.connectors.find(({ key }) => key === report.connector_key)?.display_name ?? report.connector_key;
  const summary = requiredChecksSummary(report);
  const runType = report.environment === "fixture" ? "Fixture" : "Live provider";
  return (
    <PdppConceptPage>
      <PdppConceptDoc>
        <div className="mx-auto flex max-w-3xl flex-col gap-5 pt-10">
          <Link className="text-primary text-sm" href="/apps">
            Connectors
          </Link>
          <Text as="h1" size="title">
            {name} test evidence
          </Text>
          <Text as="p" color="muted" size="small">
            Version {report.version} · Collection Profile {report.collection_profile_version} · {runType} run{" "}
            <time dateTime={report.run_date}>{formatDate(report.run_date)}</time>
          </Text>
          {summary && (
            <Text as="p" size="lede" weight="semi">
              {summary.label}
            </Text>
          )}
          <Text as="p" color="muted" size="small">
            {report.scope}.
          </Text>
          <Text as="p" color="muted" size="small">
            A failed check found a problem. A skipped check could not run. Required checks need a pass for this fixture
            result to be complete. <Link href="/conformance/review#connector-results">Read the result key</Link>.
          </Text>
          <div className="border-border overflow-hidden rounded-lg border">
            <table className="w-full border-collapse text-left font-sans text-sm" data-slot="pdpp-boxed-table">
              <caption className="sr-only">
                {runType} check results for {name}
              </caption>
              <thead className="border-border bg-muted border-b">
                <tr>
                  <th className="px-4 py-3" scope="col">
                    Check
                  </th>
                  <th className="px-4 py-3 text-right" scope="col">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {report.checks.map((check) => (
                  <tr key={check.name}>
                    <th className="px-4 py-3 font-medium" scope="row">
                      {check.name.charAt(0).toUpperCase() + check.name.slice(1)}
                      <span className="text-muted-foreground block text-xs">
                        {check.required ? "Required" : "Optional"}
                      </span>
                    </th>
                    <td className="px-4 py-3 text-right align-top">{labels[check.verdict]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <a download href={route}>
              Download report JSON
            </a>
            <a
              href={`https://github.com/PDP-Connect/data-connectors/commit/${report.revision}`}
              rel="noopener"
              target="_blank"
            >
              Tested source revision ↗<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
          <details className="text-muted-foreground text-sm break-all">
            <summary>Release and report identity</summary>
            <p>
              Release artifact digest <code>{report.artifact_digest}</code>
            </p>
            <p>
              Report SHA-256 <code>{digest}</code>
            </p>
          </details>
        </div>
      </PdppConceptDoc>
    </PdppConceptPage>
  );
}
