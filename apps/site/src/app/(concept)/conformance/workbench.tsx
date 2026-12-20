// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

"use client";

import Link from "next/link";
import type { ChangeEvent } from "react";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { PdppTerminal } from "@/components/elements/terminal.tsx";
import { Text } from "@/components/typography/text.tsx";
import type { ConformancePageData as Data } from "./data.ts";
import { CoreReportVersionMismatch, parseReport } from "./report.ts";
import { parseSourceReport } from "./source-report.ts";

type Report = ReturnType<typeof parseReport>;
type SourceReport = ReturnType<typeof parseSourceReport>;
type OpenReport = { key: string; name: string; filename: string; slot: number } & (
  | { kind: "core"; report: Report }
  | { kind: "source"; report: SourceReport }
);
const PATH = "packages/conformance-suite";
const EXERCISE_CONFIG = `${PATH}/examples/projection-target.json`;
const REPOSITORY = "https://github.com/PDP-Connect/pdpp";
const CLI = `node --import tsx ${PATH}/src/cli.ts`;
const CORE_SETUP = {
  "authorization-server": {
    path: "as-target.ts",
    firstCase: "AS-19/authorization-code-redemption-is-not-replayable",
    report: "as",
  },
  "resource-server": {
    path: "rs-target.json",
    firstCase: "RS-2/field-projection-not-exceeded",
    report: "rs",
  },
  client: {
    path: `${PATH}/examples/my-client-adapter.mjs`,
    firstCase: "CL-1/authorization-request-names-only-the-accepted-source",
    report: "client",
  },
};
const ROLES = {
  "resource-server": "Resource server",
  "authorization-server": "Authorization server",
  client: "Client app",
  source: "Source declaration",
} as const;
type Role = keyof typeof ROLES;
const LABELS = {
  pass: "Passed",
  warning: "Warning",
  fail: "Failed",
  inconclusive: "Inconclusive",
  "not-run": "Not run",
  error: "Error",
  "not-applicable": "Not applicable",
};
// The Source suite reports each check as pass, fail or not-tested; it has its own verdict words.
const SOURCE_LABELS = { pass: "Passed", fail: "Failed", "not-tested": "Not tested" };
const ACTION = "rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:border-primary";
const LOCAL_PATH = /^[a-zA-Z0-9_./-]+$/u;
const PANEL = "min-w-0 rounded-xl border border-border bg-background p-5 sm:p-7";

function Code({ children, label = "Run in a terminal" }: { children: string; label?: string }) {
  return (
    <div className="min-w-0 [&_pre]:[overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap!">
      <PdppTerminal command={children} label={label} />
    </div>
  );
}

function InstallRunner({ data }: { data: Data }) {
  const archive = data.runnerArchive;
  return (
    <div className="space-y-3">
      <p>
        <a
          className={ACTION}
          href={archive ? `${archive.path}/runner.tar.gz` : `${REPOSITORY}/archive/${data.revision}.tar.gz`}
        >
          Download the runner
        </a>
      </p>
      <p className="text-muted-foreground text-sm">
        Extract the archive and open a terminal in the extracted folder. Use Node 24.15 or later and pnpm.
      </p>
      <Code label="Install dependencies">{"pnpm --filter @pdpp/conformance-suite... install --frozen-lockfile"}</Code>
      <details className="text-sm">
        <summary className="cursor-pointer">Runner version and source</summary>
        <p className="mt-2">
          This page and the downloaded runner use the same suite.{" "}
          {archive ? (
            <code>{data.revision}</code>
          ) : (
            <a href={`${REPOSITORY}/tree/${data.revision}/${PATH}`}>Browse this revision</a>
          )}
        </p>
        <p className="break-all">
          Suite SHA-256 <code>{data.suiteSha}</code>
        </p>
        {archive && (
          <p className="break-all">
            Archive SHA-256 <code>{archive.sha256}</code>
          </p>
        )}
      </details>
    </div>
  );
}

