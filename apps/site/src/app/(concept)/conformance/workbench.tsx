// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

"use client";

import type { ChangeEvent } from "react";
import { useRef, useState } from "react";
import { Text } from "@/components/typography/text.tsx";
import type { ConformancePageData as Data } from "./data.ts";
import { parseReport } from "./report.ts";

type Report = ReturnType<typeof parseReport>;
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
    path: "my-client-adapter.mjs",
    firstCase: undefined,
    report: "client",
    guide: "README.md#run-an-external-accessor-against-loopback-peers",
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
        <a href={`${base}/SOURCE.md`}>Prepare the source manifest and owner credential</a>
        <Code>
          {
            "pnpm --silent --filter @pdpp/conformance-suite conformance:source --target source-target.json --allow-target-reads > source-report.json"
          }
        </Code>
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

function ReportViewer({ data }: { data: Data }) {
  const [reports, setReports] = useState<{ report: Report; key: string }[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [config, setConfig] = useState("my-target.json");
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
        const key = `Report ${index + 1} · ${file.name}`;
        try {
          if (file.size > 8 * 1024 * 1024) {
            throw new Error("Choose a report smaller than 8 MiB.");
          }
          return {
            key,
            report: parseReport(JSON.parse(await file.text()), data.suiteSha, data.spec.sha256, data.plans),
          };
        } catch (error) {
          return {
            error: `${key} · ${error instanceof SyntaxError ? "Choose a valid JSON report." : (error as Error).message}`,
          };
        }
      })
    );
    if (selection !== latestSelection.current) {
      return;
    }
    setReports(
      results.flatMap((result) =>
        "report" in result && result.report ? [{ key: result.key, report: result.report }] : []
      )
    );
    setErrors(results.flatMap((result) => ("error" in result && result.error ? [result.error] : [])));
  }
  const validPath = LOCAL_PATH.test(config) && !config.startsWith("-") ? config : "my-target.json";
  const path = validPath.startsWith("/") ? validPath : `./${validPath}`;
  return (
    <section className="scroll-mt-20" id="report">
      <Text as="h2" size="title">
        Inspect a run
      </Text>
      <p className="text-muted-foreground mt-2 max-w-[68ch]">
        Open up to three shareable reports from this suite revision. The files are read in this browser. Each report
        keeps its own scope and verdicts.
      </p>
      <label className="mt-4 block font-medium" htmlFor="conformance-report">
        Shareable report JSON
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
      {reports.length > 0 && (
        <div className="mt-4 space-y-3">
          <label className="block font-medium" htmlFor="target-file">
            Local target configuration or adapter for rerun commands
          </label>
          <input
            className="border-border max-w-full rounded border px-3 py-2 font-mono text-sm"
            id="target-file"
            onChange={(event) => setConfig(event.currentTarget.value)}
            value={config}
          />
          <button className={ACTION} onClick={() => setConfig(EXERCISE_CONFIG)} type="button">
            Use exercise config
          </button>
        </div>
      )}
      <div className="mt-4 grid gap-3">
        {reports.map(({ key, report }) => {
          const seen = [...report.cases].sort(
            (left, right) => Number(right.outcome === "fail") - Number(left.outcome === "fail")
          );
          const counts = Object.entries(LABELS).map(
            ([outcome, label]) => `${seen.filter((item) => item.outcome === outcome).length} ${label.toLowerCase()}`
          );
          return (
            <article className={PANEL} key={key}>
              <Text as="h3" className="break-words" size="heading">
                {key} · {report.selected ? "Single case" : "Role run"}
              </Text>
              <p className="mt-2 text-sm">
                {report.roles.join(", ")} · {data.spec.version}
              </p>
              <dl className="text-muted-foreground mt-1 min-w-0 space-y-1 text-xs">
                <div>
                  <dt>Reported target</dt>
                  <dd className="font-mono break-all">{report.target}</dd>
                </div>
                <div>
                  <dt>Reported target version</dt>
                  <dd className="font-mono break-all">{report.targetVersion}</dd>
                </div>
                {report.reviewIdentity && (
                  <>
                    <div>
                      <dt>Reported deployment SHA-256</dt>
                      <dd className="font-mono break-all">{report.reviewIdentity.deploymentSha256}</dd>
                    </div>
                    <div>
                      <dt>Reported adapter fixture SHA-256</dt>
                      <dd className="font-mono break-all">{report.reviewIdentity.adapterFixtureSha256}</dd>
                    </div>
                  </>
                )}
              </dl>
              <p className="mt-3 text-sm">
                {counts.join(" · ")} · {report.missing} registered cases absent
              </p>
              <p className="mt-1 text-sm">
                {report.pending.length} MUST clauses with incomplete executable evidence. See the requirement and review
                evidence in the original report.
              </p>
              <ul className="mt-4 max-h-[28rem] space-y-2 overflow-y-auto">
                {seen.map((item) => (
                  <li key={item.id}>
                    <details className="border-border rounded border p-2">
                      <summary className="cursor-pointer text-sm break-words">
                        {LABELS[item.outcome]} · {item.id}
                        {item.statuses.length ? ` (HTTP ${item.statuses.join(", ")})` : ""}
                      </summary>
                      <p className="my-2 text-sm">
                        {item.assertion} <CaseSpecLink caseId={item.id} data={data} /> Save private diagnostics locally
                        to see what the target returned.
                      </p>
                      <Code>{`${CLI} --target ${path} --case ${item.id} --json rerun.json --private-diagnostics rerun.private.json`}</Code>
                    </details>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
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
          <a href="/specification/governance#5-conformance">Read the admissions rules</a>
        </p>
      </section>
    </div>
  );
}
