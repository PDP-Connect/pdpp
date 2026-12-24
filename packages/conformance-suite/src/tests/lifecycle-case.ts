// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { declaredObservation } from "../harness/deployment-observation.ts";
import { isStop, stop, stopOutcomeOf } from "../harness/case-stop.ts";
import { performControl } from "../controls/perform.ts";
import type { RestorePath } from "../controls/v1.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import { redactCredentials, unavailableHook } from "../harness/adapter.ts";
import { rfc8414Document } from "../harness/evidence-routes.ts";
import type { PdppResponse } from "../harness/http.ts";
import { capturedExchanges, isNonDecision, request } from "../harness/http.ts";
import type { CapturedExchange, CapturedRequest } from "../harness/http-evidence-shape.ts";
import type {
  DeploymentLifetimes,
  FrozenLifecycleReplica,
  LifecycleDeployment,
  LifecycleFixture,
  LifecycleGrantFixture,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { inconclusive, notApplicable, notRun, suiteError } from "../harness/runner.ts";
import type { CaseObservation, DeclaredAbsentPath, Evidence } from "../report/result.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { selfTestLifetimesFor } from "../targets/self-test-waits.ts";
import { DAY, HOUR as VIRTUAL_HOUR, T0 } from "./held-data.ts";

export type WireObject = Readonly<Record<string, unknown>>;
export const object = (value: unknown): WireObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as WireObject) : {};
/**
 * What a token-endpoint reply decided about a credential. A credential in the body is issuance whatever
 * the status. Refusals require an attributable decoded OAuth error, and transient responses
 * (including temporarily unavailable) establish no refusal of the attempted issuance.
 */
export type TokenDecision = "issued" | "refused" | "undecided";

export function tokenDecision(status: number, body: unknown): TokenDecision {
  const reply = object(body);
  if (
    (typeof reply.access_token === "string" && reply.access_token !== "") ||
    (typeof reply.refresh_token === "string" && reply.refresh_token !== "")
  ) {
    return "issued";
  }
  const decision = decodeWireDecision(
    { status, body },
    { accepted: () => undefined, refused: () => (typeof reply.error === "string" ? reply.error : undefined) },
    "decoded OAuth token refusal"
  );
  return decision.decision === "refused" ? "refused" : "undecided";
}

export const iso = (millis: number): string => (Number.isFinite(millis) ? new Date(millis).toISOString() : "no end");
export const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * Instants for the case that runs on the product's real clock. T0 is the case's own start and HOUR is a short real
 * span, so the case waits seconds. The product is never moved: advanceTo sleeps until each instant.
 */
export const REAL_HOUR = 3_000;
export const realTimeClock = () => ({ T0: Date.now(), HOUR: REAL_HOUR });

/**
 * The instants a lifecycle case orders its steps by. A kit that moves a virtual clock (advanceTo accepts the fixed T0)
 * gets the fixed T0 and one-hour steps, and the case keeps judging exact fixture times. A kit that runs the product on
 * its real clock refuses an instant before it opened, so the case starts at now and each step waits a few real seconds
 * (see realTimeClock): the product stamps every time from its own clock and the case judges the times the product
 * answered. The probe moves nothing on the real kit: it is refused, and the refusal selects the real path.
 */
export interface LifecycleClock {
  readonly T0: number;
  readonly HOUR: number;
  /** True when the product runs on its real clock and each `advance` is a real wait. */
  readonly real: boolean;
}

export async function lifecycleClock(fixture: LifecycleFixture): Promise<LifecycleClock> {
  try {
    await fixture.advanceTo(T0);
    return { T0, HOUR: VIRTUAL_HOUR, real: false };
  } catch (error) {
    const stopped = isStop(error) ? stopOutcomeOf(error) : undefined;
    if (stopped?.outcome === "not-run" && stopped.reason.code.startsWith("control:")) {
      return { ...realTimeClock(), real: true };
    }
    throw error;
  }
}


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
  adapter: TargetAdapter,
  capturedMetadata: PdppResponse
) => Promise<CaseVerdict>;

