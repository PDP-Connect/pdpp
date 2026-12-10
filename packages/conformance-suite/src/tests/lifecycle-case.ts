// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { performControl } from "../controls/perform.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import { redactCredentials, unavailableHook } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { capturedExchanges, isNonDecision, request } from "../harness/http.ts";
import type { CapturedRequest } from "../harness/http-evidence-shape.ts";
import type {
  FrozenLifecycleReplica,
  LifecycleDeployment,
  LifecycleFixture,
  LifecycleGrantFixture,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { inconclusive, notApplicable, notRun, suiteError } from "../harness/runner.ts";
import type { CaseObservation, Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { DAY, T0 } from "./held-data.ts";

export type WireObject = Readonly<Record<string, unknown>>;
export const object = (value: unknown): WireObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as WireObject) : {};
export const iso = (millis: number): string => new Date(millis).toISOString();
export const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * Instants for the cases that run on the product's real clock. T0 is the case's own start; HOUR and DAY are short
 * real spans with the same ordering as the virtual clock in held-data.ts, so a whole case waits under two minutes.
 * The product is never moved: the kit configures the grant's real lifetime and advanceTo sleeps until each instant.
 */
export const REAL_HOUR = 3_000;
export const REAL_DAY = 12_000;
export const realTimeClock = () => ({ T0: Date.now(), HOUR: REAL_HOUR, DAY: REAL_DAY });
/**
 * The client the kit registers with a short grant lifetime (about 20 real seconds, vana-target.sh). A real-time case
 * issues its grant on this client: the grant ends on its own, and the observed ending is the case's deadline.
 */
export const LIFECYCLE_EXPIRY_CLIENT = "lifecycle_expiry";
/**
 * The product states a token's ending in whole seconds (introspection exp is Math.floor of the ending), so a token
 * issued with a grant ending that has a millisecond part ends up to this much before the grant.
 */
export const WHOLE_SECOND = 1_000;

export type LifecycleClient = (
  grant: LifecycleGrantFixture,
  fields?: Readonly<Record<string, string>>,
  token?: string
) => Promise<PdppResponse>;
export type LifecycleScenario = (
  fixture: LifecycleFixture,
  lifecycle: LifecycleClient,
  deployment: LifecycleDeployment,
  metadata: WireObject,
  adapter: TargetAdapter
) => Promise<CaseVerdict>;

/**
 * Restore the deployment from the backup taken before `terminalEvent`, as the operator would: the `restart` control
 * with `restoreFrom: "backup"` (Core 1817-1828, D1, D1a). The case binds the control to the fixture's declared
 * backup and restore members; a kit that supplies its own `restart` binding or tester step needs no such members.
 * Returns undefined once the deployment is restarted from that backup, otherwise the Not run verdict that names what
 * is missing. It judges nothing: the case reads the product's answers after the restart.
 */
export async function restoreFromBackup(
  fixture: LifecycleFixture,
  adapter: TargetAdapter,
  deployment: LifecycleDeployment,
  backup: string,
  terminalEvent: string
): Promise<CaseVerdict | undefined> {
  const { restoreMain } = fixture;
  const performed = await performControl(
    "restart",
    { action: "restart", deployment: deployment.adapterId, restoreFrom: "backup", terminalEvent },
    {
      adapter,
      bindings: restoreMain
        ? {
            restart: {
              kind: "binding",
              run: async () => {
                await restoreMain(backup);
                return { state: "ready", persistedState: true };
              },
            },
          }
        : {},
    }
  );
  if (performed.outcome === "not-run") {
    return notRun(performed.reason);
  }
  if (performed.outcome === "tester-step") {
    return notRun(reason.control("restart", performed.instructions));
  }
  return performed.observation.state === "ready"
    ? undefined
    : notRun(reason.control("restart", "The deployment did not return to service after the restore from backup."));
}

/** The first of `members` the fixture leaves unbound, in the order the case needs them. */
export const firstUnbound = (fixture: LifecycleFixture, members: readonly (keyof LifecycleFixture)[]) =>
  members.find((member) => !fixture[member]);

/** Identify the first unbound adapter member, keeping a supplied fixture distinct from an operation. */
export function lifecycleControlGap(
  fixture: LifecycleFixture,
  members: readonly (keyof LifecycleFixture)[],
  text: string
): CaseVerdict {
  const missing = firstUnbound(fixture, members);
  if (missing === "ordinaryDetail" || missing === "narrowingFixture" || missing === undefined) {
    return notRun(reason.fixture(missing ?? "lifecycle-precondition", text));
  }
  return notRun(reason.control(`lifecycleDeployment.open.${missing}`, text));
}

export function capabilityAbsent(
  deployment: LifecycleDeployment,
  name: keyof NonNullable<LifecycleDeployment["capabilities"]>
): CaseVerdict | undefined {
  const claim = deployment.capabilities?.[name];
  if (!(claim?.supported === false && typeof claim.source === "string" && claim.source.trim())) {
    return;
  }
  const source = redactCredentials(claim.source.trim());
  if (name !== "device-code" && name !== "token-redelivery") {
    return notRun(reason.input(INPUT.capability(name), `The adapter declares ${name} absent (${source}).`));
  }
  const label = name === "device-code" ? "device-code issuance" : "token re-delivery";
  // Core 2560 applies to every deployed path, not to an optional endpoint the deployment does not offer.
  return notApplicable(`Core line 2560: this deployment declares no ${label} path.`, {
    condition: { coreLine: 2560, condition: `${label} is a deployed issuance or assessment path` },
    evidence: [{ source, observation: `The lifecycle deployment declaration identifies ${label} as absent.` }],
    recordEvidenceGap:
      "A deciding observation of the remaining applicable issuance paths; the declared absence applies only to this optional probe.",
  });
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
  return deploymentCase(requirementId, suffix, assertion, kind, async (fixture, deployment, adapter) => {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const endpoint = lifecycleEndpoint(object(metadata.json).pdpp_grant_lifecycle_endpoint);
    if (metadata.status !== 200 || !endpoint) {
      const text = "Lifecycle discovery did not provide an endpoint for this query.";
      if (metadata.status >= 400 && metadata.status < 500 && !isNonDecision(metadata.status)) {
        return notRun(
          reason.productAnswered(
            "lifecycleDeployment.open.metadataUrl",
            `${text} Make discovery succeed before rerunning.`
          )
        );
      }
      return inconclusive(text);
    }
    // A scenario reads the lifecycle endpoint for setup (a control, a precondition) as well as for the
    // answer its verdict rests on, and it ends on the observation it judges. A pass that cites nothing
    // itself therefore carries only its last lifecycle read. When the fixture logged an exchange of its
    // own after that read, the scenario did not end on the endpoint, so which exchange decided is not
    // known here: the pass stays bare unless the scenario cites the exchange it decided on.
    let last: { readonly evidence: Evidence; readonly logged: number } | undefined;
    const lifecycle: LifecycleClient = async (grant, fields, token = grant.accessToken) => {
      const auth = await grant.lifecycleAuthentication?.(endpoint.href, token);
      const response = await request(fixture.metadataUrl, endpoint.href, {
        method: "POST",
        headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
      });
      last = { evidence: response.evidence, logged: fixture.exchanges?.().length ?? 0 };
      return response;
    };
    const verdict = await run(fixture, lifecycle, deployment, object(metadata.json), adapter);
    const decided = last?.logged === (fixture.exchanges?.().length ?? 0) ? last.evidence : undefined;
    return verdict.outcome === "pass" && !verdict.evidence?.length && decided
      ? { ...verdict, evidence: [decided] }
      : verdict;
  });
}

/**
 * The successful token exchange that issued a grant or package. The contract defines an issued fixture as
 * the result of a successful exchange, so its status is 200; the request and body are the adapter's.
 */
export const issuedExchange = (
  issued: Pick<LifecycleGrantFixture, "tokenRequest" | "tokenResponseBody">
): readonly Evidence[] =>
  capturedExchanges({ status: 200, body: issued.tokenResponseBody, request: issued.tokenRequest });

/** The read a `readObservation`, `introspectionProbe.read` or `readAsRecipient` result recorded: its request and status. */
export const readExchange = (result: {
  readonly request?: CapturedRequest | undefined;
  readonly status: number;
}): readonly Evidence[] => capturedExchanges({ status: result.status, request: result.request });

/** The refresh exchange an `exchangeRefresh` result recorded: its request, status and token response body. */
export const refreshExchange = (result: {
  readonly request?: CapturedRequest | undefined;
  readonly status: number;
  readonly tokenResponseBody?: unknown;
}): readonly Evidence[] =>
  capturedExchanges({ status: result.status, body: result.tokenResponseBody, request: result.request });

/**
 * Run one fixture call and return its result with the exchanges the fixture logged while it ran. A
 * fixture that keeps no `exchanges` log, or a call that made none, yields an empty list, so a verdict
 * citing it stays bare rather than citing a label.
 */
export async function recorded<T>(
  fixture: LifecycleFixture,
  call: () => Promise<T>
): Promise<{ readonly exchanges: readonly Evidence[]; readonly value: T }> {
  const before = fixture.exchanges?.().length ?? 0;
  const value = await call();
  return { value, exchanges: capturedExchanges(...(fixture.exchanges?.().slice(before) ?? [])) };
}

const noDeploymentReason = (adapter: TargetAdapter): string =>
  unavailableHook(adapter, "lifecycleDeployment", "No declared isolated lifecycle deployment and failure domains.");

const CONFIG_DIGEST = /^(?:sha256:)?[a-f0-9]{64}$/iu;

export function lifecycleProvenance(value: unknown) {
  if (typeof value === "string" && CONFIG_DIGEST.test(value)) {
    return {
      configurationDigest: value,
      provenanceNote: "This Pass describes the sampled observations for the supplied build or configuration digest.",
    };
  }
  return {
    provenanceNote: "This Pass describes the supplied fixture or records, not the deployed product.",
  };
}

function scopedLifecycleVerdict(
  verdict: CaseVerdict,
  observation: CaseObservation,
  digest: string | undefined,
  incomplete: boolean
): CaseVerdict {
  if (verdict.outcome !== "pass") {
    return { ...verdict, observation };
  }
  if (incomplete) {
    return {
      ...notRun(
        reason.control(
          "lifecycleDeployment.observationFor",
          "The adapter did not observe every required operation, storage or failure-domain probe."
        )
      ),
      observation,
    };
  }
  const provenance = verdict.observation?.provenanceNote ? verdict.observation : lifecycleProvenance(digest);
  return { ...verdict, observation: { ...observation, ...provenance } };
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
        return notRun(reason.control("lifecycleDeployment", noDeploymentReason(adapter)));
      }
      const {
        operationSurfaces,
        storageSurfaces,
        failureDomains,
        unverified: gaps,
        configurationDigest,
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
        return {
          ...notRun(
            reason.fixture("isolated-lifecycle", "The adapter could not arrange an isolated lifecycle fixture.")
          ),
          observation,
        };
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
          ...(verdict.outcome === "fail" ? verdict : suiteError("The isolated lifecycle fixture could not be closed.")),
          observation,
        };
      }
      return scopedLifecycleVerdict(
        verdict,
        observation,
        configurationDigest ?? deployment.configurationDigest,
        !(operationSurfaces.length && failureDomains.length) ||
          !!gaps?.length ||
          (kind === "adapter-observed" && !storageSurfaces.length)
      );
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

/**
 * A grant ended during this run answers with the product's own ended_at. That time is finite, is not after the
 * assessed_at of the same answer, and is not before `notBefore` (the assessed_at of an earlier answer from the same
 * product that still showed the grant live). No fixture time stands in for the ending, so no clock is moved.
 */
export function endedAsAnswered(
  answer: WireObject,
  readState: string,
  heldData: "permitted" | "erase",
  notBefore?: number
): boolean {
  const endedAt = time(answer.ended_at);
  return (
    Number.isFinite(endedAt) &&
    endedAt <= time(answer.assessed_at) &&
    (notBefore === undefined || !Number.isFinite(notBefore) || endedAt >= notBefore) &&
    matches(answer, readState, heldData, endedAt)
  );
}

/**
 * How long a case waits after an ending before it requires a read to fail. Core 2785 lets a read succeed for up to
 * 60 seconds after revocation (introspection cache), so the wait is 61 seconds. Unit tests shorten it.
 */
export const REVOCATION_PROPAGATION = { waitMs: 61_000 };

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
