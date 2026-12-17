// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Target module for the Vana Personal Server. The suite's CLI accepts a module
// that default-exports a factory (`--target <module path>`); this one builds the
// legacy-hook adapter and attaches the case families the server can supply.
// conformance/run.sh boots the server and Account and runs the suite with it.

import { declaredBuildFrom } from "./vana-ps-declared-build.ts";
import { signedDeclarationsFrom } from "./vana-ps-signed-declarations.ts";
import { subjectFrom } from "./vana-ps-subject.ts";
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApplicabilityDeclarations, TargetAdapter } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import { startLogoHostRecorder } from "./vana-creg3-logo.ts";
import type { VanaPsConfig } from "./vana-ps-adapter.ts";
import { VanaPsAdapter } from "./vana-ps-adapter.ts";
import { vanaResourceObservation } from "./vana-ps-resource-observation.ts";
import { vanaB3Authorization, withB3Authorization } from "./vana-ps-b3.ts";
import { vanaFamiliesWithSetup } from "./vana-ps-families.ts";
import { vanaFanInGrant } from "./vana-fan-f25.ts";
import { vanaDeclareControl } from "./vana-ctlchan-declare.ts";
import { withPublishedDeclaration } from "./vana-fan-f17.ts";
import { parseReadingToken, readAccount } from "../scripts/account-reading.mjs";
import { type AccountReading, vanaInapplicableFor } from "./vana-ps-inapplicable.ts";
import { vanaFieldRefusalFixture, withExcludedBlobs, withProjectionCaptures, withTimeBoundGrant } from "./vana-ps-blobhttp.ts";
import { vanaOperatorHttpFixture } from "./vana-ps-http.ts";
import { vanaFanF03Members, withBoundsSentenceWording } from "./vana-fan-f03.ts";
import { vanaFanF04 } from "./vana-fan-f04.ts";
import { vanaHostedClientIdentity } from "./vana-ps-hosted-identity.ts";
import { vanaF35IssueGrant, vanaF35PrivacyFixture, vanaF35StageApproval } from "./vana-fan-f35.ts";
import { vanaAuthorizationPrivacyFixture, vanaRedirectValidation, vanaResultDelivery } from "./vana-ps-privacy.ts";
import { withPrivacyArchive } from "./vana-ps-privacy-archive.ts";
import { namedOwnerLifecycleLaunch } from "./vana-fan-f05.ts";
import { vanaClockFixtures, vanaLifecycleDeployment } from "./vana-ps-lifecycle.ts";
import { vanaRecordOperatorFixture } from "./vana-ps-operator.ts";
import { withOperatorWholeStore, withReferenceWholeStore } from "./vana-ps-whole-store.ts";
import { OwnerPage, vanaEnvelopeConsentFixture } from "./vana-ps-page.ts";
import { recordKitOpenedSessions } from "./vana-kit-session-ledger.ts";
import { registerOwnerPage, selectGatewayServer, unregisterOwnerPage } from "./vana-account-routes.ts";
import { accountEntry, entryMode } from "./vana-ltrp1.ts";
import { openHostedApps } from "./vana-ps-hosted-apps.ts";
import { vanaAbsenceProbes } from "./vana-absence-probes.ts";
import { vanaPassiveOperatorEvidence } from "./vana-ps-passive.ts";
import {
  vanaResourceReferenceFixture,
  vanaRetainedGrantFixture,
  withOwnerListSort,
} from "./vana-ps-records-fixtures.ts";
import { withClientReferenceLegs } from "./vana-fan-f07.ts";
import { VANA_SEED_SOURCE_ID, vanaSeedFixtures, vanaSeedKit } from "./vana-ps-seed-fixtures.ts";
import { vanaProjectionMeaningFixture, withMinimumRefusal } from "./vana-ps-selection-s4.ts";
import { createRetrievalCanary, withRetrievalCanary } from "./vana-ps-retrieval-canary.ts";
import { vanaDisposableTarget } from "./vana-ps-disposable.ts";
import { attachOtherOwnerServer } from "./vana-ps-colocated-owner.ts";
import { vanaSecondOwnerServer } from "./vana-ps-second-owner.ts";
import { vanaViewHooks } from "./vana-ps-views.ts";
import { vanaW5IntroFixture } from "./vana-w5-intro.ts";
import type { VanaIdentityClients } from "./vana-registry-identity.ts";