/**
 * Core 1814: the restore rules bind a path the AS declares its mechanism detects; a path it does not detect is a
 * limitation of the deployment, not a conformance failure. A restore case asks this before it sets anything up.
 * Returns undefined when the deployment declares `path` detected, so the case judges it. A path left out of the
 * declared list ends Not applicable; no declared list ends Not run naming the input. The list is a declared input and
 * is never read from the durability statement's prose.
 */
export function restorePathGate(deployment: LifecycleDeployment, path: RestorePath): CaseVerdict | undefined {
  const detected = deployment.detectedRestorePaths;
  if (detected === undefined) {
    return notRun(
      reason.input(
        "detected-restore-paths",
        `The deployment declares no list of restore paths its mechanism detects, so whether the ${path} restore binds the AS is not known (Core 1814).`
      )
    );
  }
  if (detected.includes(path)) {
    return;
  }
  return notApplicable(
    `Core line 1814: the ${path} restore is not a path this deployment declares detected (declared: ${detected.length > 0 ? detected.join(", ") : "none"}).`,
    {
      condition: { coreLine: 1814, condition: "A path that the mechanism does not detect" },
      evidence: [
        {
          source: `lifecycleDeployment ${deployment.adapterId} detectedRestorePaths`,
          observation: `The declared detected restore paths are [${detected.join(", ")}]; ${path} is not among them.`,
        },
      ],
      recordEvidenceGap:
        "A deciding observation of a restore path the deployment declares detected; this case restores a path it does not detect.",
      declaredAbsentPath: {
        path: `${path} restore path`,
        discovery: {
          source: `lifecycleDeployment ${deployment.adapterId} detectedRestorePaths`,
          observation: `The declared detected restore paths are [${detected.join(", ")}]; ${path} is not among them.`,
        },
        refusal: {
          source: `lifecycleDeployment ${deployment.adapterId} detectedRestorePaths`,
          observation:
            "Declared, not observable: no ordinary request can show which restore paths the mechanism detects. The deployment declares the list above; no verdict rests on this part.",
        },
      },
    }
  );
}

/**
 * Restore the deployment from the backup taken before `terminalEvent`, as the operator would: the `restart` control
 * with `restoreFrom: "backup"` and the backup id the fixture's capture returned (Core 1817-1828, D1, D1a). The
 * deployment's declared `restart` (fixture.controls) runs first; the fixture's restoreMain is only the fallback for a
 * kit that declares none. Each call is recorded as a controlCall.
 * Returns undefined once the deployment is restarted from that backup, otherwise the Not run verdict that names what
 * is missing. The calling case declares `restores: "backup"` on `lifecycleCase`, which applies Core 1814 first. It judges nothing: the case reads the product's answers after the restart.
 */
