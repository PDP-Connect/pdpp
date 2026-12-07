// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { TargetAdapter } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { request } from "../harness/http.ts";
import type {
  FrozenLifecycleReplica,
  LifecycleDeployment,
  LifecycleFixture,
  LifecycleGrantFixture,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { DAY, T0, unverified } from "./held-data.ts";

export type WireObject = Readonly<Record<string, unknown>>;
export const object = (value: unknown): WireObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as WireObject) : {};
export const iso = (millis: number): string => new Date(millis).toISOString();
export const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

export type LifecycleClient = (
  grant: LifecycleGrantFixture,
  fields?: Readonly<Record<string, string>>,
  token?: string
) => Promise<PdppResponse>;
export type LifecycleScenario = (
  fixture: LifecycleFixture,
  lifecycle: LifecycleClient,
  deployment: LifecycleDeployment,
  metadata: WireObject
) => Promise<CaseVerdict>;

export function capabilityAbsent(
  deployment: LifecycleDeployment,
  name: keyof NonNullable<LifecycleDeployment["capabilities"]>
): CaseVerdict | undefined {
  const claim = deployment.capabilities?.[name];
  return claim?.supported === false && claim.source.trim()
    ? unverified(`The adapter declares ${name} absent (${claim.source}).`)
    : undefined;
}

const HTTP_ENDPOINT = /^https?:\/\//iu;
function hasUrlControl(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 32 || code === 127;
  });
}

export function lifecycleEndpoint(advertised: unknown): URL | null {
  if (typeof advertised !== "string" || !HTTP_ENDPOINT.test(advertised) || hasUrlControl(advertised)) {
    return null;
  }
  const endpoint = URL.parse(advertised);
  return endpoint && !endpoint.username && !endpoint.password && !advertised.includes("#") ? endpoint : null;
}

export function lifecycleCase(
  requirementId: string,
  suffix: string,
  assertion: string,
  kind: "protocol-visible" | "adapter-observed",
  run: LifecycleScenario
): ConformanceCase {
  return deploymentCase(requirementId, suffix, assertion, kind, async (fixture, deployment) => {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const endpoint = lifecycleEndpoint(object(metadata.json).pdpp_grant_lifecycle_endpoint);
    if (metadata.status !== 200 || !endpoint) {
      return unverified("Lifecycle discovery did not provide an endpoint for this query.");
    }
    // Every answer the lifecycle endpoint gave this case is a recorded exchange. A scenario's
    // lifecycle reads are what its verdict rests on, so a pass that cites no evidence of its own
    // carries them; without this a bare pass has no exchange behind it in the report.
    const exchanges: Evidence[] = [];
    const lifecycle: LifecycleClient = async (grant, fields, token = grant.accessToken) => {
      const auth = await grant.lifecycleAuthentication?.(endpoint.href, token);
      const response = await request(fixture.metadataUrl, endpoint.href, {
        method: "POST",
        headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
      });
      exchanges.push(response.evidence);
      return response;
    };
    const verdict = await run(fixture, lifecycle, deployment, object(metadata.json));
    return verdict.outcome === "pass" && !verdict.evidence?.length && exchanges.length
      ? { ...verdict, evidence: exchanges }
      : verdict;
  });
}

export function deploymentCase(
  requirementId: string,
  suffix: string,
  assertion: string,
  kind: "protocol-visible" | "adapter-observed",
  run: (fixture: LifecycleFixture, deployment: LifecycleDeployment, adapter: TargetAdapter) => Promise<CaseVerdict>
): ConformanceCase {
  const caseId = `${requirementId}/${suffix}`;
  return {
    caseId,
    requirementId,
    assertion,
    observation: { kind },
    async run({ adapter }) {
      const deployment = adapter.lifecycleDeployment;
      if (!(deployment?.adapterId && deployment.operationSurfaces.length && deployment.failureDomains.length)) {
        return unverified("No declared isolated lifecycle deployment and failure domains.");
      }
      const {
        operationSurfaces,
        storageSurfaces,
        failureDomains,
        unverified: gaps,
      } = deployment.observationFor?.(caseId) ?? deployment;
      const observation = {
        kind,
        deployment: {
          adapterId: deployment.adapterId,
          operationSurfaces,
          storageSurfaces,
          failureDomains,
          ...(gaps && { unverified: gaps }),
        },
      };
      const fixture = await deployment.open(T0);
      if (!fixture) {
        return { ...unverified("The adapter could not arrange an isolated lifecycle fixture."), observation };
      }
      let verdict: CaseVerdict;
      try {
        verdict = await run(fixture, deployment, adapter);
      } catch (error) {
        // A second error during cleanup must not replace the primary failure.
        await Promise.resolve()
          .then(() => fixture.close())
          .catch(() => undefined);
        throw error;
      }
      try {
        await fixture.close();
      } catch {
        // Cleanup is not protocol evidence and cannot erase an observed violation.
        return {
          ...(verdict.outcome === "fail" ? verdict : unverified("The isolated lifecycle fixture could not be closed.")),
          observation,
        };
      }
      const missing =
        !(operationSurfaces.length && failureDomains.length) ||
        gaps?.length ||
        (kind === "adapter-observed" && !storageSurfaces.length);
      const verified =
        verdict.outcome === "pass" && missing
          ? unverified("The adapter did not observe every required operation, storage or failure-domain probe.")
          : verdict;
      return { ...verified, observation };
    },
  };
}

export function entry(response: PdppResponse, grant: LifecycleGrantFixture): WireObject {
  const rows = object(response.json).grants;
  if (response.status !== 200 || !Array.isArray(rows) || rows.length !== 1) {
    return {};
  }
  const answer = object(rows[0]);
  return answer.grant_id === grant.grantId ? answer : {};
}

export function matches(
  answer: WireObject,
  readState: string,
  heldData: "permitted" | "erase",
  endedAt?: number
): boolean {
  if (
    answer.read_state !== readState ||
    answer.held_data !== heldData ||
    !Number.isFinite(time(answer.assessed_at)) ||
    (endedAt === undefined ? answer.ended_at !== undefined : time(answer.ended_at) !== endedAt)
  ) {
    return false;
  }
  if (heldData === "permitted") {
    return answer.erasure === undefined;
  }
  const erasure = object(answer.erasure);
  return (
    typeof erasure.instruction_id === "string" &&
    erasure.instruction_id !== "" &&
    Number.isFinite(time(erasure.accepted_at)) &&
    time(erasure.accepted_at) <= time(erasure.effective_at) &&
    time(erasure.stop_use_by) === time(erasure.effective_at) + 2 * DAY
  );
}

export async function observedTakeover(fixture: LifecycleFixture, replica: FrozenLifecycleReplica): Promise<boolean> {
  if (!(replica.instanceId?.trim() && replica.takeOver && fixture.servingInstance)) {
    return false;
  }
  const previous = await fixture.servingInstance();
  if (!previous?.trim() || previous === replica.instanceId) {
    return false;
  }
  await replica.takeOver();
  return (await fixture.servingInstance()) === replica.instanceId;
}
