// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { Observation } from "./resource-family-kit.ts";

const QUOTED = /"(?:[^"\\]|\\.)*"/gu;
const BEARER_SCHEME = /(?:^|,)\s*Bearer(?=\s|,|$)(?!\s*=)/iu;

export function judgeBearerChallenge(status: number, header: string | null): AssertionOutcome {
  if (status !== 401) {
    const text = "A recorded 401 from the protected endpoint";
    return isProductAnswerNonDecision(status)
      ? { outcome: "inconclusive", reason: reason.rerun(text) }
      : { outcome: "not-run", reason: reason.fixture("protected-endpoint-401", text) };
  }
  const source = "Recorded protected endpoint response";
  const outsideQuotes = (header ?? "").replace(QUOTED, '""');
  if (BEARER_SCHEME.test(outsideQuotes)) {
    return { outcome: "pass", evidence: [{ source, observation: "The 401 included a Bearer challenge." }] };
  }
  const observation = "The 401 omitted a Bearer challenge.";
  return { outcome: "fail", detail: observation, evidence: [{ source, observation }] };
}

export const V1_06_RESOURCE_CASES: readonly FamilyCase<"resources">[] = [
  {
    caseId: "8.L2036a/bearer-scheme-on-observed-401",
    family: "resources",
    requirements: [requirementRecord("8.L2036a")],
    async run(family) {
      const observer = new Observation("Protected endpoint authentication challenge");
      const response = await observer.raw(family, family.protectedUrl, { headers: { "PDPP-Version": "0.1" } });
      return judgeBearerChallenge(response.status, response.headers.get("www-authenticate"));
    },
  },
];
