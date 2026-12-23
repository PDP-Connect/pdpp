// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { existsSync, linkSync, lstatSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { buildAssessmentPlan } from "../report/plan.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { GuidedItem } from "./guided-start-catalog.ts";
import { GUIDED_ITEMS, matchesGuidedCapability } from "./guided-start-catalog.ts";
import type { GuidedAnswers } from "./guided-start-input.ts";
import {
  askGuidedAnswers,
  GuidedStartError,
  ROLE_NAMES,
  readGuidedAnswers,
  supportsRole,
} from "./guided-start-input.ts";

export { GuidedStartError } from "./guided-start-input.ts";
export { readRunWorksheets } from "./worksheets.ts";

const USAGE = `pdpp-conformance init [--answers FILE]
Create pics.yaml and pixit.yaml in the current directory and preview the plan.
This does not connect to a target, run tests, or issue an assessment.

--answers reads JSON, for example:
{"roles":["authorization-server","resource-server"],"topology":"co-located","deployment":"test",
 "separateAuthorizationBroker":false,"hostedAppService":false,"capabilities":{"par":true,"freshness":null}}
Roles: authorization-server, resource-server, client.
Topology: separate or co-located. Deployment: test or production.
Capability answers: true (yes), false (no), null or omitted (unanswered, keeps records selected).`;

interface GuidedSelection {
  readonly answer: boolean | null;
  readonly deselected: readonly RequirementRecord[];
  readonly item: GuidedItem;
  readonly lines: readonly number[];
  readonly source: "explicit" | "topology" | "unanswered";
}

function answerSource(explicit: boolean | null | undefined, inferred: boolean | null): GuidedSelection["source"] {
  if (typeof explicit === "boolean") {
    return "explicit";
  }
  return inferred === null ? "unanswered" : "topology";
}

function selectionsFor(answers: GuidedAnswers, records: readonly RequirementRecord[]): readonly GuidedSelection[] {
  return GUIDED_ITEMS.filter(([, capability]) => supportsRole(capability.roles, answers.roles)).map(
    ([item, capability]) => {
      const explicit = answers.capabilities.get(item);
      const inferred = item === "separated-topology" && answers.topology ? answers.topology === "separate" : null;
      const answer = explicit ?? inferred;
      return {
        item,
        answer,
        source: answerSource(explicit, inferred),
        lines: capability.citations.map(({ line }) => line),
        deselected:
          answer === false
            ? records.filter(
                (record) =>
                  isCoreRole(record.role) &&
                  capability.roles.includes(record.role) &&
                  matchesGuidedCapability(capability, record)
              )
            : [],
      };
    }
  );
}

interface RecommendationDeparture {
  readonly coreLine: number;
  readonly explanation: string;
  readonly item: GuidedItem;
}
function departures(answers: GuidedAnswers, selected: readonly GuidedSelection[]): readonly RecommendationDeparture[] {
  const no = (item: GuidedItem) => selected.some((row) => row.item === item && row.answer === false);
  const pending: RecommendationDeparture[] = [];
  if (no("refresh-tokens")) {
    pending.push({
      item: "refresh-tokens",
      coreLine: 1484,
      explanation: "record the reason for departure from the continuous-grant recommendation",
    });
  }
  if (no("par") && answers.deployment === "production") {
    pending.push({
      item: "par",
      coreLine: 2751,
      explanation: "record the reason for departure from the production recommendation",
    });
  }
  return pending;
}

function renderPics(answers: GuidedAnswers, selected: readonly GuidedSelection[]): string {
  const pending = departures(answers, selected);
  return [
    "# Capability answers, not evidence of conformance. null means unanswered.",
    "schemaVersion: 1",
    `coreRevision: ${JSON.stringify(SPEC_SOURCE.revision)}`,
    `roles: ${JSON.stringify(answers.roles)}`,
    `deployment: ${JSON.stringify(answers.deployment)}`,
    `topology: ${JSON.stringify(answers.topology)}`,
    `separateAuthorizationBroker: ${JSON.stringify(answers.separateAuthorizationBroker)}`,
    `hostedAppService: ${JSON.stringify(answers.hostedAppService)}`,
    selected.length ? "items:" : "items: []",
    ...selected.flatMap(({ item, answer, source, lines }) => [
      `  - item: ${JSON.stringify(item)}`,
      `    answer: ${JSON.stringify(answer)}`,
      `    coreLines: ${JSON.stringify(lines)}`,
      `    source: ${JSON.stringify(source)}`,
    ]),
    pending.length ? "recommendationDepartures:" : "recommendationDepartures: []",
    ...pending.flatMap(({ item, coreLine }) => [
      `  - item: ${JSON.stringify(item)}`,
      `    coreLine: ${coreLine}`,
      "    statement: null # The operator must document the departure; init does not make a statement.",
    ]),
    "",
  ].join("\n");
}

const blank = (field: string, description: string) => `  ${field}: null # ${description}`;

