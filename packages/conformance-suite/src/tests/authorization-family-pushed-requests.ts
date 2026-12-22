// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { stop } from "../harness/case-stop.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  accepted,
  defineAuthorizationCase,
  discovery,
  oauth,
  observed,
  selection,
} from "./authorization-family-support.ts";

function usableEndpoint(value: unknown): boolean {
  if (typeof value !== "string" || !URL.canParse(value)) {
    return false;
  }
  return new URL(value).protocol === "https:";
}

function usableDeploymentSource(value: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const source = new URL(value);
  return source.protocol === "https:" && source.hostname !== "" && !source.username && !source.password;
}

/** Whether the server publishes a pushed authorization endpoint a client can use and accepts an ordinary request there. */
async function pushedRequestOutcome(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const metadata = await decidingRun(() => discovery(family));
  if (typeof metadata.pushed_authorization_request_endpoint !== "string") {
    return observed(
      "RFC 8414 metadata",
      false,
      "",
      "The metadata publishes no pushed_authorization_request_endpoint, so the server offers no RFC 9126 pushed requests."
    );
  }
  // An advertisement a client cannot use is the server's defect, not a missing input: RFC 8414 endpoints are
  // absolute https URLs.
  if (!usableEndpoint(metadata.pushed_authorization_request_endpoint)) {
    return observed(
      "RFC 8414 metadata",
      false,
      "",
      "The metadata advertises a pushed authorization endpoint that is not an absolute HTTPS URL a client can use."
    );
  }
  const client = await oauth(family);
  if (!client.pushedRequests) {
    throw stop.input(INPUT.httpTarget, "RFC 8414 pushed_authorization_request_endpoint");
  }
  return observed(
    "RFC 8414 metadata and a pushed request",
    await accepted(await decidingRun(() => client.push([selection()]))),
    "The metadata publishes a pushed authorization endpoint and it accepted an ordinary selection.",
    "The advertised pushed authorization endpoint refused an ordinary valid selection."
  );
}

/**
 * Core Section 10 ("Grant integrity"): "Production deployments SHOULD use Pushed Authorization
 * Requests (PAR, RFC 9126)." Every other authorization case starts its request the way the
 * server advertises, so this is the one case that judges the recommendation itself: a server
 * that publishes no pushed endpoint fails this SHOULD and nothing else.
 *
 * Core binds the recommendation to production deployments, so the target must say what the
 * deployment is. A claimed test deployment is Not applicable, with the Core condition and that
 * claim as evidence: only the deployer can state a deployment's purpose, and the SHOULD stays
 * advisory. With no claim, a server that offers pushed requests and accepts one does what the
 * sentence recommends whatever its purpose is, so that passes. A server that does not is judged
 * only once the condition is settled: the case is Not verified, naming the claim. The case never
 * assumes production.
 */
export const AUTHORIZATION_PUSHED_REQUEST_CASES: readonly FamilyCase<"authorization">[] = [
  defineAuthorizationCase(["S10-grant-integrity-2"], "pushed-authorization-requests", async (family) => {
    if (family.deployment?.purpose === "test") {
      if (!usableDeploymentSource(family.deployment.source)) {
        throw stop.input(
          INPUT.roleManifest,
          "A resolvable HTTPS deployment source for the test-deployment claim that makes the production PAR recommendation not applicable"
        );
      }
      const { trigger } = requirementRecord("S10-grant-integrity-2");
      if (trigger.kind === "unconditional") {
        throw new Error("S10-grant-integrity-2 must carry its production-deployment condition.");
      }
      return {
        outcome: "not-applicable",
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence: [
          {
            source: "Deployment purpose declaration",
            observation: "The target claims this is a test deployment, not a production one.",
          },
        ],
      };
    }
    const outcome = await pushedRequestOutcome(family);
    if (!family.deployment && outcome.outcome === "fail") {
      throw stop.input(
        INPUT.roleManifest,
        "Target claim that the assessed deployment is a production deployment or a test one"
      );
    }
    return outcome;
  }),
];
