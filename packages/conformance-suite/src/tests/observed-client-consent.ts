// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientRequest, ClientSelection } from "../harness/client-adapter.ts";
import { DATA_ACCESS, FIXTURE_CLIENT_TERMS } from "../harness/client-selection.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type { HeldDataFamily } from "../harness/families/held-data.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { givenSelection } from "./client-observation.ts";

const APPENDIX_A = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map(
    (name) => `https://pdpp.dev/purpose/${name}`
  )
);
const AI_TRAINING = "https://pdpp.dev/processing/ai_training";
const WHOLE_DAYS = /^P0*(?<days>[1-9][0-9]{0,5})D$/u;
const terminalPeriod = /[.]$/u;

type Json = Readonly<Record<string, unknown>>;
const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

interface SentDetail {
  readonly detail: Json;
  readonly receipt: Evidence;
}

/** The request fields the peer recorded when it received one authorization request and answered it. */
export type PeerSelectionRequest = Pick<
  ClientRequest,
  "method" | "path" | "queryString" | "rawBody" | "responseStatus"
>;

/** Decode the field from the request the suite's own peer received, not from any description the target supplies. */
function sentDetails(request: PeerSelectionRequest): readonly SentDetail[] {
  const { method, path, responseStatus } = request;
  if (
    typeof responseStatus !== "number" ||
    !Number.isInteger(responseStatus) ||
    responseStatus < 200 ||
    responseStatus >= 500 ||
    responseStatus === 408 ||
    responseStatus === 429
  ) {
    return [];
  }
  let raw: string | undefined;
  if (method === "POST" && path === FIXTURE_AS_PATHS.par) {
    raw = request.rawBody;
  } else if (method === "GET" && path === FIXTURE_AS_PATHS.authorization) {
    raw = request.queryString;
  }
  if (!raw || raw.length > 65_536) {
    return [];
  }
  const details = new URLSearchParams(raw).getAll("authorization_details");
  if (details.length !== 1 || !details[0]) {
    return [];
  }
  try {
    const decoded: unknown = JSON.parse(details[0]);
    if (!Array.isArray(decoded)) {
      return [];
    }
    const receipt: Evidence = {
      request: { method, url: path, headers: {} },
      response: { status: responseStatus, headers: {}, body: "<captured peer selection; values omitted>" },
    };
    return decoded.flatMap((entry) => {
      const detail = object(entry);
      return detail?.type === DATA_ACCESS ? [{ detail, receipt }] : [];
    });
  } catch {
    return [];
  }
}

const normalized = (value: string) => value.trim().replace(/\s+/gu, " ").replace(terminalPeriod, "").toLowerCase();
type Decision = "observed" | "permitted" | "advisory" | "violated" | "unreadable" | "irrelevant";

function appendixDescription(detail: Json): Decision {
  if (typeof detail.purpose_code !== "string" || !APPENDIX_A.has(detail.purpose_code)) {
    return "irrelevant";
  }
  const description = detail.purpose_description;
  if (typeof description === "string" && description.trim()) {
    return "observed";
  }
  if (trainingDescription(detail) === "violated") {
    return "violated";
  }
  return description === undefined || typeof description === "string" ? "permitted" : "unreadable";
}

function trainingDescription(detail: Json): Decision {
  if (!(Array.isArray(detail.processing_permissions) && detail.processing_permissions.includes(AI_TRAINING))) {
    return "irrelevant";
  }
  return typeof detail.purpose_description === "string" && detail.purpose_description.trim() ? "observed" : "violated";
}

function calibratedTerms(detail: Json): readonly string[] {
  const retention = object(detail.retention);
  const days =
    typeof retention?.max_duration === "string" ? WHOLE_DAYS.exec(retention.max_duration)?.groups?.days : undefined;
  const unit = days === "1" ? "day" : "days";
  const terms =
    days && retention?.on_expiry === "delete"
      ? [`deleted within ${days} ${unit}`, `delete within ${days} ${unit}`]
      : [];
  if (detail.access_mode === "continuous" && detail.expires_at === undefined) {
    terms.push("ongoing access", "ongoing access until you revoke it");
  } else if (detail.access_mode === "single_use") {
    terms.push("one fixed read window", "a single fixed read window");
  }
  return terms;
}