function renderPixit(answers: GuidedAnswers): string {
  const as = answers.roles.includes("authorization-server");
  const rs = answers.roles.includes("resource-server");
  const app = answers.roles.includes("client");
  return [
    "# Fill in these deployment-specific testing inputs before making a target configuration.",
    "# No target was contacted. Never store secrets in this worksheet.",
    "schemaVersion: 1",
    "target:",
    blank("targetId", "Short name of the product under review."),
    blank("targetVersion", "Exact revision of the deployment under review."),
    blank("baseUrl", "Base address of the isolated test fixture or deployment."),
    ...(as
      ? [
          blank("authorizationMetadata", "Location of the authorization service metadata."),
          blank("ownerReview", "How the test adapter can observe an isolated owner review."),
          blank("authorizationFixture", "Owner, declaration and client fixture references for this role."),
        ]
      : []),
    ...(rs
      ? [
          blank("queryBase", "Path prefix for the resource endpoints, if different from the default."),
          blank("wellKnownPath", "Path to this resource's protected-resource metadata."),
          blank("streams", "Seeded streams, instances, and data fixture descriptions."),
          blank("resourceFixture", "Reference to the resource fixture configured by the operator."),
        ]
      : []),
    ...(app ? [blank("clientFixture", "App build and isolated app fixture references.")] : []),
    ...(answers.topology === "separate"
      ? [blank("authorizationResourceBoundary", "Which components provide and consume authorization status.")]
      : []),
    ...(answers.separateAuthorizationBroker ? [blank("authorizationBroker", "Component that hosts the consent pages.")] : []),
    ...(answers.hostedAppService
      ? [
          blank("dataHolder", "Party that holds copies of the records, if different from the app service."),
          blank("holdsRecordPayload", "Whether the hosted service itself keeps record payloads."),
        ]
      : []),
    "",
  ].join("\n");
}

function recommendationNotes(answers: GuidedAnswers, selected: readonly GuidedSelection[]): readonly string[] {
  const notes = departures(answers, selected).map(
    ({ item, coreLine, explanation }) =>
      `- ${item === "par" ? "PAR" : "Refresh tokens"}: ${explanation} (Core ${coreLine}); no statement has been made.`
  );
  const unanswered = selected.some(({ item, answer }) => item === "par" && answer === false);
  if (unanswered && answers.deployment === null) {
    notes.push("- PAR: if this is production, record the reason for departure (Core 2751).");
  }
  return notes;
}

function preview(answers: GuidedAnswers) {
  const plan = buildAssessmentPlan({ roles: answers.roles });
  const selections = selectionsFor(
    answers,
    plan.entries.map(({ record }) => record)
  );
  const deselectedIds = new Set(selections.flatMap(({ deselected }) => deselected.map(({ id }) => id)));
  const effectiveCases = plan.cases.filter(({ requirement }) => !deselectedIds.has(requirement.id));
  const unanswered = selections.filter(({ source }) => source === "unanswered").map(({ item }) => item);
  const assumptions = selections
    .filter(({ source }) => source === "topology")
    .map(({ item, answer }) => `${item}=${answer ? "yes" : "no"} (from topology)`);
  const relevant = new Set(selections.map(({ item }) => item));
  const ignored = [...answers.capabilities.keys()].filter((item) => !relevant.has(item));
  return {
    selections,
    summary: [
      "Wrote pics.yaml and pixit.yaml.",
      "Plans after target configuration (preview only; no tests ran):",
      ...answers.roles.map((role) => {
        const assertions = effectiveCases.filter(({ requirement }) => requirement.role === role);
        const cases = new Set(assertions.map(({ caseId, legacy }) => legacy?.caseId ?? caseId.split("@")[0]));
        const records = plan.entries.filter(({ record }) => record.role === role && !deselectedIds.has(record.id));
        return `- ${ROLE_NAMES[role]} (${role}): ${cases.size} cases, ${assertions.length} assertions, ${records.length} Core records kept.`;
      }),
      `Deployment label: ${answers.deployment ?? "unanswered"}; no permission to run has been granted.`,
      `Answers inferred: ${assumptions.join(", ") || "none"}.`,
      `Unanswered (kept): ${unanswered.join(", ") || "none"}.`,
      ...(ignored.length ? [`Answers ignored for unselected roles: ${ignored.join(", ")}.`] : []),
      "Records each No deselects in this preview:",
      ...selections
        .filter(({ answer }) => answer === false)
        .map(
          ({ item, deselected }) =>
            `- ${item}: ${deselected.map(({ id }) => id).join(", ") || "none; no matching eligible catalog trigger for these roles"}.`
        ),
      ...recommendationNotes(answers, selections),
      "Deselecting a record here does not establish Not applicable or alter any suite verdict.",
      "Run with --target from this directory to use these worksheets, or choose them with --pics and --pixit.",
      "",
    ].join("\n"),
  };
}

function writeWorksheets(pics: string, pixit: string): void {
  const output = process.cwd();
  const documents = [
    ["pics.yaml", pics],
    ["pixit.yaml", pixit],
  ] as const;
  if (documents.some(([file]) => existsSync(join(output, file)))) {
    throw new GuidedStartError("pics.yaml or pixit.yaml already exists. Use a new directory; no file was replaced.");
  }
  const directory = mkdtempSync(join(output, ".pdpp-init-"));
  const written: string[] = [];
  try {
    for (const [file, contents] of documents) {
      writeFileSync(join(directory, file), contents, { flag: "wx", mode: 0o600 });
    }
    for (const [file] of documents) {
      // Publish whole files, never replace an existing destination (including a broken symlink).
      linkSync(join(directory, file), join(output, file));
      written.push(file);
    }
  } catch (cause) {
    for (const file of written) {
      const installed = lstatSync(join(output, file), { throwIfNoEntry: false });
      const staged = lstatSync(join(directory, file));
      if (installed?.dev === staged.dev && installed.ino === staged.ino) {
        unlinkSync(join(output, file));
      }
    }
    throw new GuidedStartError("Could not create both worksheets without overwriting files.", { cause });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function runGuidedStart(args: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: { answers: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const answers = values.answers === undefined ? await askGuidedAnswers() : readGuidedAnswers(values.answers);
  const { selections, summary } = preview(answers);
  writeWorksheets(renderPics(answers, selections), renderPixit(answers));
  process.stdout.write(summary);
  return 0;
}