const PLACEHOLDER = /^\$\{(?<name>[A-Z][A-Z0-9_]*)\}$/u;

/** Replace each `${NAME}` string with the environment value. A missing value is an error, not an empty string. */
export function resolvePlaceholders(value: unknown, env: NodeJS.ProcessEnv = process.env): unknown {
  if (typeof value === "string") {
    const name = PLACEHOLDER.exec(value)?.groups?.name;
    if (!name) {
      return value;
    }
    const resolved = env[name];
    if (resolved === undefined || resolved === "") {
      throw new Error(`Set ${name} in the environment used to run the suite.`);
    }
    return resolved;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolvePlaceholders(item, env));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolvePlaceholders(item, env)]));
  }
  return value;
}

export function createVanaTarget(configPath: string, env: NodeJS.ProcessEnv = process.env): TargetAdapter {
  const raw = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
  const { _comment: _ignored, pics: _worksheet, ...rest } = raw;
  const registered = resolvePlaceholders(rest, env) as unknown as VanaPsConfig;
  // Under Account entry the cases' apps are client documents on the machine's document host, as real apps are
  // (vana-ps-hosted-apps.ts). Such an app has no operator-configured grant lifetime. The expiry fixture is kept: it
  // names the dedicated client registered with a short lifetime, for the cases whose subject is a grant's expiry.
  const { otherRedirectUri: wantedOtherRedirect } = rest as { otherRedirectUri?: unknown };
  const apps = openHostedApps(env, entryMode(env) === "account", {
    redirectUri: registered.redirectUri,
    ...(typeof wantedOtherRedirect === "string" && wantedOtherRedirect ? { otherRedirectUri: wantedOtherRedirect } : {}),
  });
  const config: VanaPsConfig = apps ? { ...registered, clientId: apps.clientId } : registered;
  const [stream] = config.streams;
  if (!stream) {
    throw new Error("The target configuration declares no stream.");
  }
  // A disposable server is not the one Account is configured for, so the JSON consent routes are told which server
  // the owner means (the header the owner's browser sends); the measured server sends no such header.
  const account =
    env.PDPP_VANA_ACCOUNT_URL && env.PDPP_VANA_ACCOUNT_SESSION
      ? {
          origin: env.PDPP_VANA_ACCOUNT_URL,
          sessionCookie: env.PDPP_VANA_ACCOUNT_SESSION,
          ...(env.PDPP_VANA_DISPOSABLE_INSTANCE ? { personalServerOrigin: config.baseUrl } : {}),
        }
      : undefined;
  const adapter = new VanaPsAdapter({ ...config, ...(account ? { account } : {}) });
  // Account entry: a step that would open the owner's session with the kit's own POST stops as "not run" (the ledger
  // blocks and notes it); a step that needs a grant takes it through Account's page (vana-account-routes.ts).
  if (account && env.PDPP_VANA_PAGE_DIR && accountEntry(env)) {
    recordKitOpenedSessions(join(env.PDPP_VANA_PAGE_DIR, "kit-opened-sessions.jsonl"), { block: true });
  }
  const resourceObservation = vanaResourceObservation(config.baseUrl);
  const { otherClientId: registeredOtherClientId, otherRedirectUri, identityClients } = raw as {
    otherClientId?: unknown;
    otherRedirectUri?: unknown;
    identityClients?: VanaIdentityClients;
  };
  const otherClientId = apps ? apps.otherClientId : registeredOtherClientId;
  // Vana Account as the owner consent surface. Optional: without it the owner steps use the server's own routes.
  const accountOrigin = env.PDPP_VANA_ACCOUNT_URL;
  const accountSession = env.PDPP_VANA_ACCOUNT_SESSION;
  // The owner's page, driven in a headless browser, when the launchers gave the run the owner wallet and Account's checkout.
  const ownerKey = env.PDPP_VANA_OWNER_KEY;
  const checkout = env.PDPP_VANA_ACCOUNT_CHECKOUT;
  const fault = env.PDPP_VANA_PAGE_FAULT;
  // The run's own listener on the logo host a client's logo_uri names: the consent logo case counts requests to it.
  const logoHost = startLogoHostRecorder();
  const page =
    accountOrigin && accountSession && ownerKey && checkout && env.PDPP_VANA_PAGE !== "off"
      ? new OwnerPage({
          accountOrigin,
          checkout,
          ownerKey,
          passThroughOrigins: async () => [await logoHost.origin()],
          personalServerOrigin: config.baseUrl,
          // The Gateway fake lists the measured server unless a disposable server's page says otherwise.
          ...(env.PDPP_VANA_GATEWAY_ORIGINS_FILE && accountEntry(env)
            ? {
                select: () =>
                  selectGatewayServer(
                    env.PDPP_VANA_GATEWAY_ORIGINS_FILE as string,
                    env.PDPP_VANA_DISPOSABLE_INSTANCE ? config.baseUrl : null
                  ),
              }
            : {}),
          sessionCookie: accountSession,
          ...(env.PDPP_VANA_PAGE_DIR ? { artifactDir: env.PDPP_VANA_PAGE_DIR } : {}),
          ...(fault === "strip-held-data" ? { fault } : {}),
        })
      : undefined;
  if (page && accountEntry(env)) {
    adapter.attachOwnerPage(page);
    registerOwnerPage(page);
  }
  // The existing launcher environment names a declaration in its synthetic boot directory.
  // The selection file is a fixed sibling the same launcher wrote, never the product-source file.
  const declarationPath = env.PDPP_VANA_DECLARATION_PATH;
  const readSelectionDeclaration = declarationPath && basename(declarationPath) === "spotify.json"
    ? () => JSON.parse(readFileSync(join(dirname(declarationPath), "conformance-selection.json"), "utf8")) as unknown
    : undefined;
  // The Personal Server build this run pinned (run.sh subject-pins.json), or none.
  const declaredBuild = declaredBuildFrom(env.PDPP_VANA_SUBJECT_PINS);
  // The signed subject run.sh matched to this run's pins (run.sh, --statements-dir), or none.
  const subject = subjectFrom(env.PDPP_VANA_SUBJECT);
  // The three hosted client identities a disposable server was opened for (vana-ps-disposable.ts), as the launcher names them.
  const hostedClients = env.PDPP_VANA_HOSTED_CLIENTS
    ? (JSON.parse(env.PDPP_VANA_HOSTED_CLIENTS) as { valid: string; invalid: string; policyDenied: string })
    : undefined;
  const { families, prepare, renderMembers, selectionFixture } = vanaFamiliesWithSetup({
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    ownerBootstrapToken: config.ownerBootstrapToken,
    purposeCode: config.purposeCode ?? "https://pdpp.dev/purpose/personalization",
    sourceId: config.sourceId,
    stream: { name: stream.name, fields: stream.fields },
    ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
    ...(env.PDPP_VANA_DISPOSABLE_SERVER === "1" && env.PDPP_VANA_DISPOSABLE_INSTANCE
      ? {
          disposable: {
            foreign: {
              sourceId: config.sourceId,
              instance: env.PDPP_VANA_DISPOSABLE_INSTANCE,
              stream: "top_artists",
              recordId: "art_1",
            },
          },
        }
      : {}),
    ...(hostedClients ? { hostedClients } : {}),
    ...(apps ? { lifetimeClientId: registered.clientId } : {}),
    ...(readSelectionDeclaration ? { readSelectionDeclaration } : {}),
    ...(typeof otherClientId === "string" && otherClientId ? { otherClientId } : {}),
    ...(typeof otherRedirectUri === "string" && otherRedirectUri ? { otherRedirectUri } : {}),
    ...(identityClients ? { identityClients } : {}),
    ...(account ? { account } : {}),
    ...(account && env.PDPP_VANA_DISPOSABLE_INSTANCE ? { disposableOwnerPage: true } : {}),
    ...(page ? { page, logoHost } : {}),
    ...(env.PDPP_VANA_PAGE_DIR ? { artifactDir: env.PDPP_VANA_PAGE_DIR } : {}),
  });
  const setup = adapter.setup.bind(adapter);
  // The resources family seeds its fixture through the server's routes once, before any case runs.
  // No applicability declaration: the kit no longer states co-location (the boot file's role manifest) for the suite to
  // accept. It is a fact a person signs (statements/declarations/separated-topology.json); a duty they cannot settle is
  // measured or not run. The server ends grants for security (POST /pdpp/security-endings), so that is measured too.
  const applicability: ApplicabilityDeclarations = {};
  const teardown = adapter.teardown.bind(adapter);
  const clockBoot = env.PDPP_VANA_CLOCK_BOOT;
  const roleManifest = env.PDPP_VANA_ROLE_MANIFEST;
  const clocks = clockBoot && roleManifest &&
    resolve(clockBoot) === resolve(dirname(roleManifest), "pdpp-conformance-clock-boot.mts")
      ? vanaClockFixtures(clockBoot, {
          ...config,
          ...(typeof otherClientId === "string" && otherClientId ? { otherClientId } : {}),
        })
      : undefined;
  // A throwaway server run for a case that needs a different owner's credential (vana-ps-disposable.ts names them):
  // the Personal Server has one owner, so that owner is a second server (vana-ps-second-owner.ts).
  const secondOwnerBoot = env.PDPP_VANA_SECOND_OWNER_BOOT;
  const secondOwner = secondOwnerBoot
    ? vanaSecondOwnerServer({ bootPath: secondOwnerBoot, ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}) })
    : undefined;
  if (secondOwner) {
    attachOtherOwnerServer(families.resources, {
      open: secondOwner.open,
      introspectHere: async (bearer) => (await adapter.coLocatedIntrospect(bearer))?.json,
      ownerHere: () => adapter.ownerToken(),
    });
  }
  const b3Families = withB3Authorization(
    families,
    vanaB3Authorization({
      baseUrl: config.baseUrl,
      ownerBootstrapToken: config.ownerBootstrapToken,
    })
  );
  const clockedFamilies = clocks && b3Families.tokens
    ? {
        ...b3Families,
        tokens: {
          ...b3Families.tokens,
          openOwnerLifecycle: namedOwnerLifecycleLaunch(clocks.openOwner),
          // Core 1718: how a throwaway server of this build stored the credentials it issued, read from outside it.
          capturedLifecycleDuties: async () => {
            const storage = await clocks.inspectCredentialStorage();
            return storage ? { storage } : null;
          },
        },
      }
    : b3Families;
  // Record fixtures the legacy cases ask for, written through the server's normal routes.
  const seedConfig = {
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    ownerBootstrapToken: config.ownerBootstrapToken,
    purposeCode: config.purposeCode ?? "https://pdpp.dev/purpose/personalization",
    redirectUri: config.redirectUri,
  };
  const seed = vanaSeedFixtures(seedConfig);
  const seedKit = vanaSeedKit(seedConfig);
  const httpFixture = vanaOperatorHttpFixture({
    baseUrl: config.baseUrl,
    browserOrigin: accountOrigin,
    retainedGrant: vanaRetainedGrantFixture(seedKit, {
      baseUrl: config.baseUrl,
      operatorToken: config.operatorToken,
    }),
  });
  const purposeCode = config.purposeCode ?? "https://pdpp.dev/purpose/personalization";
  // Records of ordinary requests made once in setup; the suite reads them and sends nothing.
  const recordOperator = vanaRecordOperatorFixture({
    baseUrl: config.baseUrl,
    ownerBootstrapToken: config.ownerBootstrapToken,
  });
  const passive = vanaPassiveOperatorEvidence(
    { baseUrl: config.baseUrl, ownerBootstrapToken: config.ownerBootstrapToken },
    seed,
    recordOperator
  );
  // Absence probes: one ordinary request per optional feature the declaration says is not offered; the suite judges the answers.
  const absence = vanaAbsenceProbes({
    baseUrl: config.baseUrl,
    blobFixture: () => adapter.blobFixture(),
    issueGrant: (request) => adapter.issueGrant(request),
    seed,
  });
  // Privacy captures and the callback and result-delivery traces: the server's own answers to ordinary authorizations.
  const privacy = {
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    ownerBootstrapToken: config.ownerBootstrapToken,
    purposeCode,
    redirectUri: config.redirectUri,
  };
  const redirectValidation = vanaRedirectValidation(privacy);
  const resultDelivery = vanaResultDelivery(privacy);
  const selectionWithTraces: typeof selectionFixture = async () => {
    const fixture = await selectionFixture();
    return fixture && { redirectValidation, resultDelivery, ...fixture };
  };
  const blobhttp = { ...privacy, ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}) };
  const configuredBlobFixture = adapter.blobFixture.bind(adapter);
  // The envelope consent fixture is read from Account's page, so it exists only when the run drives that page.
  const envelope = page
    ? {
        envelopeConsentFixture: vanaEnvelopeConsentFixture({
          baseUrl: config.baseUrl,
          clientId: config.clientId,
          controlStream: SELECTION_FIXTURE.optional,
          http: fetch,
          page,
          purposeCode,
          redirectUri: config.redirectUri,
          restrictedField: "id",
          restrictedStream: SELECTION_FIXTURE.stream,
          sourceId: SELECTION_FIXTURE.source,
        }),
      }
    : {};
  // Vana checks undeclared streams, fields and presets only inside the owner's authenticated review.
  const selectionCapabilitiesArePrivate = {
    source:
      "personal-server-ts packages/core/src/pdpp/public-validation.ts:1-28; packages/core/src/pdpp-http/pdpp-auth.ts:1197-1206",
  };
  const views = vanaViewHooks({
    baseUrl: config.baseUrl,
    declarationPath,
    http: fetch,
    ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
  });
  // Documents for URL-hosted client identities come from the test machine's shared document host when the launch asks.
  const hosted = vanaHostedClientIdentity({
    baseUrl: config.baseUrl,
    ownerToken: () => adapter.ownerToken(),
    purposeCode,
    sourceId: config.sourceId,
    stream: { name: stream.name, fields: stream.fields },
    documentHost: env.PDPP_VANA_CLIENT_DOCUMENT_TUNNEL ? env.PDPP_VANA_CLIENT_DOCUMENT_HOST : undefined,
  });
  // Slice f35: the consent review's format and client id, the grant from the token response, and the client's handle.
  const f35 = {
    stageApproval: vanaF35StageApproval(adapter, config.clientId),
    issueGrant: vanaF35IssueGrant(adapter),
  };
  const target = Object.assign(adapter, {
    ...seed,
    issueMultiInstanceGrant: vanaFanInGrant(seed.issueMultiInstanceGrant),
    ...hosted.members,
    ...vanaFanF03Members({ sourceId: config.sourceId }),
    ...views,
    ...f35,
    ...vanaFanF04(declarationPath),
    projectionMeaningFixture: vanaProjectionMeaningFixture({ baseUrl: config.baseUrl, clientId: config.clientId, ownerBootstrapToken: config.ownerBootstrapToken, redirectUri: config.redirectUri, sourceId: VANA_SEED_SOURCE_ID }),
    resourceReferenceFixture: withReferenceWholeStore(config.baseUrl, withClientReferenceLegs(seedKit, vanaResourceReferenceFixture(seedKit))),
    ...envelope,
    ...renderMembers,
    authorizationPrivacyFixture: withPrivacyArchive(
      vanaF35PrivacyFixture(privacy, vanaAuthorizationPrivacyFixture(privacy)),
      privacy,
      // Object.assign below puts `families` on this same object; the family's eligibility is read at call time.
      () => (adapter as TargetAdapter).families?.authorization?.controls?.setEligibility
    ),
    blobFixture: withExcludedBlobs(configuredBlobFixture),
    fieldRefusalFixture: vanaFieldRefusalFixture(blobhttp),
    controls: vanaDeclareControl({
      baseUrl: config.baseUrl,
      http: fetch,
      operatorToken: config.operatorToken,
      // Object.assign below puts `families` on this same object; the family's eligibility is read at call time.
      setEligibility: () => (adapter as TargetAdapter).families?.authorization?.controls?.setEligibility,
    }),
    selectionCapabilitiesArePrivate,
    separatedIntrospectionFixture: vanaW5IntroFixture(
      {
        baseUrl: config.baseUrl,
        clientId: config.clientId,
        ...(typeof otherClientId === "string" && otherClientId ? { otherClientId } : {}),
        ownerBootstrapToken: config.ownerBootstrapToken,
        purposeCode,
        redirectUri: config.redirectUri,
        sourceId: config.sourceId,
      },
      seedKit
    ),
    absenceProbes: absence.rows,
    applicability,
    declarations: {
      inapplicable: [
        ...vanaInapplicableFor(env.PDPP_VANA_TARGET_PACKAGES_TREE, env.PDPP_VANA_STATIC_ROWS_HOLD, accountReadingFrom(env)),
        // Signed "not offered" declarations, as the tally verifies them; only when run.sh matched the signed subject.
        ...signedDeclarationsFrom(env),
      ],
    },
    ...(secondOwner
      ? {
          foreignSubjectOwnerToken: async () => (await secondOwner.open())?.token ?? null,
          foreignSubjectRecordIds: async (streamName: string) => (await (await secondOwner.open())?.recordIds(streamName)) ?? null,
        }
      : {}),
    teardown: async () => {
      try {
        await secondOwner?.close();
        await clocks?.close();
      } finally {
        try {
          await apps?.close();
          await hosted.close();
        } finally {
          try {
            if (page) unregisterOwnerPage(config.baseUrl);
            await page?.close();
          } finally {
            try {
              await logoHost.close();
            } finally {
              await teardown();
            }
          }
        }
      }
    },
    families: withPublishedDeclaration(clockedFamilies, env),
    ...(subject && { subject }),
    // The suite reads this server's health build once per run and compares it to the run's pinned build.
    answeringBuild: { ...(declaredBuild && { declared: declaredBuild }), healthUrl: `${config.baseUrl}/health` },
    lifecycleDeployment: vanaLifecycleDeployment(clocks?.open, declaredBuild),
    // Cases that publish a declaration run on a separate disposable server, restarted after the publish.
    ...(clocks && clockBoot && config.operatorToken
      ? {
          disposableTarget: vanaDisposableTarget({
            bootPath: clockBoot,
            configPath,
            env,
            operatorToken: config.operatorToken,
            create: createVanaTarget,
          }),
        }
      : {}),
    operatorHttpFixture: withProjectionCaptures(
      // The owner-sort case publishes two revisions, so only the disposable server (which restarts after each) carries it.
      env.PDPP_VANA_DISPOSABLE_SERVER === "1"
        ? withOwnerListSort(httpFixture, seedKit, { baseUrl: config.baseUrl, operatorToken: config.operatorToken })
        : httpFixture,
      blobhttp
    ),
    passiveOperatorEvidence: passive.read,
    recordOperatorFixture: withOperatorWholeStore(config.baseUrl, withTimeBoundGrant(recordOperator, blobhttp)),
    selectionFixture: withRetrievalCanary(
      withBoundsSentenceWording(withMinimumRefusal(selectionWithTraces, { sourceId: config.sourceId })),
      createRetrievalCanary({ baseUrl: config.baseUrl })
    ),
    // The preset the launcher declares on the deployment's source (scripts/vana-target.sh, spotify.json).
    selectionPresetForControl: "basic",
    setup: async () => {
      resourceObservation.clear();
      await prepare();
      const seeded = await setup();
      await passive.capture();
      await absence.capture();
      await resourceObservation.capture();
      return seeded;
    },
  });
  return resourceObservation.attach(target);
}

/** The committed target configuration, beside this directory's src/. */
/**
 * What the run knows about the Account tree it executed: read from the checkout in front of the Personal Server, or, for a
 * join that has no checkout, from `PDPP_VANA_ACCOUNT_READING` ("<commit> holds|stale", scripts/account-reading.mjs). None
 * when the run had no Account in front of the Personal Server.
 */
function accountReadingFrom(env: NodeJS.ProcessEnv): AccountReading | undefined {
  const checkout = env.PDPP_VANA_ACCOUNT_CHECKOUT;
  if (checkout && accountEntry(env)) {
    try {
      const { commit, holds } = readAccount(checkout);
      return { commit, holds };
    } catch {
      return { commit: "unreadable", holds: false };
    }
  }
  return parseReadingToken(env.PDPP_VANA_ACCOUNT_READING) ?? undefined;
}

export const VANA_TARGET_CONFIG = fileURLToPath(new URL("../vana-personal-server.target.json", import.meta.url));

export default function vanaPersonalServer(): TargetAdapter {
  return createVanaTarget(resolve(process.env.PDPP_VANA_CONFIG ?? VANA_TARGET_CONFIG));
}
