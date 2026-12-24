// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own target for a version 3 kit. The run command's `suite` executor names this module when the operator gives
// no `--target`: the case child builds the generic HTTP target from what intake checked (the declaration and parameters),
// what the running instance gave ($PDPP_ENV_FILE values and the addresses the suite allocated), and the product's files at
// its pin. Nothing here names a product, and nothing here is a verdict: the target only says where to send what.

import { readFileSync } from "node:fs";
import type { TargetCapabilities } from "../harness/adapter.ts";
import { type KitParameters, type KitRun, secretOf, validateKit } from "../harness/kit/kit-config.ts";
import { readSubjectPins } from "../report/subject.ts";
import { CORE_ROLES, type Role } from "../requirements/catalog.ts";
import { repoFileReader } from "../run/citations-3.ts";
import { HttpTargetAdapter, type HttpTargetConfig } from "./http-target.ts";
import { type LifecycleRouteParts, lifecycleMembersFromRoutes, stagedCodeMembers } from "../harness/families/flip-life-members.ts";
import type { PdppResponse } from "../harness/http.ts";
import { sharedGrantsReply } from "../harness/families/several-grants-from-kit.ts";
import { ordinaryAuthorizationFromFamily, recoveryFromFamily } from "../harness/families/flip-life-recovery.ts";
import { ownerReviewFromKit } from "../harness/families/flip-owner-lifecycle.ts";
import { recoveryProbeFromKit } from "../harness/families/flip-life-recovery-probe.ts";
import { AuthorizationJourney } from "../harness/journey/authorization-journey.ts";
import { erasureEvidenceFromKit } from "../harness/families/flip-owner-evidence.ts";
// flip:pages
import { OwnerPages, ownerSignerEntry } from "../harness/browser/flip-pages-owner-browser.ts";
import { withOwnerPages } from "../harness/families/flip-pages-owner-members.ts";
import type { ProductLifecycleMembers } from "../harness/run-lifecycle-deployment.ts";
import { caseChannelFromEnv } from "../harness/case-channel-client.ts";
import { atOtherOwnerPageStage, matchesPreregisteredCallback, otherOwnerGrantIssuer, otherOwnerSetupProblem, secondOwnerInstancePicker } from "../harness/seed/other-owner-server.ts";
import { stop } from "../harness/case-stop.ts";
import { rfc8414MetadataUrl } from "../harness/evidence-routes.ts";
import { seedResourceCast } from "../harness/seed/cast-seed.ts";
import { kitTargetMembers } from "../harness/kit-target-members.ts";
import { clientByName } from "../harness/families/flip-auth-pushed-approval.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const str = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/** What the `suite` executor hands its child about the kit: the two files as intake read them, and the product's checkout. */
export interface KitHandoff {
  readonly declaration: Json;
  readonly parameters: Json;
  readonly endingInventoryTest?: import("../harness/kit/ending-evidence.ts").EndingInventoryTestRun;
  /** The product's files at its pin, the root `repo:` citations are read under. */
  readonly productRoot: string;
  /** The signed subject the run screens statements for; present only when it carries this run's pins (run/subject-pins.ts). */
  readonly subject?: unknown;
}

/** What the run command wrote for one instance (lifecycle.ts, `context-<n>.json`). */
export interface RunContext {
  /** Placeholder values: the suite's addresses (`as`, `rs`, `app`, `listener.*`) and the env file's values. */
  readonly values: Readonly<Record<string, unknown>>;
  /** The values `up` wrote to $PDPP_ENV_FILE that the kit's `envNames` allow. These are credentials. */
  readonly env: Readonly<Record<string, string>>;
}

const answered = (declaration: Json, item: string): boolean => obj(obj(declaration.items)[item]).answer === true;

/**
 * Which cases the suite attempts. A flag here never decides a record: it only says whether a case is sent at all. A
 * feature the declaration answers (`views`, `refresh-tokens`, topology) follows the answer, and a `false` answer is probed
 * on the product before it excuses anything (http-target.ts setup()); a feature with no declaration item is attempted.
 */
