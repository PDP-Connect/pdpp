// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import {
  projectApprovedFields,
  startProjectionTarget,
} from "../../../packages/conformance-suite/examples/projection-server.mjs";
import config from "../../../packages/conformance-suite/examples/projection-target.json" with { type: "json" };
import { rolePlan } from "../../../packages/conformance-suite/src/plan.ts";
import { readSpecText } from "../../../packages/conformance-suite/src/report/requirements.ts";
import { CORE_ROLES, SPEC_SOURCE } from "../../../packages/conformance-suite/src/requirements/catalog.ts";
import { clauseSection } from "../../../packages/conformance-suite/src/requirements/matrix.ts";
import { makeSpecLocator } from "../../../packages/conformance-suite/src/requirements/spec-scan.ts";
import { ALL_CASES, runSuite } from "../../../packages/conformance-suite/src/suite.ts";
import { SUITE_SHA256 } from "../../../packages/conformance-suite/src/suite-identity.ts";

import { httpTargetFromConfig } from "../../../packages/conformance-suite/src/targets/http-target.ts";

const publishedRunner = process.env.PDPP_CONFORMANCE_RUNNER_REVISION;
if (publishedRunner && process.env.PDPP_CONFORMANCE_RUNNER_SHA256 !== SUITE_SHA256) {
  throw new Error("The published runner pin must match the suite built into this preview.");
}
const revision =
  publishedRunner ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/u.test(revision)) {
  throw new Error("Conformance needs the full checkout commit.");
}
const archiveSha = process.env.PDPP_CONFORMANCE_PREVIEW_ARCHIVE_SHA256;
const archivePath = "/conformance/runner";
if (archiveSha) {
  const files = new URL(`../public${archivePath}/`, import.meta.url);
  const archive = await readFile(new URL("runner.tar.gz", files));
  if (!publishedRunner || createHash("sha256").update(archive).digest("hex") !== archiveSha) {
    throw new Error("The bundled preview archive must match its pinned checksum.");
  }
  const guideFiles = [
    "CLIENT.md",
    "OPERATORS.md",
    "REVIEW.md",
    "SOURCE.md",
    "src/harness/adapter.ts",
    "targets/http-target.example.json",
    "examples/projection-target.json",
  ];
  await Promise.all(
    guideFiles.map(async (file) => {
      const destination = new URL(file.endsWith(".ts") ? `${file}.txt` : file, files);
      await mkdir(new URL(".", destination), { recursive: true });
      await copyFile(new URL(`../../../packages/conformance-suite/${file}`, import.meta.url), destination);
    })
  );
}
const guides = {
  "authorization-server": "OPERATORS.md",
  "resource-server": "OPERATORS.md",
  client: "CLIENT.md",
  source: "SOURCE.md",
};
const setups = Object.fromEntries(
  await Promise.all(
    Object.entries(guides).map(async ([role, file]) => {
      const guide = await readFile(new URL(`../../../packages/conformance-suite/${file}`, import.meta.url), "utf8");
      const marker = `<!-- conformance-setup:${role} -->`;
      const sections = guide.split(marker);
      const body = sections[1]?.split(`<!-- /conformance-setup:${role} -->`);
      if (sections.length !== 2 || body?.length !== 2 || !body[0].trim()) {
        throw new Error(`Missing or ambiguous ${role} target setup in ${file}.`);
      }
      return [role, { file, markdown: body[0].trim() }];
    })
  )
);

const caseId = "RS-2/field-projection-not-exceeded";
const cases = ALL_CASES.filter((entry) => entry.caseId === caseId);
if (cases.length !== 1) {
  throw new Error(`Missing demonstration case ${caseId}`);
}

async function capture(projectFields, expected) {
  const server = await startProjectionTarget({ projectFields });
  // The suite's report keeps only the shape of a response body. The exercise server is synthetic, so the page shows the
  // body the server itself sent to the suite's request, taken from the server's side of that exchange.
  const served = [];
  server.prependListener("request", (_request, response) => {
    const end = response.end.bind(response);
    response.end = (chunk, ...rest) => {
      if (typeof chunk === "string") {
        served.push({ status: response.statusCode, body: chunk });
      }
      return end(chunk, ...rest);
    };
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The exercise target did not open a TCP port.");
    }
    const target = { ...config, baseUrl: `http://127.0.0.1:${address.port}` };
    const report = await runSuite(httpTargetFromConfig(target), cases, { selectedCaseId: caseId });
    const result = report.requirements.find((row) => row.requirement.id === "RS-2")?.cases[0];
    const exchange = result?.evidence?.[0];
    if (result?.outcome !== expected || !exchange || exchange.response.status !== 200) {
      throw new Error(`The ${expected} demonstration produced ${result?.outcome ?? "no result"}.`);
    }
    const sent = served.filter((entry) => entry.status === 200);
    if (sent.length !== 1) {
      throw new Error(`The exercise target served ${sent.length} successful responses; expected one.`);
    }
    const record = JSON.parse(sent[0].body).data[0]?.data;
    if (!record) {
      throw new Error("The exercise did not return a record.");
    }
    return { outcome: result.outcome, status: exchange.response.status, record, detail: result.detail };
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

const example = new URL("../../../packages/conformance-suite/examples/", import.meta.url);
const fixtureDigest = createHash("sha256")
  .update(await readFile(new URL("projection-server.mjs", example)))
  .update(await readFile(new URL("projection-target.json", example)))
  .digest("hex");
const locateClause = makeSpecLocator(readSpecText());
const plans = Object.fromEntries(
  CORE_ROLES.map((role) => {
    const plan = rolePlan(role);
    const mandatory = plan.clauses.filter((clause) => clause.level === "must");
    return [
      role,
      {
        cases: Object.fromEntries(plan.cases.map(({ id, assertion }) => [id, assertion])),
        clauses: Object.fromEntries(
          mandatory.map(({ id, text, procedure, applicability, specAnchor }) => {
            const line = locateClause(text, clauseSection(id), specAnchor);
            if (line === undefined) {
              throw new Error(`Cannot locate Core clause ${id} in the locked specification.`);
            }
            return [id, { statement: text, line, procedure, applicability }];
          })
        ),
        evidence: Object.fromEntries(
          plan.evidenceProcedures.map(
            ({ id, method, setup, controls, observe, applicabilityEvidence, review, profileScope }) => [
              id,
              { method, setup, controls, observe, applicabilityEvidence, review, profileScope },
            ]
          )
        ),
        items: plan.items
          .filter((item) => !item.retired)
          .map(({ id, statement, specAnchor, appliesWhen }) => ({ id, statement, specAnchor, appliesWhen })),
        mandatory: mandatory.length,
        procedures: plan.evidenceProcedures.length,
      },
    ];
  })
);
const demo = {
  caseId,
  fixtureDigest,
  approvedFields: config.grants.preprovisioned[0]?.rawGrant.streams[0]?.fields,
  before: await capture((record) => record, "fail"),
  after: await capture(projectApprovedFields, "pass"),
};
const output = new URL("../src/generated/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(
  new URL("conformance.json", output),
  JSON.stringify({
    revision,
    runnerArchive: archiveSha ? { path: archivePath, sha256: archiveSha } : undefined,
    spec: SPEC_SOURCE,
    suiteSha: SUITE_SHA256,
    demo,
    plans,
    setups,
  })
);