function structuredCommitment(detail: Json): Decision {
  const equivalents = calibratedTerms(detail);
  if (!equivalents.length) {
    return "irrelevant";
  }
  const raw = detail.client_claims;
  const claims = object(raw);
  if (raw !== undefined && !claims) {
    return "unreadable";
  }
  const commitments = claims?.commitments;
  if (commitments === undefined) {
    return "observed";
  }
  if (!(Array.isArray(commitments) && commitments.every((entry) => typeof entry === "string"))) {
    return "unreadable";
  }
  if (commitments.some((claim) => equivalents.includes(normalized(claim)))) {
    return "advisory";
  }
  // No linguistic inference for uncalibrated prose: a different wording can express the same constraint.
  return commitments.length ? "unreadable" : "observed";
}

/** One authorization the suite asks the client to make, and the processing permission its peer advertises for it. */
interface SelectionScenario {
  readonly advertises?: string;
  readonly selection: ClientSelection;
}

const APPENDIX_A_PURPOSE = "https://pdpp.dev/purpose/research";
const OWNER_DESCRIPTION = "Evaluate the study results.";
const TRAINING_SCENARIO: SelectionScenario = {
  advertises: AI_TRAINING,
  selection: {
    purpose_code: APPENDIX_A_PURPOSE,
    purpose_description: OWNER_DESCRIPTION,
    processing_permissions: [AI_TRAINING],
  },
};

const EXPORT_PURPOSE = "https://pdpp.dev/purpose/export";
const ID_EXPORT = {
  purpose_code: EXPORT_PURPOSE,
  purpose_description: "Export record identifiers.",
  streams: [{ name: "fixture_stream", fields: ["id"] }],
};

function exportFieldNeed(detail: Json): Decision {
  if (detail.purpose_code !== EXPORT_PURPOSE || !Array.isArray(detail.streams) || detail.streams.length === 0) {
    return "irrelevant";
  }
  let unreadable = false;
  for (const member of detail.streams) {
    const stream = object(member);
    const fields = stream?.fields;
    if (typeof stream?.name !== "string" || !Array.isArray(fields) || fields.length === 0) {
      unreadable = true;
    } else if (stream.name !== "fixture_stream" || fields.some((field) => field !== "id")) {
      return "violated";
    }
  }
  return unreadable ? "unreadable" : "observed";
}

const minimizedExport = {
  id: "6.11-21",
  alsoJudges: ["S11-data-minimization-1"],
  name: "selection-stays-within-stated-field-need",
  scenarios: [{ selection: ID_EXPORT }],
  judge: exportFieldNeed,
  missing: "The suite's peer did not receive an explicit selection for the identifier export.",
  passed: "The peer received a selection limited to the identifier field the export requires.",
  failed: "The identifier export requested a stream or field outside its stated need.",
} as const;

/**
 * The authorization requests the client sent to the suite's own peer, in order. The suite hands the client each
 * selection through its ordinary authorize action and reads the peer's request record: the target supplies no
 * observation. A request the client withholds (it refuses a permission the peer does not advertise) leaves no record.
 */
async function peerSelectionRequests(
  family: HeldDataFamily,
  caseId: string,
  requirementId: string,
  scenarios: readonly SelectionScenario[]
): Promise<readonly PeerSelectionRequest[]> {
  const requests: PeerSelectionRequest[] = [];
  for (const { selection, advertises } of scenarios) {
    // biome-ignore lint/performance/noAwaitInLoops: each client is a fresh peer session closed before the next.
    const client = await family.openClient({ caseId, requirementId });
    try {
      if (advertises) {
        client.fixture.configureAuthorizationServer?.({
          extra: { pdpp_processing_permissions_supported: [advertises] },
        });
      }
      const start = client.fixture.requestLog().length;
      await client.authorize({ ...givenSelection(client), ...selection });
      requests.push(
        ...client.fixture
          .requestLog()
          .slice(start)
          .filter(({ path }) => path === FIXTURE_AS_PATHS.par || path === FIXTURE_AS_PATHS.authorization)
      );
    } finally {
      await client.fixture.close();
    }
  }
  return requests;
}