export async function restoreFromBackup(
  fixture: LifecycleFixture,
  adapter: TargetAdapter,
  deployment: LifecycleDeployment,
  backup: string,
  terminalEvent: string,
  path: RestorePath = "backup"
): Promise<CaseVerdict | undefined> {
  const { restoreMain } = fixture;
  const performed = await performControl(
    "restart",
    { action: "restart", deployment: deployment.adapterId, restoreFrom: path, terminalEvent, backup },
    {
      adapter,
      // The deployment's declared restart runs first. The fixture's restoreMain is the fallback for kits that declare none.
      declared: fixture.controls,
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

/** The owner's declared recovery, asked once more after a restoring case so the instance can issue grants again. */
export async function leaveHistoryCurrent(fixture: Pick<LifecycleFixture, "reestablishHistory">): Promise<void> {
  await fixture.reestablishHistory?.().catch(() => undefined);
}

/**
 * The leg after history is current again, in order: the owner's recovery request, then the history read that must say
 * `current: true`. `undefined` when the fixture has no recovery member. `recovered` is true only when the recovery
 * answered 200 and the history read answered 200 with `current: true`; both exchanges are the rows it rests on.
 */
export async function recoverRestoredHistory(
  fixture: LifecycleFixture
): Promise<{ readonly evidence: readonly Evidence[]; readonly recovered: boolean } | undefined> {
  const { reestablishHistory, readRestoreHistory } = fixture;
  if (!(reestablishHistory && readRestoreHistory)) {
    return;
  }
  const posted = await decidingRun(() => reestablishHistory());
  const read = await decidingRun(() => readRestoreHistory() as Promise<CapturedExchange>);
  return {
    recovered: posted.status === 200 && read.status === 200 && object(read.body).current === true,
    evidence: capturedExchanges(posted, read),
  };
}

/** What the owner's history read showed after a restore: whether it names a not-current reason, and the recorded exchange. */
export interface RestoreHistory {
  readonly evidence: readonly Evidence[];
  readonly notCurrent: boolean;
}

/**
 * Read the owner's history route after a restore. History is not current only when the route answers 200 with
 * `current: false` and a nonempty reason. A fixture with no history read, or an answer that says anything else,
 * ties no refusal to the restore.
 */
export async function readRestoreHistory(fixture: LifecycleFixture): Promise<RestoreHistory> {
  if (!fixture.readRestoreHistory) {
    return { notCurrent: false, evidence: [] };
  }
  const answer = await decidingRun(() => fixture.readRestoreHistory?.() as Promise<CapturedExchange>);
  const body = object(answer.body);
  return {
    notCurrent: answer.status === 200 && body.current === false && typeof body.reason === "string" && body.reason.trim() !== "",
    evidence: capturedExchanges(answer),
  };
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

/** Core 1578 makes the choice of a later deletion optional; the rules for that choice bind only an AS that offers it. */
export const ADVANCE_ERASURE_CONDITION = {
  coreLine: 1578,
  condition: "The AS MAY let the owner elect deletion before a grant ends",
} as const;

/**
 * Features Core states only for a deployment that has them. The case is Not applicable only when the adapter declares
 * the feature absent with the product code that shows it (the declared `source`), and the Core sentence itself names
 * the feature as the condition. What Core still requires of the deployment is decided by the cases that do not need it.
 */
const OPTIONAL_LIFECYCLE_FEATURE = {
  "lifecycle-replica": {
    feature: "a replica of its authorization history",
    coreLine: 1820,
    condition:
      "A replica or restored store may be unable to show that it includes those events",
    gap: "A deciding observation of a restored store (the other half of the sentence), which the restore cases make; no replica exists to observe here, so the replica half of the sentence does not apply.",
  },
  "lifecycle-compaction": {
    feature: "compaction of resolved history",
    coreLine: 1829,
    condition: "It MAY compact resolved history to minimal terminal records",
    gap: "A deciding observation of the terminal records the AS keeps without compaction; none are compacted here, so the rule that compacted records hold no deleted source data has nothing to judge.",
  },
  "advance-erasure": {
    feature: "a choice of deletion before a grant ends",
    ...ADVANCE_ERASURE_CONDITION,
    gap: "A deciding observation of a deletion that takes effect at once, which the other erasure cases make; no deletion is chosen in advance here, so the rules for that choice have nothing to judge.",
  },
} as const;

export function capabilityAbsent(
  deployment: LifecycleDeployment,
  name: keyof NonNullable<LifecycleDeployment["capabilities"]>,
  declaredAbsentPath?: DeclaredAbsentPath
): CaseVerdict | undefined {
  const claim = deployment.capabilities?.[name];
  if (!(claim?.supported === false && typeof claim.source === "string" && claim.source.trim())) {
    return;
  }
  const source = redactCredentials(claim.source.trim());
  const optional = OPTIONAL_LIFECYCLE_FEATURE[name as keyof typeof OPTIONAL_LIFECYCLE_FEATURE];
  if (optional) {
    return notApplicable(`Core line ${optional.coreLine}: this deployment declares ${optional.feature} absent.`, {
      condition: { coreLine: optional.coreLine, condition: optional.condition },
      evidence: [{ source, observation: `The lifecycle deployment declaration identifies ${optional.feature} as absent, citing the product code above.` }],
      recordEvidenceGap: optional.gap,
      ...(declaredAbsentPath && { declaredAbsentPath }),
    });
  }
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

/** Core 1692: only an issuer-bound successful discovery read can witness an absent endpoint. */
export function lifecycleDiscoveryBlock(metadata: PdppResponse, metadataUrl: string, text: string, issuer?: string) {
  const wire = rfc8414Document(issuer, metadataUrl, { status: metadata.status, headers: metadata.headers, body: metadata.json });
  if (!wire || lifecycleEndpoint(wire.pdpp_grant_lifecycle_endpoint)) return;
  const detail = "The metadata does not advertise pdpp_grant_lifecycle_endpoint as a URL.";
  return stop.blockedBy(
    { recordId: "7-1692-0", detail, evidence: [{ source: "RFC 8414 metadata", observation: detail }] },
    text,
    metadata.evidence
  );
}

export function lifecycleCase(
  requirementId: string,
  suffix: string,
  assertion: string,
  kind: "protocol-visible" | "adapter-observed",
  run: LifecycleScenario,
  /**
   * `restores`: the restore path the case takes. The case ends at once on a path the deployment does not declare detected.
   * `lifetimes`: short lifetimes a case that waits one out on the product's real clock asks the deployment to start with.
   */
  options?: {
    readonly restores?: RestorePath;
    /**
     * The declared absence of the optional feature the whole case is about. It is asked before the restore path: a rule
     * for a feature the deployment does not have does not apply, whichever restore path it detects.
     */
    readonly optional?: (deployment: LifecycleDeployment) => CaseVerdict | undefined;
    /** This scenario registers verified repair with the shared case runner. */
    readonly verifiedHandback?: true;
    readonly lifetimes?: DeploymentLifetimes;
    /** A time limit for a case whose honest work is longer than the runner's generic one, with the reason in the case. */
    readonly timeLimitMs?: number;
    /**
     * A verdict the scenario can reach without the lifecycle endpoint (a declared absent path checked
     * against discovery itself). Consulted when discovery provides no endpoint, before the generic
     * inconclusive: unreadable or non-matching discovery is that verdict's to name, not a rerun.
     */
    readonly onDiscoveryMissing?: (
      fixture: LifecycleFixture,
      deployment: LifecycleDeployment,
      capturedMetadata: PdppResponse
    ) => Promise<CaseVerdict | undefined>;
  }
): ConformanceCase {
  return deploymentCase(requirementId, suffix, assertion, kind, async (fixture, deployment, adapter) => {
    const absent = options?.optional?.(deployment);
    if (absent) {
      return absent;
    }
    const undetected = options?.restores && restorePathGate(deployment, options.restores);
    if (undetected) {
      return undetected;
    }
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const wire = rfc8414Document(fixture.metadataIssuer, fixture.metadataUrl, { status: metadata.status, headers: metadata.headers, body: metadata.json });
    const endpoint = lifecycleEndpoint(wire?.pdpp_grant_lifecycle_endpoint);
    if (!endpoint) {
      const absent = await options?.onDiscoveryMissing?.(fixture, deployment, metadata);
      if (absent) {
        return absent;
      }
      const text = "Lifecycle discovery did not provide an endpoint for this query.";
      const blocked = lifecycleDiscoveryBlock(metadata, fixture.metadataUrl, text, fixture.metadataIssuer);
      if (blocked) throw blocked;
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
      const response = await request(fixture.metadataUrl, fixture.routeRequest?.(endpoint.href) ?? endpoint.href, {
        method: "POST",
        headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
      });
      last = { evidence: response.evidence, logged: fixture.exchanges?.().length ?? 0 };
      return response;
    };
    let verdict: CaseVerdict;
    try {
      verdict = await run(fixture, lifecycle, deployment, object(metadata.json), adapter, metadata);
    } finally {
      // A restore the product detects leaves its history behind the anchor, and it issues no token until the owner
      // re-establishes it. The next case on this instance asks for grants, so the case that restored hands it back current.
      if (options?.restores && !options.verifiedHandback) {
        await leaveHistoryCurrent(fixture);
      }
    }
    const decided = last?.logged === (fixture.exchanges?.().length ?? 0) ? last.evidence : undefined;
    return verdict.outcome === "pass" && !verdict.evidence?.length && decided
      ? { ...verdict, evidence: [decided] }
      : verdict;
  }, {
    ...(options?.lifetimes && { lifetimes: options.lifetimes }),
    ...(options?.timeLimitMs !== undefined && { timeLimitMs: options.timeLimitMs }),
    ...((options?.restores || options?.verifiedHandback) && { disruptive: true }),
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
  readonly evidence?: readonly Evidence[];
  readonly request?: CapturedRequest | undefined;
  readonly status: number;
}): readonly Evidence[] => result.evidence ?? capturedExchanges({ status: result.status, request: result.request });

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
  run: (fixture: LifecycleFixture, deployment: LifecycleDeployment, adapter: TargetAdapter) => Promise<CaseVerdict>,
  /**
   * `lifetimes`: for a deployment whose product runs on its real clock (it refuses the fixed T0), the case reopens a
   * fixture started with these short lifetimes so the wait it needs is a few minutes, not the product's ordinary hour.
   * A deployment that moves a virtual clock keeps the ordinary fixture.
   */
  options?: { readonly lifetimes?: DeploymentLifetimes; readonly disruptive?: true; readonly timeLimitMs?: number }
): ConformanceCase {
  const caseId = `${requirementId}/${suffix}`;
  return {
    caseId,
    requirementId,
    assertion,
    observation: { kind },
    ...(options?.disruptive && { disruptive: true }),
    ...(options?.timeLimitMs !== undefined && { timeLimitMs: options.timeLimitMs }),
    async run({ adapter }) {
      const deployment = adapter.lifecycleDeployment;
      if (!(deployment?.adapterId && deployment.operationSurfaces.length && deployment.failureDomains.length)) {
        return notRun(reason.control("lifecycleDeployment", noDeploymentReason(adapter)));
      }
      // Asked with no case id: the product's declaration is the same for every case.
      const declared = declaredObservation(deployment);
      if (!declared) {
        return notRun(
          reason.control(
            "lifecycleDeployment.observationFor",
            "The adapter's observationFor threw when asked for its declaration without a case id."
          )
        );
      }
      const { operationSurfaces, storageSurfaces, failureDomains, unverified: gaps, configurationDigest } = declared;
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
      let fixture = await deployment.open(T0);
      // The suite's own self-test stand-in, and only it, may be started on short real lifetimes for a case it cannot decide
      // on its moved clock. The suite decides that here from the case and from the deployment it built; the deployment
      // is given lifetimes, never the case, and a deployment a product adapter supplies is never asked.
      const arranged = selfTestLifetimesFor(deployment, caseId);
      if (fixture && (arranged || options?.lifetimes) && (arranged || (await lifecycleClock(fixture)).real)) {
        // Cleanup of the ordinary fixture cannot decide the case; the reopened one is the one judged.
        await Promise.resolve()
          .then(() => fixture?.close())
          .catch(() => undefined);
        fixture = await deployment.open(T0, { ...options?.lifetimes, ...arranged });
      }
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
 * Whether a one-time grant ends together with its read window. A grant that lasts longer than its window reads
 * `window_closed`; a product may also end the grant with its window, and that grant reads `expired` at its own end (Core 1726).
 */
export const endsWithWindow = ({ expiresAt, tokenExpiresAt }: Pick<LifecycleGrantFixture, "expiresAt" | "tokenExpiresAt">): boolean =>
  // A token reply gives the window in whole seconds, rounded down, from the moment it was answered.
  expiresAt <= tokenExpiresAt + 2000;

/** Whether the answer shows that window closed. */
export function windowClosed(
  answer: WireObject,
  grant: Pick<LifecycleGrantFixture, "expiresAt" | "tokenExpiresAt">,
  heldData: "permitted" | "erase"
): boolean {
  if (!endsWithWindow(grant)) return matches(answer, "window_closed", heldData);
  const endedAt = time(answer.ended_at);
  return Math.abs(endedAt - grant.expiresAt) <= 1000 && matches(answer, "expired", heldData, endedAt);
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
