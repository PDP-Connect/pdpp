// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { rfc8414Document } from "../harness/evidence-routes.ts";
import { type PdppResponse, request } from "../harness/http.ts";
import type { IssuancePath, LifecycleDeployment, LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import { publishedBody, publishedCode } from "../harness/published-failure.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notApplicable, notRun } from "../harness/runner.ts";
import type { AssertionEvidence, DeclaredAbsentPath } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { redactCredentials } from "../harness/adapter.ts";
import type { LifecycleScenario } from "./lifecycle-case.ts";
import { capabilityAbsent, object, tokenDecision } from "./lifecycle-case.ts";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const FORM = { "Content-Type": "application/x-www-form-urlencoded" } as const;

interface Measured {
  readonly discovery: AssertionEvidence;
  readonly refusal: AssertionEvidence;
}

/** What the AS's own metadata says it offers on the token endpoint, or undefined when it could not be read. */
async function tokenDiscovery(fixture: LifecycleFixture) {
  const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
  const document = object(metadata.json);
  const endpoint = typeof document.token_endpoint === "string" ? URL.parse(document.token_endpoint) : null;
  const grants = document.grant_types_supported;
  if (metadata.status !== 200 || !endpoint || !Array.isArray(grants) || !grants.every((g) => typeof g === "string")) {
    return undefined;
  }
  return { endpoint, grants: grants as readonly string[], document };
}

/** The token endpoint refuses a grant type the metadata does not list: a decoded OAuth refusal that issued nothing. */
async function deviceCodeRefusal(fixture: LifecycleFixture): Promise<Measured | "offered" | undefined> {
  const found = await tokenDiscovery(fixture);
  if (!found) {
    return undefined;
  }
  if (found.grants.includes(DEVICE_GRANT) || typeof found.document.device_authorization_endpoint === "string") {
    return "offered";
  }
  const reply = await request(fixture.metadataUrl, found.endpoint.href, {
    method: "POST",
    headers: FORM,
    body: new URLSearchParams({ grant_type: DEVICE_GRANT, device_code: "conformance-absent-path-probe" }).toString(),
  });
  const error = object(reply.json).error;
  if (reply.status < 400 || reply.status >= 500 || tokenDecision(reply.status, reply.json) !== "refused" || error !== "unsupported_grant_type") {
    return undefined;
  }
  return {
    discovery: {
      source: fixture.metadataUrl,
      observation: `The AS metadata lists grant types [${found.grants.join(", ")}] and no device authorization endpoint.`,
    },
    refusal: {
      source: `POST ${reply.evidence.request.url}`,
      observation: `A device-code grant request answered HTTP ${reply.status} ${String(error)} and issued no credential.`,
    },
  };
}

/** A code already redeemed cannot be exchanged again: no route delivers a minted token a second time. */
async function redeliveryRefusal(fixture: LifecycleFixture): Promise<Measured | undefined> {
  const found = await tokenDiscovery(fixture);
  const staged = await fixture.stageAuthorizationCode?.();
  if (!(found && staged)) {
    return undefined;
  }
  const first = await staged.attempt();
  if (first.status !== 200 || tokenDecision(first.status, first.body) !== "issued") {
    return undefined;
  }
  const second = await staged.attempt();
  if (second.status < 400 || second.status >= 500 || tokenDecision(second.status, second.body) !== "refused") {
    return undefined;
  }
  return {
    discovery: {
      source: fixture.metadataUrl,
      observation: `The AS metadata lists grant types [${found.grants.join(", ")}]; none delivers a token that was already minted.`,
    },
    refusal: {
      source: `POST ${found.endpoint.href} (second exchange of one authorization code)`,
      observation: `The first exchange issued a credential; the second answered HTTP ${second.status} ${publishedCode(object(second.body).error)} and issued none.`,
    },
  };
}

/**
 * An issuance path the deployment declares absent, now measured: the AS's own metadata does not offer it and the AS
 * refuses a request on it. The declaration alone never makes the path an absent one: with no measured refusal the
 * verdict stays the declared Not applicable, which decides no record whose trigger it does not match. A path the
 * metadata does offer contradicts the declaration and is Not run.
 */
export async function measuredAbsentPath(
  fixture: LifecycleFixture,
  path: Extract<IssuancePath, "device-code" | "token-redelivery">,
  declared: CaseVerdict
): Promise<CaseVerdict> {
  if (declared.outcome !== "not-applicable") {
    return declared;
  }
  const measured = path === "device-code" ? await deviceCodeRefusal(fixture) : await redeliveryRefusal(fixture);
  if (measured === "offered") {
    return notRun(reason.input(INPUT.capability(path), `The deployment declares ${path} absent, but its AS metadata offers it.`));
  }
  if (!measured) {
    return declared;
  }
  const declaredAbsentPath: DeclaredAbsentPath = { path, discovery: measured.discovery, refusal: measured.refusal };
  return notApplicable(declared.detail, {
    ...declared.applicability,
    declaredAbsentPath,
    evidence: [...(declared.applicability.evidence ?? []), measured.discovery, measured.refusal],
  });
}

/**
 * A replica case on a deployment that declares no replica of its authorization history. The case is Not applicable by the
 * declaration, and the absence is carried as a declared absent path: it decides nothing for a record whose Core sentence
 * reads "a restore or failover" (the restore cases decide that), and it never stands as a pass. The AS's own metadata is
 * read for a replica or failover endpoint; one that is advertised contradicts the declaration and the case is Not run.
 * No ordinary request can show that a replica does not exist, so the refusal half names the declaration and the product
 * code it cites, and says so: it is declared, not observable.
 */
export async function replicaAbsent(
  fixture: LifecycleFixture,
  deployment: LifecycleDeployment,
  captured?: PdppResponse
): Promise<CaseVerdict | undefined> {
  if (!capabilityAbsent(deployment, "lifecycle-replica")) {
    return undefined;
  }
  const declared = deployment.capabilities?.["lifecycle-replica"]?.source ?? "";
  const metadata = captured ?? await request(fixture.metadataUrl, fixture.metadataUrl);
  if (metadata.status !== 200) {
    return notRun(
      reason.input(
        INPUT.capability("lifecycle-replica"),
        `A replica is declared absent, but the AS metadata that would show it was not read (HTTP ${metadata.status}).`
      )
    );
  }
  const bound = rfc8414Document(fixture.metadataIssuer, fixture.metadataUrl, {
    status: metadata.status,
    headers: metadata.headers,
    body: metadata.json,
  });
  if (!bound) {
    return notRun(reason.input(INPUT.capability("lifecycle-replica"), "A source-backed replica non-offer needs matching issuer discovery, not an unreadable metadata body."));
  }
  const advertised = Object.entries(bound).find(([key, value]) =>
    /replica|failover/iu.test(`${key} ${typeof value === "string" ? value : ""}`)
  );
  if (advertised) {
    return notRun(
      reason.input(
        INPUT.capability("lifecycle-replica"),
        `A replica is declared absent, but the AS metadata advertises ${advertised[0]}.`
      )
    );
  }
  return capabilityAbsent(deployment, "lifecycle-replica", {
    path: "replica or failover of the authorization history",
    discovery: {
      source: fixture.metadataUrl,
      observation: "The AS metadata document names no replica or failover endpoint.",
    },
    refusal: {
      source: declared,
      observation:
        "Declared, not observable: no ordinary request can show that no replica exists. The deployment declares it keeps none and cites the product code above.",
    },
  });
}

/**
 * A deployment that offers no choice of deletion before a grant ends (Core 1578, "MAY"; Core 2660, an unsupported optional
 * capability is reported as not applicable). Intake refuses a kit that declares this and also has a `grantErase` route
 * that carries the time of the deletion, so the statement and the deletion request the suite sends agree. That no other
 * surface offers the choice is declared, not observable.
 */
export function advanceErasureAbsent(deployment: LifecycleDeployment): CaseVerdict | undefined {
  return capabilityAbsent(deployment, "advance-erasure", {
    path: "deletion chosen before a grant ends",
    discovery: {
      source: "parameters.json / routes.grantErase",
      observation: "The product's own deletion request, as the kit sends it, has no value for the time of the deletion.",
    },
    refusal: {
      source: deployment.capabilities?.["advance-erasure"]?.source ?? "",
      observation:
        "Declared, not observable: no ordinary request can show that no surface offers this choice. The deployment declares it and cites the product code above.",
    },
  });
}

/** The declared absence on a record whose own Core condition is that an advance choice exists. */
export function noAdvanceErasureFor(
  absent: CaseVerdict,
  condition: { readonly coreLine: number; readonly condition: string }
): CaseVerdict {
  return absent.outcome === "not-applicable"
    ? notApplicable(absent.detail, { condition, evidence: absent.applicability.evidence ?? [] })
    : absent;
}

/** A scenario that starts from a deletion chosen in advance; not applicable where the deployment offers no such choice. */
export const fromAdvanceErasure =
  (scenario: LifecycleScenario): LifecycleScenario =>
  async (...inputs) =>
    advanceErasureAbsent(inputs[2]) ?? (await scenario(...inputs));

/**
 * Grant packages declared absent, checked against the AS's own metadata. Core 1987 makes the extended access profile
 * optional and the profile says an AS signals package support by advertising `pdpp_package_disconnect_endpoint` (section
 * 5). Returns `undefined` when no absence is declared, a Not run verdict when the declaration cannot be checked or the
 * metadata advertises the endpoint, and otherwise the declared absent path. Only the discovery is measured, and it shows
 * only that no package disconnect endpoint is advertised. That no package is issued or refreshed is "declared, not
 * observable" (no ordinary request can show it) and names the product code; no verdict may rest on that part.
 */
export async function packagesAbsentPath(
  fixture: LifecycleFixture,
  deployment: LifecycleDeployment,
  /** For P2, require issuer-bound metadata and check any available package request for contradictions. */
  options: { readonly packageReply?: boolean; readonly metadata?: PdppResponse } = {}
): Promise<
  | undefined
  | { readonly stopped: CaseVerdict }
  | { readonly declared: string; readonly metadataUrl: string; readonly packageReply?: AssertionEvidence; readonly path: DeclaredAbsentPath }
> {
  const support = deployment.capabilities?.packages;
  if (!(support?.supported === false && support.source.trim())) {
    return undefined;
  }
  const declared = redactCredentials(support.source.trim());
  const metadata = options.metadata ?? await request(fixture.metadataUrl, fixture.metadataUrl);
  if (metadata.status !== 200) {
    return {
      stopped: notRun(
        reason.input(
          INPUT.capability("packages"),
          `Packages are declared absent (${declared}), but the AS metadata that would show it was not read (HTTP ${metadata.status}).`
        )
      ),
    };
  }
  if (options.packageReply) {
    const bound = rfc8414Document(fixture.metadataIssuer, fixture.metadataUrl, {
      status: metadata.status,
      headers: metadata.headers,
      body: metadata.json,
    });
    if (!bound) {
      return {
        stopped: notRun(reason.input(
          INPUT.capability("packages"),
          `Packages are declared absent (${declared}), but issuer-bound AS metadata did not establish that no package endpoint is offered.`
        )),
      };
    }
  }
  if (typeof object(metadata.json).pdpp_package_disconnect_endpoint === "string") {
    return {
      stopped: notRun(
        reason.input(
          INPUT.capability("packages"),
          `Packages are declared absent (${declared}), but the AS metadata advertises pdpp_package_disconnect_endpoint.`
        )
      ),
    };
  }
  let packageReply: AssertionEvidence | undefined;
  if (options.packageReply) {
    const reply = await fixture.packageRequestReply?.();
    if (reply && (reply.status !== 400 || object(reply.body).error !== "invalid_authorization_details")) {
      return {
        stopped: notRun(
          reason.input(
            INPUT.capability("packages"),
            `Packages are declared absent (${declared}), but the AS answered a package request with HTTP ${reply.status}, not a decoded invalid_authorization_details refusal of the package request.`
          )
        ),
      };
    }
    if (reply) {
      packageReply = {
        source: reply.url,
        observation: `Measured: the AS answered a request for a package (several grant details in one authorization) with HTTP ${reply.status} ${publishedBody("a package response body", reply.body)}.`,
      };
    }
  }
  return {
    declared,
    metadataUrl: fixture.metadataUrl,
    ...(packageReply && { packageReply }),
    path: {
      path: "package disconnect endpoint",
      discovery: {
        source: fixture.metadataUrl,
        observation:
          "Measured: the AS metadata advertises no pdpp_package_disconnect_endpoint, the signal an AS gives for package support (extended access profile, section 5). This shows only that no package disconnect endpoint is offered.",
      },
      refusal: {
        source: declared,
        observation:
          "Declared, not observable: that no package is issued or refreshed. No ordinary request can show it, and a refusal would show only the endpoint above. The deployment declares it and cites the product code; no verdict rests on this part.",
      },
    },
  };
}

/**
 * What the AS itself answers to a request for a package, and what its metadata offers, in words for a Not run reason. Core
 * 1333: an AS with no companion credential that covers several grants must refuse a request with more than one data-access
 * element as `invalid_authorization_details`, so a refusal is the answer such an AS gives. It shows that an authorization
 * request creates no credential that covers several grants. It does not show that the AS issues or refreshes none by
 * another route, so it settles no record whose condition is that such a credential exists: only a signed declaration, or
 * a fixture that issues a package, does.
 */
export async function packageRequestObservation(fixture: LifecycleFixture): Promise<string> {
  const reply = await fixture.packageRequestReply?.();
  let answered = "No answer to a request naming two data-access details was captured.";
  if (reply) {
    const { error } = object(reply.body);
    const refused = reply.status >= 400 && reply.status < 500 && error === "invalid_authorization_details";
    answered = refused
      ? `A request naming two data-access details was refused with HTTP ${reply.status} invalid_authorization_details, the answer Core 1333 requires of an AS with no companion credential.`
      : `A request naming two data-access details was answered HTTP ${reply.status}${typeof error === "string" ? ` ${publishedCode(error)}` : ""}.`;
  }
  const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
  let advertised = `The AS metadata was not read (HTTP ${metadata.status}).`;
  if (metadata.status === 200) {
    advertised =
      typeof object(metadata.json).pdpp_package_disconnect_endpoint === "string"
        ? "The AS metadata advertises pdpp_package_disconnect_endpoint."
        : "The AS metadata advertises no pdpp_package_disconnect_endpoint.";
  }
  return `${answered} ${advertised} That shows how an authorization request is answered; it does not show that the AS issues or refreshes no credential that covers several grants by another route.`;
}