export function capabilitiesOf(declaration: Json, parameters: KitParameters, roles: readonly Role[]): TargetCapabilities {
  const as = roles.includes("authorization-server");
  const rs = roles.includes("resource-server");
  const owner = parameters.identities?.owner?.credential !== undefined;
  return {
    separatedDeployment: declaration.topology === "separate" || declaration.topology === "separated",
    ownerTokens: owner,
    selfExport: owner && rs,
    incrementalSync: rs,
    views: answered(declaration, "views"),
    singleUseGrants: as,
    ...(as && { refreshTokens: answered(declaration, "refresh-tokens") }),
    ...(rs && { blobs: true }),
  };
}

/** The generic HTTP target's configuration for one instance of a version 3 kit. */
export function kitTargetConfig(kit: KitHandoff, context: RunContext): HttpTargetConfig {
  const { declaration } = kit;
  const parameters = kit.parameters as KitParameters & Json;
  const roles = (Array.isArray(declaration.roles) ? declaration.roles : []).filter((role): role is Role =>
    (CORE_ROLES as readonly unknown[]).includes(role)
  );
  const bases: Record<string, string> = {};
  for (const name of ["as", "rs", "app"]) {
    const value = str(context.values[name]);
    if (value) bases[name] = value;
  }
  // The listener named CALLBACK is where the suite's own client listener binds, so the product can register its address before the run.
  const callback = str(context.values["listener.CALLBACK"]);
  if (callback) bases.callback = callback;
  const baseUrl = bases.rs ?? bases.as ?? bases.app;
  if (!baseUrl) {
    throw new Error("the run gave no address for the product: name authorizationServer or resourceServer in `addresses`");
  }
  const run: KitRun = {
    bases,
    multiInstance: answered(declaration, "multi-instance"),
    parameters,
    ...(kit.endingInventoryTest && { endingInventoryTest: kit.endingInventoryTest }),
    secrets: { ...context.env },
    // flip:pages — the owner's signer from identities.owner.signerKey (flip-pages-owner-browser.ts), before the lists are checked.
    ...ownerSignerEntry(parameters, context.env),
  };
  // The closed lists again, before anything is sent: a name outside them is something the suite would silently not do.
  validateKit(run);
  const subject = obj(parameters.subject);
  const ownerToken = secretOf(parameters.identities?.owner?.credential, run.secrets);
  return {
    targetId: str(subject.id) ?? str(obj(declaration.product).name) ?? "kit",
    targetVersion: str(obj(subject.pins).product) ?? str(obj(declaration.product).version) ?? "unpinned",
    baseUrl,
    roles,
    capabilities: capabilitiesOf(declaration, parameters, roles),
    // The cast is the suite's own (the kit's `ingest` route loads it), so the operator seeds nothing.
    streams: [],
    kit: run,
    declaration,
    readRepoFile: repoFileReader(kit.productRoot),
    ...(ownerToken && { ownerToken }),
    ...(parameters.localResourceResolution?.source.trim() && {
      localResourceResolution: { source: parameters.localResourceResolution.source },
    }),
    ...(kit.subject !== undefined && { subject: readSubjectPins(kit.subject) }),
  };
}

const readJson = (variable: string): Json => {
  const path = process.env[variable];
  if (!path) {
    throw new Error(`${variable} is not set: this target is started by the run command's suite executor`);
  }
  return obj(JSON.parse(readFileSync(path, "utf8")));
};

/** The module the `suite` executor names as `--target` when the operator gives none. */
export default function kitTarget(): HttpTargetAdapter {
  const kit = readJson("PDPP_RUN_KIT") as unknown as KitHandoff;
  const context = readJson("PDPP_RUN_CONTEXT");
  return new LifecycleKitTarget(
    kitTargetConfig(kit, { values: obj(context.values), env: obj(context.env) as Record<string, string> })
  );
}