function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="border-border min-w-0 border-t pt-5">
      <Text as="h3" size="heading">
        {title}
      </Text>
      <div className="mt-3 min-w-0 space-y-3">{children}</div>
    </li>
  );
}

function Demo({ data }: { data: Data }) {
  const [corrected, setCorrected] = useState(false);
  const result = corrected ? data.demo.after : data.demo.before;
  return (
    <section className="scroll-mt-20" id="demo">
      <Text as="h2" size="title">
        See a failed check
      </Text>
      <p className="text-muted-foreground mt-2 max-w-[65ch]">
        Replay two recorded suite runs on a synthetic server. The grant allows only the note ID. The test checks the
        fields returned by the server.
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className={PANEL}>
          <Text as="h3" size="heading">
            Expected
          </Text>
          <p className="my-2">Fields in the issued grant</p>
          <code className="font-mono text-sm">{data.demo.approvedFields.join(", ")}</code>
        </div>
        <div aria-live="polite" className={PANEL}>
          <div className="flex items-baseline justify-between gap-3">
            <Text as="h3" size="heading">
              Observed
            </Text>
            <strong className="font-mono text-xs">
              {result.outcome === "fail" ? "Failed" : "Passed"} · HTTP {result.status}
            </strong>
          </div>
          <pre className="my-3! overflow-x-auto text-sm">
            <code>{JSON.stringify(result.record, null, 2)}</code>
          </pre>
          <p className="text-sm">{result.detail ?? "This case passed. Other checks were outside this run."}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className={ACTION} onClick={() => setCorrected(!corrected)} type="button">
          {corrected ? "Show the failing replay" : "Show the replay after the fix"}
        </button>
      </div>
      <details className="mt-4 text-sm">
        <summary>Run provenance</summary>
        <p className="mt-2 break-all">
          <CaseSpecLink caseId={data.demo.caseId} data={data} /> · {data.demo.caseId}
          <br />
          Suite SHA-256 {data.suiteSha}
          <br />
          Fixture SHA-256 {data.demo.fixtureDigest}
        </p>
      </details>
    </section>
  );
}

function TargetSetup({ data, role }: { data: Data; role: Role }) {
  const setup = data.setups[role];
  const bundled = data.runnerArchive;
  const guide = bundled ? `${bundled.path}/${setup.file}` : `${REPOSITORY}/blob/${data.revision}/${PATH}/${setup.file}`;
  return (
    <details>
      <summary className="cursor-pointer font-medium">How to prepare this target</summary>
      <div className="mt-3 space-y-3 text-sm [&_li]:ml-5 [&_ol]:list-decimal [&_pre]:[overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap [&_ul]:list-disc">
        <ReactMarkdown
          urlTransform={(url) => {
            const safe = defaultUrlTransform(url);
            if (!safe) {
              return safe;
            }
            const resolved = new URL(safe, new URL(guide, "https://preview.invalid"));
            if (resolved.origin !== "https://preview.invalid") {
              return resolved.href;
            }
            const pathname = resolved.pathname.endsWith(".ts") ? `${resolved.pathname}.txt` : resolved.pathname;
            return `${pathname}${resolved.hash}`;
          }}
        >
          {setup.markdown}
        </ReactMarkdown>
        <p>
          <a href={guide}>Full setup reference</a>
        </p>
      </div>
    </details>
  );
}

