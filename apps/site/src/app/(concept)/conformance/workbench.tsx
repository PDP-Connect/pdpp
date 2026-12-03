// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

"use client";

import Link from "next/link";
import type { ChangeEvent } from "react";
import { useId, useRef, useState } from "react";
import { Text } from "@/components/typography/text.tsx";
import type { ConformancePageData as Data } from "./data.ts";
import { parseReport } from "./report.ts";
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
    guide: "OPERATORS.md#authorization-server",
    lead: "Connect the suite to your server’s normal owner approval and token endpoints.",
    link: "Set up an authorization server target.",
  },
  "resource-server": {
    path: "rs-target.json",
    firstCase: "RS-2/field-projection-not-exceeded",
    report: "rs",
    guide: "OPERATORS.md#resource-server",
    lead: "Seed a disposable deployment and issue a grant with a known field restriction.",
    link: "Set up a resource server target.",
  },
  client: {
    path: `${PATH}/examples/my-client-adapter.mjs`,
    firstCase: "CL-1/authorization-request-names-only-the-accepted-source",
    report: "client",
    guide: "CLIENT.md",
    lead: "Connect your app’s normal actions to the suite’s controlled server.",
    link: "Set up a client adapter.",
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
  fail: "Failed",
  skip: "Needs setup or evidence",
  unsupported: "Reported unsupported",
  advisory: "Advisory",
  "not-tested": "Unverified",
};
const ACTION = "rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:border-primary";
const LOCAL_PATH = /^[a-zA-Z0-9_./-]+$/u;
const PANEL = "min-w-0 rounded-xl border border-border bg-background p-5 sm:p-7";

function Code({ children }: { children: string }) {
  const [status, setStatus] = useState("");
  return (
    <div className="border-border bg-muted/25 min-w-0 overflow-hidden rounded-lg border">
      <div className="border-border flex items-center justify-between border-b px-3 py-2">
        <span className="text-muted-foreground font-mono text-xs">Terminal</span>
        <button
          className={ACTION}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(children);
              setStatus("Copied");
            } catch {
              setStatus("Select and copy the command below");
            }
          }}
          type="button"
        >
          {status || "Copy"}
        </button>
      </div>
      <pre className="m-0! overflow-x-auto p-3 text-sm">
        <code>{children}</code>
      </pre>
    </div>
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
        <a href="#exercise">Reproduce both runs locally</a>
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

