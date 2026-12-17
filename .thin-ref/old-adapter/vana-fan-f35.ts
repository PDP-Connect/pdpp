// Slice f35 (consent-artifact.ts): three observation adapters for the consent cases.
//
// None of these answers for the product. Each one reads a value the product already returned in this run and
// hands it to the suite in the shape the suite's own contract names:
//   - stageApproval: the review body the product served is the approval artifact (vana-ps-adapter.ts); the
//     requesting client id is the one this adapter itself sent on POST /pdpp/v1/authorize.
//   - issueGrant: the grant is the `grant` member the product's token response carries in authorization_details
//     (Core 7.2). It is read from the token response the client receives, not built from the request.
//   - privacy fixture: the client's pairwise instance handle is read from the product's own introspection of the
//     token this run issued (tokens.ts instance bindings), so the approved instance is compared with that handle.

import type { GrantRequest, IssuedGrant, StagedApproval, TargetAdapter } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import { requireOwnerToken } from "./vana-ps-owner.ts";
import type { PrivacyFixture, VanaPrivacyConfig } from "./vana-ps-privacy.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type StageApproval = NonNullable<TargetAdapter["stageApproval"]>;
type IssueGrant = TargetAdapter["issueGrant"];

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const CONSENT_REVIEW_MODEL = "consent-review-model-v1";

function object(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

/**
 * The approval artifact is the review body the product served, verbatim. The format it is published under is the
 * one the adapter's own review route answers; the requesting client is the id this adapter put on the request.
 */
export function vanaF35StageApproval(
  adapter: { stageApproval: StageApproval },
  defaultClientId: string
): StageApproval {
  // The adapter's own method also takes the client the request is made for (the expiry fixture's short-lived client).
  // The wrapper passes it on; dropping it would send that request as the default client.
  const original = adapter.stageApproval.bind(adapter) as (
    wanted: GrantRequest,
    client?: { readonly clientId: string; readonly redirectUri: string }
  ) => Promise<StagedApproval | null>;
  return async (
    wanted: GrantRequest,
    client?: { readonly clientId: string; readonly redirectUri: string }
  ): Promise<StagedApproval | null> => {
    const staged = await original(wanted, client);
    if (!staged) {
      return null;
    }
    return {
      ...staged,
      requestClientId: client?.clientId ?? defaultClientId,
      ...(staged.approvalArtifact ? { approvalArtifactFormat: CONSENT_REVIEW_MODEL } : {}),
    };
  };
}

/**
 * The grant the client received in the token response. The product sends it under authorization_details with the
 * RAR data-access type, and the token response is what the client gets. Client claims are not inside it (Core 7.2).
 */
export function vanaF35IssueGrant(adapter: { issueGrant: IssueGrant }): IssueGrant {
  const original = adapter.issueGrant.bind(adapter);
  return async (request: GrantRequest): Promise<IssuedGrant | null> => {
    const issued = await original(request);
    if (!issued || issued.rawGrant !== undefined) {
      return issued;
    }
    const details = Array.isArray(object(issued.tokenResponseBody).authorization_details)
      ? (object(issued.tokenResponseBody).authorization_details as unknown[])
      : [];
    const entry = details.map(object).find(({ type }) => type === DATA_ACCESS_TYPE);
    if (!entry || entry.grant === null || typeof entry.grant !== "object") {
      return issued;
    }
    if (issued.tokenRequest === undefined || issued.tokenResponseStatus === undefined) {
      return issued;
    }
    return {
      ...issued,
      rawGrant: entry.grant,
      rawGrantExchange: { request: issued.tokenRequest, status: issued.tokenResponseStatus },
    };
  };
}

/**
 * Map the approved instance to the client's pairwise handle, read from the product's introspection of the token this
 * run issued. Any missing piece leaves the inner fixture unchanged, so the case keeps its own not-run.
 */
export function vanaF35PrivacyFixture(
  config: VanaPrivacyConfig,
  inner: () => Promise<PrivacyFixture | null>,
  http: Fetch = fetch
): () => Promise<PrivacyFixture | null> {
  return async () => {
    const fixture = await inner();
    const successful = fixture?.successful;
    if (!(fixture && successful)) {
      return fixture;
    }
    const token = object(successful.tokenResponse).access_token;
    if (typeof token !== "string") {
      return fixture;
    }
    try {
      const owner = await requireOwnerToken(config.baseUrl, config.ownerBootstrapToken, SELECTION_FIXTURE.source, http);
      const introspected = await http(`${config.baseUrl}/pdpp/v1/introspect`, {
        method: "POST",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
      });
      const bindings = object(await introspected.json().catch(() => undefined)).pdpp_instance_bindings;
      const matches = (Array.isArray(bindings) ? bindings : [])
        .map(object)
        .filter(
          (binding) =>
            binding.stream === successful.approved.stream &&
            binding.rs_instance === successful.approved.instanceId &&
            typeof binding.instance_id === "string"
        );
      const [binding] = matches;
      if (matches.length !== 1 || !binding) {
        return fixture;
      }
      return {
        ...fixture,
        successful: {
          ...successful,
          approved: { ...successful.approved, instanceId: binding.instance_id as string },
        },
      };
    } catch {
      return fixture;
    }
  };
}