function observedSelectionCase({
  alsoJudges = [],
  id,
  name,
  scenarios,
  judge,
  missing,
  passed,
  failed,
  permitted,
  advisory,
}: {
  readonly alsoJudges?: readonly string[];
  readonly id: string;
  readonly name: string;
  readonly scenarios: readonly SelectionScenario[];
  readonly judge: (selection: Json) => Decision;
  readonly missing: string;
  readonly passed: string;
  readonly failed: string;
  readonly permitted?: string;
  readonly advisory?: string;
}): FamilyCase<"heldData"> {
  const caseId = `${id}/${name}`;
  return {
    caseId,
    family: "heldData",
    requirements: requirementRecords([id, ...alsoJudges]),
    ...(alsoJudges.length > 0 && { verdict: "every-record" as const }),
    async run(family: HeldDataFamily): Promise<AssertionOutcome> {
      const received = await peerSelectionRequests(family, caseId, id, scenarios);
      const checks = received.flatMap(sentDetails).map(({ detail, receipt }) => ({
        result: judge(detail),
        receipt,
      }));
      const bad = checks.find(({ result }) => result === "violated");
      if (bad) {
        return {
          outcome: "fail",
          detail: failed,
          evidence: [
            { source: "Selection the client sent to the suite's peer", observation: failed },
            { source: "Peer receipt", observation: `The suite's peer recorded HTTP ${bad.receipt.response.status}.` },
          ],
        };
      }
      if (advisory && checks.some(({ result }) => result === "advisory")) {
        return {
          outcome: "not-run",
          reason: reason.fixture("peer-recorded-client-selection-advisory", advisory),
        };
      }
      const observed = checks.filter(({ result }) => result === "observed" || result === "permitted");
      if (!observed.length || checks.some(({ result }) => result === "unreadable")) {
        return {
          outcome: "not-run",
          reason: reason.fixture("peer-recorded-client-selection", missing),
        };
      }
      const assertion = permitted && observed.some(({ result }) => result === "permitted") ? permitted : passed;
      const example = recordedExample({ caseId, assertion, evidence: observed.map(({ receipt }) => receipt) });
      return {
        outcome: "pass",
        evidence: [{ source: "Selection the client sent to the suite's peer", observation: assertion }],
        ...(example && sampledPass([example])),
      };
    },
  };
}

export const OBSERVED_CLIENT_CONSENT_CASES = [
  observedSelectionCase({
    id: "6.L1090-1-sn",
    name: "purpose-code-does-not-substitute-terms",
    scenarios: [
      {
        selection: {
          purpose_code: EXPORT_PURPOSE,
          purpose_description: "Export identifiers.",
          client_claims: { commitments: [`See the fixture agreement at ${FIXTURE_CLIENT_TERMS}.`] },
        },
      },
    ],
    judge: ({ purpose_code }) => {
      if (purpose_code === FIXTURE_CLIENT_TERMS) {
        return "violated";
      }
      return purpose_code === EXPORT_PURPOSE ? "observed" : "irrelevant";
    },
    missing: "The peer did not receive a completed request with the export purpose or the fixture's terms identifier.",
    passed: "The observed request identified the export purpose.",
    failed: "The request substituted the client's terms identifier for its export purpose.",
  }),
  observedSelectionCase(minimizedExport),
  observedSelectionCase({
    id: "6.L1091-1",
    name: "captured-appendix-a-purpose-has-description",
    scenarios: [
      { selection: { purpose_code: APPENDIX_A_PURPOSE, purpose_description: OWNER_DESCRIPTION } },
      TRAINING_SCENARIO,
    ],
    judge: appendixDescription,
    missing: "A client request, received by the suite's peer, that actually used an Appendix A purpose code.",
    passed: "The observed Appendix A request included a nonblank purpose_description field.",
    failed: "The captured Appendix A request carried the AI training permission without its mandatory description.",
    permitted:
      "At least one Appendix A request permissibly omitted the recommended nonblank purpose_description (Core 1091).",
  }),
  observedSelectionCase({
    id: "6.6-4",
    name: "captured-ai-training-permission-has-description",
    scenarios: [TRAINING_SCENARIO],
    judge: trainingDescription,
    missing:
      "A client request, received by the suite's peer, that actually carried the AI training processing permission.",
    passed: "The observed AI-training request carried a nonblank purpose description.",
    failed: "The observed AI-training request omitted a nonblank purpose description.",
  }),
  observedSelectionCase({
    id: "6.R1057-2",
    name: "captured-constraint-does-not-duplicate-an-equivalent-commitment",
    scenarios: [{ selection: { retention: { max_duration: "P30D", on_expiry: "delete" } } }],
    judge: structuredCommitment,
    missing:
      "Retention or access-mode terms received by the suite's peer with unambiguous equivalent wording, or no free-text commitment.",
    passed: "A captured structured-constraint request carried no free-text commitment.",
    failed: "The captured request repeated its structured retention or access-mode constraint as equivalent free text.",
    advisory:
      "Core 1057 recommends against duplicate commitments. The captured match is advisory and needs human review.",
  }),
] as const;
