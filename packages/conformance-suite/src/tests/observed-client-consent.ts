// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { DATA_ACCESS } from "../harness/client-selection.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import type { ObservedClientSelectionExchange } from "../harness/families/held-data.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";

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

/** Decode the field from the received request, not from separate adapter-supplied descriptions of the terms. */
function sentDetails(exchange: ObservedClientSelectionExchange): readonly SentDetail[] {
  const { request } = exchange;
  const { method, path, responseStatus } = request;
  if (
    exchange.origin !== "synthetic-fixture" ||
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
      response: { status: responseStatus, headers: {}, body: "<captured synthetic selection; values omitted>" },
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
  if (!Array.isArray(detail.processing_permissions) || !detail.processing_permissions.includes(AI_TRAINING)) {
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

function observedSelectionCase({
  id,
  name,
  judge,
  missing,
  passed,
  failed,
  permitted,
  advisory,
}: {
  readonly id: string;
  readonly name: string;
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
    requirements: [requirementRecord(id)],
    // biome-ignore lint/suspicious/useAwait: judgments consume already captured exchanges and do not use the network.
    async run({ observedSelectionExchanges }): Promise<AssertionOutcome> {
      const checks = (observedSelectionExchanges ?? []).flatMap(sentDetails).map(({ detail, receipt }) => ({
        result: judge(detail),
        receipt,
      }));
      const bad = checks.find(({ result }) => result === "violated");
      if (bad) {
        return {
          outcome: "fail",
          detail: failed,
          evidence: [
            { source: "Captured synthetic client selection", observation: failed },
            { source: "Peer receipt", observation: `The synthetic peer recorded HTTP ${bad.receipt.response.status}.` },
          ],
        };
      }
      if (advisory && checks.some(({ result }) => result === "advisory")) {
        return {
          outcome: "not-run",
          reason: reason.fixture("synthetic-client-selection-advisory", advisory),
        };
      }
      const observed = checks.filter(({ result }) => result === "observed" || result === "permitted");
      if (!observed.length || checks.some(({ result }) => result === "unreadable")) {
        return {
          outcome: "not-run",
          reason: observedSelectionExchanges
            ? reason.fixture("synthetic-client-selection", missing)
            : reason.control("observedSelectionExchanges", missing),
        };
      }
      const assertion = permitted && observed.some(({ result }) => result === "permitted") ? permitted : passed;
      const example = recordedExample({ caseId, assertion, evidence: observed.map(({ receipt }) => receipt) });
      return {
        outcome: "pass",
        evidence: [{ source: "Captured synthetic client selection", observation: assertion }],
        ...(example && sampledPass([example])),
      };
    },
  };
}

export const OBSERVED_CLIENT_CONSENT_CASES = [
  observedSelectionCase({
    id: "6.L1091-1",
    name: "captured-appendix-a-purpose-has-description",
    judge: appendixDescription,
    missing: "A completed synthetic client request that actually used an Appendix A purpose code.",
    passed: "The observed Appendix A request included a nonblank purpose_description field.",
    failed: "The captured Appendix A request carried the AI training permission without its mandatory description.",
    permitted:
      "At least one Appendix A request permissibly omitted the recommended nonblank purpose_description (Core 1091).",
  }),
  observedSelectionCase({
    id: "6.6-4",
    name: "captured-ai-training-permission-has-description",
    judge: trainingDescription,
    missing: "A completed synthetic client request that actually carried the AI training processing permission.",
    passed: "The observed AI-training request carried a nonblank purpose description.",
    failed: "The observed AI-training request omitted a nonblank purpose description.",
  }),
  observedSelectionCase({
    id: "6.R1057-2",
    name: "captured-constraint-does-not-duplicate-an-equivalent-commitment",
    judge: structuredCommitment,
    missing:
      "Captured synthetic retention or access-mode terms with unambiguous equivalent wording, or no free-text commitment.",
    passed: "A captured structured-constraint request carried no free-text commitment.",
    failed: "The captured request repeated its structured retention or access-mode constraint as equivalent free text.",
    advisory:
      "Core 1057 recommends against duplicate commitments. The captured match is advisory and needs human review.",
  }),
] as const;