function RolePlan({ data, role }: { data: Data; role: Role }) {
  const setup = role === "source" ? undefined : CORE_SETUP[role];
  const path = setup?.path ?? "source-target.json";
  const report = `${setup?.report ?? "source"}-report.json`;
  const target = `${CLI} --target ./${path}`;
  const run = setup
    ? `${target} \\\n  --json ${report}`
    : `node --import tsx ${PATH}/src/source-cli.ts \\\n  --target ${path} --allow-target-reads --json ${report}`;
  return (
    <ol className="my-6 space-y-6">
      <Step title="Get the runner">
        <InstallRunner data={data} />
      </Step>
      <Step title="Prepare your target">
        <p>
          Use a disposable deployment and synthetic records. Save the target as <code>{path}</code>.
        </p>
        <TargetSetup data={data} role={role} />
      </Step>
      <Step title="Run the checks">
        <Code label="Run and save a report">{run}</Code>
        <p>
          Open <code>{report}</code> in <a href="#report">Read a report</a>.
        </p>
        {setup ? (
          <details className="text-sm">
            <summary className="cursor-pointer">Check setup or run just one case</summary>
            <div className="mt-3 space-y-3">
              <Code label="Check target setup (no cases)">{`${target} \\\n  --check-target ${role}`}</Code>
              <Code label="Run one case">{`${target} \\\n  --case ${setup.firstCase} \\\n  --json ${setup.report}-case.json`}</Code>
              <Code label="List all cases and review procedures">{`${CLI} --plan ${role}`}</Code>
            </div>
          </details>
        ) : null}
      </Step>
    </ol>
  );
}

function Exercise({ data }: { data: Data }) {
  const run = `${CLI} --target ${EXERCISE_CONFIG}`;
  return (
    <details className="border-border mt-6 border-t pt-4" id="exercise">
      <summary className="cursor-pointer font-medium">Run the example on your machine</summary>
      <ol className="mt-4 space-y-6">
        <Step title="Install and start the example">
          <InstallRunner data={data} />
          <Code label="Start the synthetic resource server">{`node ${PATH}/examples/projection-server.mjs`}</Code>
        </Step>
        <Step title="Run the field check">
          <p>
            Leave the server running. In a second terminal at the same checkout, run the check and look for the
            unexpected field in the local diagnostic.
          </p>
          <Code label="Reproduce the failure">{`${run} \\\n  --case ${data.demo.caseId} \\\n  --json before.json --private-diagnostics before.private.json`}</Code>
        </Step>
        <Step title="Repair and rerun">
          <p>
            Edit the example server to return only approved fields, restart it and rerun the case. Open{" "}
            <code>after.json</code> in <a href="#report">Read a report</a>.
          </p>
          <Code label="Run the same case after the repair">{`${run} \\\n  --case ${data.demo.caseId} --json after.json`}</Code>
          <p className="text-muted-foreground text-sm">
            A passing case can exit 2 because it leaves the rest of the role incomplete. Keep the private diagnostic on
            your machine. Stop the server with Ctrl+C.
          </p>
        </Step>
      </ol>
    </details>
  );
}