function RolePlan({ data, role }: { data: Data; role: Role }) {
  const base = `${REPOSITORY}/blob/${data.revision}/${PATH}`;
  if (role === "source") {
    return (
      <div className="space-y-3">
        <p>
          Use the separate Source suite to check a published declaration, its endpoint inventory and full records from a
          synthetic account.
        </p>
        <a href={`${base}/SOURCE.md`}>Prepare the Source target and owner credential</a>
        <p className="text-sm">
          Run from the root of the <a href="#install-runner">pinned PDPP checkout</a>. Use the deployment’s{" "}
          <code>source-target.json</code> as input.
        </p>
        <Code>
          {
            "node --import tsx packages/conformance-suite/src/source-cli.ts --target source-target.json --allow-target-reads --json source-report.json"
          }
        </Code>
        <p className="text-sm">
          Open <code>source-report.json</code> in the <a href="#report">report viewer</a>.
        </p>
      </div>
    );
  }
  const plan = data.plans[role];
  const { path, firstCase, report, guide, lead, link } = CORE_SETUP[role];
  const command = `${CLI} --target ./${path}`;
  return (
    <div className="space-y-4">
      <p>
        {plan.items.length} numbered items · {Object.keys(plan.cases).length} executable cases · {plan.mandatory} MUST
        clauses · {plan.procedures} evidence procedures
      </p>
      <p>
        {lead} <a href={`${base}/${guide}`}>{link}</a>
      </p>
      <p className="text-sm">
        <a href="#install-runner">Install the pinned runner</a>, then create <code>{path}</code> using the setup guide.
        The target check runs no conformance cases.
      </p>
      {role === "authorization-server" ? (
        <p className="text-sm">
          <a href={`${base}/OPERATORS.md#reproduce-the-reference-as-case`}>
            Run the first case on the pinned reference server.
          </a>
        </p>
      ) : null}
      <Code>{`${CLI} --plan ${role}\n${command} --check-target ${role}`}</Code>
      {firstCase ? <Code>{`${command} --case ${firstCase} --json ${report}-case.json`}</Code> : null}
      <Code>{`${command} --json ${report}-report.json`}</Code>
      <details>
        <summary>Read the numbered items for this role</summary>
        <ul className="mt-2 space-y-3 text-sm">
          {plan.items.map((item) => (
            <li key={item.id}>
              <a className="font-mono" href={`${REPOSITORY}/blob/${data.spec.revision}/spec-core.md${item.specAnchor}`}>
                {item.id}
              </a>{" "}
              {item.statement}
              {item.appliesWhen ? <p>Applies when {item.appliesWhen}.</p> : null}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Exercise({ data }: { data: Data }) {
  const target = EXERCISE_CONFIG;
  const server = `${PATH}/examples/projection-server.mjs`;
  const run = `${CLI} --target ${target}`;
  return (
    <section className={`${PANEL} scroll-mt-20`} id="exercise">
      <Text as="h2" size="title">
        Try a resource server on your machine
      </Text>
      <p className="mt-2">
        Use Node 24.15 or later and pnpm. The exercise binds to localhost and uses one synthetic note. Keep the server
        running while you test it.
      </p>
      <ol className="mt-5 space-y-5 pl-5">
        <li className="scroll-mt-20 list-decimal" id="checkout">
          <p className="mb-2">
            Check out the same revision as this page, install dependencies and start the server in one terminal.
          </p>
          <Code>{`git clone ${REPOSITORY}.git pdpp-conformance && cd pdpp-conformance\ngit checkout --detach ${data.revision}\npnpm install --frozen-lockfile\nnode ${server}`}</Code>
        </li>
        <li className="list-decimal">
          <p className="mb-2">
            From the checkout root in a second terminal, run the case. Expect a failed verdict. Open
            <code>before.private.json</code>, find the case ID, and read its detail to see which field was disclosed.
          </p>
          <Code>{`${run} --case ${data.demo.caseId} --json before.json --private-diagnostics before.private.json`}</Code>
        </li>
        <li className="list-decimal">
          <p className="mb-2">
            Edit the server’s projection so it returns only fields in the issued grant. Restart it in the first
            terminal, then rerun the case. Exit 2 means the run still has incomplete evidence. Check the case verdict in
            the report.
          </p>
          <Code>{`${run} --case ${data.demo.caseId} --json after.json\n${run} --json role-report.json`}</Code>
          <p className="mt-2">
            The role run still fails resource metadata because this exercise server only implements the record read.
            Other cases need more setup. Stop the server with Ctrl+C and open both single-case reports below. Keep{" "}
            <code>before.private.json</code> on your machine.
          </p>
        </li>
      </ol>
    </section>
  );
}

function CaseSpecLink({ caseId, data }: { caseId: string; data: Data }) {
  const [requirement] = caseId.split("/");
  const planItem = Object.values(data.plans)
    .flatMap((plan) => plan.items)
    .find(({ id }) => id === requirement);
  const anchor = planItem?.specAnchor ?? "#conformance";
  return <a href={`${REPOSITORY}/blob/${data.spec.revision}/spec-core.md${anchor}`}>Read the Core requirement</a>;
}

function localArgument(path: string): string | undefined {
  if (!LOCAL_PATH.test(path)) {
    return undefined;
  }
  return path.startsWith("/") ? path : `./${path}`;
}

const OPEN_EVIDENCE_LABELS = {
  fail: "Observed contradiction",
  partial: "Partial evidence",
  skip: "Needs a fixture or capture",
  "not-tested": "Unobserved",
  untestable: "Executable proof unavailable",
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
            {notApplicable} inapplicable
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
                  <a href={`${REPOSITORY}/blob/${data.spec.revision}/spec-core.md?plain=1#L${clause.line}`}>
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
}: {
  target: string;
  original: string;
  setTarget: (path: string) => void;
  setOriginal: (path: string) => void;
  targetLabel?: string;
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
      <label className="min-w-0 text-sm" htmlFor={`${uid}-original`}>
        Local path to this report
        <input
          className="border-border mt-1 block w-full rounded border px-2 py-1 font-mono"
          id={`${uid}-original`}
          onChange={(event) => setOriginal(event.currentTarget.value)}
          value={original}
        />
      </label>
    </div>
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
  const seen = [...report.cases].sort(
    (left, right) => Number(right.outcome === "fail") - Number(left.outcome === "fail")
  );
  const { passed, failed, advisory, inconclusive } = report.caseCounts;
  return (
    <article className={PANEL}>
      <Text as="h3" className="break-words" size="heading">
        {name} · {report.selected ? "Single case" : "Role run"}
      </Text>
      <p className="mt-2 text-sm">
        {report.roles.join(", ")} · {data.spec.version}
      </p>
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
      <p className="mt-3 text-sm">
        Case results · {passed} passed · {failed} failed · {inconclusive} inconclusive · {report.missing} absent
        {advisory ? ` · ${advisory} advisory` : ""}
      </p>
      <OpenEvidence data={data} report={report} />
      <details className="border-border mt-4 rounded border p-3">
        <summary>Reproduce this report</summary>
        <p className="my-2 text-sm">
          Use the <a href="#install-runner">pinned checkout</a> and the same disposable target configuration.
          {report.reviewIdentity
            ? " The runner checks the reported deployment and fixture pins before running cases."
            : " This report has no deployment or fixture pins. Confirm those separately before comparing results."}
          {report.roles.length === 1 && report.roles.includes("client")
            ? " For a client-only run, verify the peer endpoint separately."
            : null}
        </p>
        <ReplayPaths original={original} setOriginal={setOriginal} setTarget={setConfig} target={config} />
        {report.roles.length === 1 && report.roles.includes("resource-server") ? (
          <button className={`${ACTION} mb-3`} onClick={() => setConfig(EXERCISE_CONFIG)} type="button">
            Use the local exercise target
          </button>
        ) : null}
        {(config && !targetPath) || (original && !reportPath) ? (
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
    </article>
  );
}

function SourceCheck({ check }: { check: Pick<SourceReport["declaration"], "status" | "httpStatus" | "reason"> }) {
  return (
    <span>
      {check.status === "not-tested" ? "Evidence incomplete" : LABELS[check.status]}
      {check.httpStatus ? ` · HTTP ${check.httpStatus}` : ""}
      {check.reason ? ` · ${check.reason}` : ""}
    </span>
  );
}

function SourceReportCard({
  data,
  filename,
  name,
  report,
  slot,
}: {
  data: Data;
  filename: string;
  name: string;
  report: SourceReport;
  slot: number;
}) {
  const [target, setTarget] = useState("source-target.json");
  const [original, setOriginal] = useState(filename);
  const targetPath = localArgument(target);
  const reportPath = localArgument(original);
  return (
    <article className={PANEL}>
      <Text as="h3" className="break-words" size="heading">
        {name} · Source observations
      </Text>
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
          The runner compares the original report’s pins with the manifest before it contacts the source.
        </p>
        <ReplayPaths
          original={original}
          setOriginal={setOriginal}
          setTarget={setTarget}
          target={target}
          targetLabel="Local Source manifest path"
        />
        {targetPath && reportPath ? (
          <Code>{`node --import tsx packages/conformance-suite/src/source-cli.ts --target ${targetPath} --allow-target-reads --match-report ${reportPath} --json source-report-${slot}-rerun.json`}</Code>
        ) : (
          <p className="text-sm" role="status">
            Use paths with letters, digits, dots, slashes, hyphens or underscores.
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
  const [errors, setErrors] = useState<string[]>([]);
  const latestSelection = useRef(0);
  async function openReports(event: ChangeEvent<HTMLInputElement>) {
    latestSelection.current += 1;
    const selection = latestSelection.current;
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = "";
    setErrors([]);
    setReports([]);
    if (files.length > 3) {
      setErrors(["Choose up to three reports at a time."]);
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
            error: `${name} · ${error instanceof SyntaxError ? "Choose a valid JSON report." : (error as Error).message}`,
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
          <p className="text-sm" key={error}>
            {error}
          </p>
        ))}
      </div>
      <div className="mt-4 grid gap-3">
        {reports.map((entry) =>
          entry.kind === "source" ? (
            <SourceReportCard
              data={data}
              filename={entry.filename}
              key={entry.key}
              name={entry.name}
              report={entry.report}
              slot={entry.slot}
            />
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

export function ConformanceWorkbench({ data }: { data: Data }) {
  const [role, setRole] = useState<Role>("resource-server");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-14">
      <section className="scroll-mt-20" id="test">
        <Text as="h2" size="title">
          Test my implementation
        </Text>
        <p className="text-muted-foreground mt-2">
          Choose the part you built. Each result covers that role and the Core revision shown here.
        </p>
        <fieldset className="my-4 flex flex-wrap gap-2">
          <legend className="sr-only">What did you build?</legend>
          {(Object.keys(ROLES) as Role[]).map((option) => (
            <label
              className={`${ACTION} has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground cursor-pointer has-focus-visible:outline-2`}
              key={option}
            >
              <input
                checked={role === option}
                className="sr-only"
                name="role"
                onChange={() => setRole(option)}
                type="radio"
              />
              {ROLES[option]}
            </label>
          ))}
        </fieldset>
        <div className={PANEL}>
          <RolePlan data={data} role={role} />
          <p className="mt-4 text-sm">
            Collection is a separate profile.{" "}
            <a href="/specification/spec-collection-profile">Read the Collection Profile.</a>
          </p>
        </div>
        <details className="mt-4" id="install-runner">
          <summary>Install the pinned runner</summary>
          <p className="my-2 text-sm">Use Node 24.15 or later and pnpm. Run the role commands from this checkout.</p>
          <Code>{`git clone ${REPOSITORY}.git pdpp-conformance\ncd pdpp-conformance\ngit checkout --detach ${data.revision}\npnpm install --frozen-lockfile`}</Code>
        </details>
      </section>
      <Demo data={data} />
      <Exercise data={data} />
      <ReportViewer data={data} />
      <section className="border-border border-t pt-5">
        <Text as="h2" size="heading">
          What you can claim
        </Text>
        <p className="mt-2 max-w-[68ch]">
          A result describes the observations for the identified build, role and suite revision. Manual procedures and
          gaps remain open until the required evidence exists. Register status follows the separate admissions process.
        </p>
        <p className="mt-2">
          <Link href="/specification#5-conformance">Read the admissions rules</Link>
        </p>
      </section>
    </div>
  );
}