// flip:life
/**
 * The generic target with the lifecycle members the kit's routes give (issue, end, erase a grant); the run gives the rest.
 * flip:pages puts the owner's page tasks in front of them, with a browser of their own opened on first use and closed at
 * teardown.
 */
class LifecycleKitTarget extends HttpTargetAdapter {
  readonly #kit: KitRun | undefined;
  readonly #pages: OwnerPages | undefined;
  #otherOwner: ReturnType<typeof otherOwnerGrantIssuer> | undefined;
  #otherOwnerJourney: AuthorizationJourney | undefined;

  constructor(config: HttpTargetConfig) {
    super(config);
    this.#kit = config.kit;
    // flip:pages
    this.#pages = config.kit && (config.kit.parameters.pages ?? []).length > 0 ? new OwnerPages(config.kit) : undefined;
  }

  /** Two grants under one companion credential, when the kit's own two-detail authorization gives them. */
  get issueSharedGrants(): (() => Promise<PdppResponse | null>) | undefined {
    const tokens = this.families?.tokens;
    return tokens?.companionAuthorization && (() => sharedGrantsReply(tokens));
  }

  get companionBinding(): (() => string | undefined) | undefined {
    return this.families?.tokens?.companionAuthorization?.statedBinding;
  }

  protected override async lifecycleProductMembers(_time: number): Promise<ProductLifecycleMembers> {
    const run = this.#kit;
    const reviewed = run && ownerReviewFromKit({ run });
    const evidence = run && erasureEvidenceFromKit(run, this.queryBase === undefined ? undefined : new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, ""));
    const tokens = this.families?.tokens;
    const recovery = tokens && recoveryFromFamily(tokens);
    // The kit's `introspect` route asks the product about a credential the fixture holds; the answer is the product's.
    const introspection = run?.parameters.routes?.introspect && tokens?.introspect;
    // The owner's browser is the run's one authorization journey, opened on first use.
    const journey = run && (run.parameters.routes?.recoveryReview ? (this.journey ??= AuthorizationJourney.open(run)) : undefined);
    const probe = run && journey && recoveryProbeFromKit({ run, owner: () => journey });
    const otherOwner = run ? await this.otherOwnerIssuer(run) : undefined;
    const product: ProductLifecycleMembers = run
      ? {
          ...lifecycleMembersFromRoutes({
            run,
            issueGrant: (wanted) => this.issueGrant(wanted),
            ...(otherOwner && { issueOtherOwnerGrant: otherOwner.issueOtherOwnerGrant }),
            ...(this.confidentialClient && { confidentialClient: this.confidentialClient }),
            ...this.protocolWhere(run),
            ...(introspection && { introspect: introspection as NonNullable<LifecycleRouteParts["introspect"]> }),
            ...(tokens?.companionAuthorization && { issueShared: () => sharedGrantsReply(tokens) }),
          }),
          ...stagedCodeMembers(this.stageUnredeemed && ((request) => this.stageUnredeemed?.(request) ?? Promise.resolve(null)), run),
          ...(reviewed && { ownerReview: reviewed }),
          ...(evidence && { erasureEvidence: evidence }),
          ...(probe && { recoveryProbe: probe }),
          ...(recovery && { recover: recovery.recover }),
          ...(tokens && ordinaryAuthorizationFromFamily(tokens)),
        }
      : {};
    // flip:pages
    if (this.#pages === undefined || run === undefined) return product;
    const scope = async () => {
      const source = await this.seededSourceIdFor(run);
      const sourceAlias = run.parameters.sourceAliases?.[source] ?? source;
      // The owner's pages name a source by the last part of its address ("conformance-notes"), then the owner's own address.
      return { source, sourceAlias, sourceName: sourceAlias.replace(/\/+$/u, "").split("/").at(-1) ?? sourceAlias };
    };
    return withOwnerPages(product, { pages: this.#pages, scope });
  }

  /**
   * One owner per server (`ownerSubjects: "single"`): a second distinct owner label
   * issues on a second instance of the kit's launcher, seeded with the same cast and read through that run's own
   * journey/members/source — never the primary run's seeded source. Absent (no channel, or the channel cannot
   * start a second instance) the hook is left out, so the lifecycle fixture keeps its existing control stop.
   */
  private async otherOwnerIssuer(run: KitRun): Promise<ReturnType<typeof otherOwnerGrantIssuer> | undefined> {
    if (run.parameters.ownerSubjects !== "single") return undefined;
    if (this.#otherOwner) return this.#otherOwner;
    const channel = caseChannelFromEnv();
    if (channel === undefined || !(await channel.abilities().catch(() => undefined))?.secondInstance) return undefined;
    this.#otherOwner = otherOwnerGrantIssuer({
      channel,
      run,
      prepare: async (secondRun) => {
        const isolation = otherOwnerSetupProblem(run, secondRun);
        if (isolation) {
          throw stop.control(`lifecycleDeployment.issue.secondOwner.${isolation}`,
            isolation === "endpoint" ? "Distinct authorization and resource origins for the second owner's instance"
              : isolation === "callback" ? "The second instance's own allocated callback listener, separate from the first"
                : "A separately provisioned owner subject for the second instance (no subject values recorded)");
        }
        if (this.queryBase === undefined) throw new Error("the product's query base is not known yet, so the second owner's server cannot be seeded");
        const root = secondRun.bases.rs ?? secondRun.bases.as;
        if (root === undefined) throw new Error("the second instance gave no authorization or resource server address");
        const path = new URL(this.queryBase, this.baseUrl).pathname.replace(/\/+$/u, "");
        const queryBase = `${root.replace(/\/+$/u, "")}${path}`;
        const journey = await AuthorizationJourney.open(secondRun);
        try {
          if (!matchesPreregisteredCallback(secondRun, journey.client().redirectUri)) {
            throw stop.control("lifecycleDeployment.issue.secondOwner.callback-bind", "The preregistered client did not bind the second instance's allocated callback listener");
          }
          const session = await atOtherOwnerPageStage("sign-in", () => journey.ownerSession());
          const cast = await seedResourceCast({ queryBase, run: secondRun, session });
          const sourceId = cast.fixture.sourceId;
          const members = kitTargetMembers({
            run: secondRun,
            client: async (name) => clientByName(journey, name, secondRun),
            session: async () => journey.ownerSession(),
            pushedOwner: async () => journey,
            envelopeOwner: async () => journey,
            sourceId: async () => sourceId,
            ...secondOwnerInstancePicker(secondRun, cast.fixture.cast.instances.first),
            // The selection source is seeded on the primary server only; this run issues lifecycle grants.
            selectionSource: async () => undefined,
            grant: async (selection, options) => journey.grant(selection, options),
            queryBase: () => queryBase,
          });
          this.#otherOwnerJourney = journey;
          return async (wanted) => atOtherOwnerPageStage("review", async () => (members.issueGrant ? members.issueGrant(wanted) : null));
        } catch (error) {
          await journey.close().catch(() => undefined);
          throw error;
        }
      },
    });
    return this.#otherOwner;
  }

  /** The authorization server's discovery document and the records base, once the product's query base is known. */
  private protocolWhere(run: KitRun): { readonly protocol?: { readonly metadataUrl: string; readonly queryBase: string } } {
    if (this.queryBase === undefined || run.bases.as === undefined) return {};
    const queryBase = new URL(this.queryBase, this.baseUrl).href.replace(/\/$/u, "");
    return { protocol: { metadataUrl: rfc8414MetadataUrl(run.bases.as) ?? `${run.bases.as.replace(/\/$/u, "")}/.well-known/oauth-authorization-server`, queryBase } };
  }

  // flip:pages
  protected override async afterProductRestart(): Promise<void> {
    try {
      await super.afterProductRestart();
    } finally {
      await this.#pages?.close();
    }
  }

  // flip:pages
  override async teardown(): Promise<void> {
    await this.#otherOwner?.close();
    await this.#otherOwnerJourney?.close().catch(() => undefined);
    await this.#pages?.close();
    await super.teardown();
  }
}