function CaseSpecLink({ caseId, data }: { caseId: string; data: Data }) {
  const [requirement] = caseId.split("/");
  const planItem = Object.values(data.plans)
    .flatMap((plan) => plan.items)
    .find(({ id }) => id === requirement);
  const anchor = planItem?.specAnchor ?? "#conformance";
  return (
    <a href={`${REPOSITORY}/blob/${data.spec.revision}/spec-core.md${anchor}`} rel="noopener" target="_blank">
      Core requirement ↗<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function localArgument(path: string): string | undefined {
  if (!LOCAL_PATH.test(path)) {
    return undefined;
  }
  return path.startsWith("/") ? path : `./${path}`;
}

const OPEN_EVIDENCE_LABELS = {
  fail: "Failed",
  error: "Error",
  "not-run": "Not run",
  inconclusive: "Inconclusive",
  warning: "Warning",
  uncovered: "No case in this suite release decides it",
};
const EVIDENCE_PAGE_SIZE = 12;

function OpenEvidence({ data, report }: { data: Data; report: Report }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(EVIDENCE_PAGE_SIZE);
  const search = query.trim().toLowerCase();
  const visible = report.openClauses.filter(
    (clause) => clause.id.toLowerCase().includes(search) || clause.statement.toLowerCase().includes(search)
  );
  const procedures = new Map(Object.values(data.plans).flatMap((plan) => Object.entries(plan.evidence)));
  return (
    <details className="border-border mt-3 rounded border p-3 text-sm">
      <summary>Reported clause evidence · {report.openClauses.length} failed or incomplete clauses</summary>
      <ul className="mt-3 space-y-1">
        {report.readiness.map(({ role, tested, reviewed, pending, failed, notApplicable }) => (
          <li key={role}>
            <strong>{role}</strong> · {tested} tested · {reviewed} reviewed · {pending} pending · {failed} failed ·{" "}
            {notApplicable} not applicable
          </li>
        ))}
      </ul>
      <p className="mt-2">These are reported evidence counts. Register admission uses a separate review.</p>
      {report.openClauses.length ? (
        <div className="mt-3">
          <label htmlFor={id}>Find an obligation by clause or wording</label>
          <input
            className="border-border mt-1 block w-full rounded border px-2 py-1"
            id={id}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setLimit(EVIDENCE_PAGE_SIZE);
            }}
            type="search"
            value={query}
          />
          {visible.length === 0 ? <p className="mt-2">No obligations match that search.</p> : null}
          <ul className="mt-3 space-y-2">
            {visible.slice(0, limit).map((clause) => {
              const procedure = clause.procedure ? procedures.get(clause.procedure) : undefined;
              return (
                <li className="border-border border-t pt-2" key={clause.id}>
                  <a
                    href={`${REPOSITORY}/blob/${data.spec.revision}/spec-core.md?plain=1#L${clause.line}`}
                    rel="noopener"
                    target="_blank"
                  >
                    Core {clause.id}
                  </a>{" "}
                  · {OPEN_EVIDENCE_LABELS[clause.outcome]}
                  <p className="mt-1">{clause.statement}</p>
                  {clause.applicability === "always" ? null : (
                    <p className="mt-1">Applies when {clause.applicability}.</p>
                  )}
                  {procedure ? (
                    <details className="mt-2">
                      <summary>Evidence procedure</summary>
                      <dl className="mt-2 ml-3 space-y-1">
                        <dt className="font-medium">Set up</dt>
                        <dd>{procedure.setup}</dd>
                        <dt className="font-medium">Controls</dt>
                        <dd>{procedure.controls}</dd>
                        <dt className="font-medium">Observe</dt>
                        <dd>{procedure.observe}</dd>
                        <dt className="font-medium">Confirm applicability</dt>
                        <dd>{procedure.applicabilityEvidence}</dd>
                        {procedure.profileScope ? (
                          <>
                            <dt className="font-medium">Profile scope</dt>
                            <dd>{procedure.profileScope}</dd>
                          </>
                        ) : null}
                        {procedure.review ? (
                          <>
                            <dt className="font-medium">Independent review</dt>
                            <dd>{procedure.review}</dd>
                          </>
                        ) : null}
                      </dl>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {visible.length > limit ? (
            <button className={`${ACTION} mt-3`} onClick={() => setLimit(limit + EVIDENCE_PAGE_SIZE)} type="button">
              Show {Math.min(EVIDENCE_PAGE_SIZE, visible.length - limit)} more obligations
            </button>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

function ReplayPaths({
  target,
  original,
  setTarget,
  setOriginal,
  targetLabel = "Local target path",
  showReport = true,
}: {
  target: string;
  original: string;
  setTarget: (path: string) => void;
  setOriginal: (path: string) => void;
  targetLabel?: string;
  showReport?: boolean;
}) {
  const uid = useId();
  return (
    <div className="mb-3 grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm" htmlFor={`${uid}-config`}>
        {targetLabel}
        <input
          className="border-border mt-1 block w-full rounded border px-2 py-1 font-mono"
          id={`${uid}-config`}
          onChange={(event) => setTarget(event.currentTarget.value)}
          value={target}
        />
      </label>
      {showReport ? (
        <label className="min-w-0 text-sm" htmlFor={`${uid}-original`}>
          Local path to this report
          <input
            className="border-border mt-1 block w-full rounded border px-2 py-1 font-mono"
            id={`${uid}-original`}
            onChange={(event) => setOriginal(event.currentTarget.value)}
            value={original}
          />
        </label>
      ) : null}
    </div>
  );
}

function ReportPins({ report }: { report: Report }) {
  return (
    <details className="mt-2 text-sm">
      <summary>Reported build and fixture</summary>
      <p className="mt-2">
        These digests come from the report. Confirm the deployment and who ran it with the person who shared it.
      </p>
      <dl className="text-muted-foreground mt-2 space-y-1 text-xs">
        <dt>Target ID digest</dt>
        <dd className="font-mono break-all">{report.target}</dd>
        <dt>Target version digest</dt>
        <dd className="font-mono break-all">{report.targetVersion}</dd>
        {report.reviewIdentity ? (
          <>
            <dt>Deployment SHA-256</dt>
            <dd className="font-mono break-all">{report.reviewIdentity.deploymentSha256}</dd>
            <dt>Adapter fixture SHA-256</dt>
            <dd className="font-mono break-all">{report.reviewIdentity.adapterFixtureSha256}</dd>
          </>
        ) : null}
      </dl>
    </details>
  );
}

function CaseCountLine({ report }: { report: Report }) {
  const { passed, failed, warning, inconclusive, notRun, error, notApplicable } = report.caseCounts;
  return (
    <p className="mt-3 text-sm">
      Case results · {passed} passed · {failed} failed · {notRun} not run · {inconclusive} inconclusive · {error} error
      {warning ? ` · ${warning} warning` : ""}
      {notApplicable ? ` · ${notApplicable} not applicable` : ""}
      {report.missing ? ` · ${report.missing} missing from report` : ""}
    </p>
  );
}

function ReplayDetails({
  original,
  output,
  report,
  replay,
  setOriginal,
  setTarget,
  target,
}: {
  original: string;
  output: string;
  report: Report;
  replay: string | undefined;
  setOriginal: (value: string) => void;
  setTarget: (value: string) => void;
  target: string;
}) {
  const targetPath = localArgument(target);
  const reportPath = localArgument(original);
  return (
    <details className="border-border mt-4 rounded border p-3">
      <summary>Reproduce this report</summary>
      <p className="my-2 text-sm">
        Use the <a href="#test">pinned runner</a> and the same disposable target configuration.
        {report.reviewIdentity
          ? " The runner checks the reported deployment and fixture pins before running cases."
          : " This report has no deployment or fixture pins. Confirm those separately before comparing results."}
        {report.roles.length === 1 && report.roles.includes("client")
          ? " For a client-only run, verify the peer endpoint separately."
          : null}
      </p>
      <ReplayPaths original={original} setOriginal={setOriginal} setTarget={setTarget} target={target} />
      {report.roles.length === 1 && report.roles.includes("resource-server") ? (
        <button className={`${ACTION} mb-3`} onClick={() => setTarget(EXERCISE_CONFIG)} type="button">
          Use the local exercise target
        </button>
      ) : null}
      {(target && !targetPath) || (original && !reportPath) ? (
        <p className="mb-2 text-sm" role="status">
          Use paths with letters, digits, dots, slashes, hyphens or underscores.
        </p>
      ) : null}
      {replay ? (
        <>
          <p className="mb-2 text-sm">Run every case for the target’s reported roles.</p>
          <Code>{`${replay} --json ${output}-full.json`}</Code>
        </>
      ) : null}
    </details>
  );
}

function CaseList({
  data,
  output,
  replay,
  report,
}: {
  data: Data;
  output: string;
  replay: string | undefined;
  report: Report;
}) {
  const seen = [...report.cases].sort(
    (left, right) => Number(right.outcome === "fail") - Number(left.outcome === "fail")
  );
  return (
    <ul className="mt-4 max-h-[28rem] space-y-2 overflow-y-auto">
      {seen.map((item, index) => (
        <li key={item.id}>
          <details className="border-border rounded border p-2">
            <summary className="cursor-pointer text-sm break-words">
              {LABELS[item.outcome]} · {item.id}
              {item.statuses.length ? ` (HTTP ${item.statuses.join(", ")})` : ""}
            </summary>
            <p className="my-2 text-sm">
              {item.assertion} <CaseSpecLink caseId={item.id} data={data} />
            </p>
            {replay ? (
              <Code>{`${replay} --case ${item.id} --json ${output}-case-${index + 1}.json --private-diagnostics ${output}-case-${index + 1}.private.json`}</Code>
            ) : (
              <p className="text-sm">
                Set the two local paths under “Reproduce this report” for the exact case command.
              </p>
            )}
            <p className="mt-2 text-sm">
              After a fix, use the <a href="#test">role setup</a> for the repaired build and select this case ID. Keep
              that result separate from this report. Private diagnostics stay on your machine.
            </p>
          </details>
        </li>
      ))}
    </ul>
  );
}

function CoreReportCard({
  data,
  filename,
  name,
  report,
  slot,
}: {
  data: Data;
  filename: string;
  name: string;
  report: Report;
  slot: number;
}) {
  const [config, setConfig] = useState("");
  const [original, setOriginal] = useState(filename);
  const targetPath = localArgument(config);
  const reportPath = localArgument(original);
  const replay = targetPath && reportPath ? `${CLI} --target ${targetPath} --match-report ${reportPath}` : undefined;
  const output = `pdpp-report-${slot}`;
  return (
    <article className={PANEL}>
      <Text as="h3" className="break-words" size="heading">
        {name} · {report.selected ? "Single case" : "Role run"}
      </Text>
      <p className="mt-2 text-sm">
        {report.roles.join(", ")} · {data.spec.version}
      </p>
      <ReportPins report={report} />
      <CaseCountLine report={report} />
      <Link className="mt-1 inline-block text-sm" href="/conformance/review#results">
        What each result means
      </Link>
      <OpenEvidence data={data} report={report} />
      <ReplayDetails
        original={original}
        output={output}
        replay={replay}
        report={report}
        setOriginal={setOriginal}
        setTarget={setConfig}
        target={config}
      />
      <CaseList data={data} output={output} replay={replay} report={report} />
    </article>
  );
}

function SourceCheck({ check }: { check: Pick<SourceReport["declaration"], "status" | "httpStatus" | "reason"> }) {
  return (
    <span>
      {SOURCE_LABELS[check.status]}
      {check.httpStatus ? ` · HTTP ${check.httpStatus}` : ""}
      {check.reason ? ` · ${check.reason}` : ""}
    </span>
  );
}

function SourceReportCard({
  data,
  name,
  report,
  slot,
}: {
  data: Data;
  name: string;
  report: SourceReport;
  slot: number;
}) {
  const [target, setTarget] = useState("source-target.json");
  const targetPath = localArgument(target);
  return (
    <article className={PANEL}>
      <Text as="h3" className="break-words" size="heading">
        {name} · Source observations
      </Text>
      <Link className="mt-1 inline-block text-sm" href="/conformance/review#results">
        What each result means
      </Link>
      <p className="mt-2 text-sm">
        <SourceCheck check={report} /> · Core v{report.protocolVersion}
      </p>
      <dl className="mt-4 space-y-2 text-sm">
        <div>
          <dt className="font-medium">
            Published declaration{report.declaration.version ? ` v${report.declaration.version}` : ""}
          </dt>
          <dd>
            <SourceCheck check={report.declaration} />
          </dd>
          {report.declaration.issueCount ? (
            <dd>{report.declaration.issueCount} declaration issues in the local report.</dd>
          ) : null}
        </div>
        <div>
          <dt className="font-medium">Declared endpoints</dt>
          <dd>
            <SourceCheck check={report.endpointInventory} /> · {report.endpointInventory.probes.length} probes
          </dd>
          {report.endpointInventory.probes.length ? (
            <dd>
              <ol className="mt-1 ml-5 list-decimal">
                {report.endpointInventory.probes.map((probe) => (
                  <li key={probe.index}>
                    <SourceCheck check={probe} />
                  </li>
                ))}
              </ol>
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="font-medium">Full owner records</dt>
          <dd>
            <SourceCheck check={report.records} />
          </dd>
          {report.records.streams.length ? (
            <dd>
              <ol className="mt-1 ml-5 list-decimal">
                {report.records.streams.map((stream) => (
                  <li key={stream.index}>
                    <SourceCheck check={stream} /> · {stream.recordsChecked} records, {stream.pagesChecked} pages
                  </li>
                ))}
              </ol>
            </dd>
          ) : null}
        </div>
      </dl>
      <details className="border-border mt-4 rounded border p-3 text-sm">
        <summary>Reproduce these Source checks</summary>
        <dl className="my-2">
          <dt>Manifest SHA-256</dt>
          <dd className="font-mono break-all">{report.pins.targetSha256}</dd>
          <dt>Declaration SHA-256</dt>
          <dd className="font-mono break-all">{report.pins.declarationSha256}</dd>
        </dl>
        <p className="my-2">
          Use the pinned checkout, the same manifest and a synthetic owner account. Endpoint numbers follow the
          manifest. Record rows follow the declaration.{" "}
          <a href={`${REPOSITORY}/blob/${data.revision}/${PATH}/SOURCE.md`}>Read the Source setup and sharing guide.</a>
        </p>
        <p className="mb-2">
          This suite release cannot match a Source run to its original: the report records only the deployment revision
          label the operator supplied. Run the same manifest to a new file, then compare its two digests with the ones
          above.
        </p>
        <ReplayPaths
          original=""
          setOriginal={() => undefined}
          setTarget={setTarget}
          showReport={false}
          target={target}
          targetLabel="Local Source manifest path"
        />
        {targetPath ? (
          <Code>{`node --import tsx packages/conformance-suite/src/source-cli.ts --target ${targetPath} --allow-target-reads --json source-report-${slot}-rerun.json`}</Code>
        ) : (
          <p className="text-sm" role="status">
            Use a path with letters, digits, dots, slashes, hyphens or underscores.
          </p>
        )}
      </details>
      <p className="mt-3 text-sm">
        Source checks cover publication and served data. Core role, Collection Profile and register evidence are
        separate.
      </p>
    </article>
  );
}

function ReportViewer({ data }: { data: Data }) {
  const [reports, setReports] = useState<OpenReport[]>([]);
  const [errors, setErrors] = useState<{ message: string; versionMismatch?: boolean }[]>([]);
  const latestSelection = useRef(0);
  async function openReports(event: ChangeEvent<HTMLInputElement>) {
    latestSelection.current += 1;
    const selection = latestSelection.current;
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = "";
    setErrors([]);
    setReports([]);
    if (files.length > 3) {
      setErrors([{ message: "Choose up to three reports at a time." }]);
      return;
    }
    const results = await Promise.all(
      files.map(async (file, index) => {
        const name = `Report ${index + 1} · ${file.name}`;
        try {
          if (file.size > 8 * 1024 * 1024) {
            throw new Error("Choose a report smaller than 8 MiB.");
          }
          const value: unknown = JSON.parse(await file.text());
          const entry = { key: `${selection}-${index}`, name, filename: file.name, slot: index + 1 };
          if (value && typeof value === "object" && "suite" in value && value.suite === "source") {
            return {
              ...entry,
              kind: "source" as const,
              report: parseSourceReport(value, data.suiteSha, data.spec.sha256),
            };
          }
          return {
            ...entry,
            kind: "core" as const,
            report: parseReport(value, data.suiteSha, data.spec.sha256, data.plans),
          };
        } catch (error) {
          return {
            error: {
              message: `${name} · ${error instanceof SyntaxError ? "Choose a valid JSON report." : (error as Error).message}`,
              versionMismatch: error instanceof CoreReportVersionMismatch,
            },
          };
        }
      })
    );
    if (selection !== latestSelection.current) {
      return;
    }
    setReports(results.flatMap((result) => ("report" in result && result.report ? [result] : [])));
    setErrors(results.flatMap((result) => ("error" in result && result.error ? [result.error] : [])));
  }
  return (
    <section className="scroll-mt-20" id="report">
      <Text as="h2" size="title">
        Inspect a run
      </Text>
      <p className="text-muted-foreground mt-2 max-w-[68ch]">
        Select up to three shareable Core or Source reports from this suite revision together. The files are read in
        this browser, and each report keeps its own scope and verdicts. A new selection replaces the previous one.
      </p>
      <label className="mt-4 block font-medium" htmlFor="conformance-report">
        Core or Source report JSON
      </label>
      <input
        accept=".json,application/json"
        className="border-border mt-2 block max-w-full rounded border p-2"
        id="conformance-report"
        multiple
        onChange={openReports}
        type="file"
      />
      <div aria-live="polite" className="mt-3">
        {errors.map((error) => (
          <p className="text-sm" key={error.message}>
            {error.message}
            {error.versionMismatch && (
              <>
                {" "}
                Open it with the suite version that produced it. To check the current build,{" "}
                <a href="#test">start a fresh run</a>.
              </>
            )}
          </p>
        ))}
      </div>
      <div className="mt-4 grid gap-3">
        {reports.map((entry) =>
          entry.kind === "source" ? (
            <SourceReportCard data={data} key={entry.key} name={entry.name} report={entry.report} slot={entry.slot} />
          ) : (
            <CoreReportCard
              data={data}
              filename={entry.filename}
              key={entry.key}
              name={entry.name}
              report={entry.report}
              slot={entry.slot}
            />
          )
        )}
      </div>
    </section>
  );
}

const VIEWS = {
  test: "Run tests",
  report: "Read a report",
  demo: "Try an example",
} as const;

function activeView(): keyof typeof VIEWS {
  const hash = location.hash.slice(1);
  if (hash === "report") {
    return "report";
  }
  if (hash === "demo" || hash === "exercise") {
    return "demo";
  }
  return "test";
}

function subscribeToView(change: () => void) {
  addEventListener("hashchange", change);
  return () => removeEventListener("hashchange", change);
}

export function ConformanceWorkbench({ data }: { data: Data }) {
  const [role, setRole] = useState<Role>("resource-server");
  const view = useSyncExternalStore(subscribeToView, activeView, () => "test" as const);
  return (
    <div className="min-w-0">
      <nav
        aria-label="Conformance tasks"
        className="border-border mb-7 flex flex-wrap gap-x-5 gap-y-2 border-b font-sans text-sm"
      >
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((option) => (
          <a
            aria-current={view === option ? "location" : undefined}
            className="text-foreground hover:text-primary aria-[current=location]:border-primary border-b-2 border-transparent py-2 no-underline aria-[current=location]:font-semibold"
            href={`#${option}`}
            key={option}
          >
            {VIEWS[option]}
          </a>
        ))}
      </nav>
      <section className="scroll-mt-20" hidden={view !== "test"} id="test">
        <label className="mb-2 block font-medium" htmlFor="conformance-role">
          What are you testing?
        </label>
        <select
          className="border-border bg-background text-foreground max-w-full rounded-md border px-3 py-2 font-sans"
          id="conformance-role"
          onChange={(event) => setRole(event.target.value as Role)}
          value={role}
        >
          {(Object.keys(ROLES) as Role[]).map((option) => (
            <option key={option} value={option}>
              {ROLES[option]}
            </option>
          ))}
        </select>
        <RolePlan data={data} role={role} />
      </section>
      <div hidden={view !== "demo"}>
        <Demo data={data} />
        <Exercise data={data} />
      </div>
      <div hidden={view !== "report"}>
        <ReportViewer data={data} />
        <p className="text-muted-foreground mt-6 text-sm">
          Results describe the recorded build and role. Additional evidence and a separate review determine register
          status. <Link href="/specification#5-conformance">Admission rules</Link>
        </p>
      </div>
    </div>
  );
}
