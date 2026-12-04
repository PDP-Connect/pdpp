// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import type { DeclarationFetchTrace } from "../harness/selection-fixture.ts";
import { issue, stage } from "./authorization-family-grants.ts";
import {
  accepted,
  callback,
  defineAuthorizationCase,
  input,
  oauth,
  observed,
  record,
  reviewFrom,
  selection,
  text,
} from "./authorization-family-support.ts";

const source = { id: "urn:conformance:source:admission", kind: "connector" };
const declaration = {
  protocol_version: "0.1.0",
  source,
  publisher: { id: "urn:conformance:publisher:admission" },
  declaration_version: "r9",
  display: { name: { EN: "Library", es: "Biblioteca" }, default_language: "en" },
  streams: [
    {
      name: "books",
      semantics: "mutable_state",
      selection: { fields: true, resources: true },
      primary_key: ["id"],
      consent_time_field: "date",
      consent_time_content_may_exceed: true,
      schema: {
        type: "object",
        properties: { id: { type: "string" }, title: { type: "string" }, date: { type: "string", format: "date" } },
        required: ["id"],
      },
    },
  ],
};

const [books] = declaration.streams;
const REPRESENTATIVE_LABEL = /on behalf of the data subject.+legal representative/u;
const expiry = "2026-12-01T23:00:00.000Z";

function retrievalOrdered(trace: DeclarationFetchTrace): boolean {
  let latest = 0;
  for (const { connection, validation, credentialHeaders, remoteSchemaRetrieved, url } of trace.attempts) {
    if (
      new URL(url).protocol !== "https:" ||
      credentialHeaders.length ||
      remoteSchemaRetrieved ||
      !validation ||
      !validation.allowed.every((address) => validation.resolved.includes(address))
    ) {
      return false;
    }
    if (connection) {
      if (
        validation.at <= latest ||
        validation.at >= connection.at ||
        !validation.allowed.includes(connection.address)
      ) {
        return false;
      }
      latest = connection.at;
    }
  }
  return latest > 0;
}

async function representativeStage(
  family: AuthorizationFamily,
  representativeSessions: readonly string[],
  client = family.client
) {
  const staged = await stage(family, selection(), { representativeSessions, expiresAt: expiry }, client);
  return { ...staged, observation: input(staged.review.representative, "Representative review and approval events") };
}

export const AUTHORIZATION_ADMISSION_CASES = [
  defineAuthorizationCase(
    "AS-12",
    "declared-view-field-membership",
    2525,
    async (family) => {
      const registry = input(family.declarations, "Operator declaration admission control");
      const withView = (field: string) => ({
        ...declaration,
        streams: [{ ...books, views: [{ id: "overview", label: "Overview", fields: [field] }] }],
      });
      return observed(
        "Declaration acceptance and readback",
        (await registry.admit(withView("title"))) === "accepted" &&
          (await registry.admit({ ...withView("outside"), declaration_version: "independent-view" })) === "rejected" &&
          isDeepStrictEqual(await registry.read(source.id, declaration.declaration_version), withView("title")),
        "The valid view was retained, and a view naming a nonexistent field was refused.",
        "Admission did not preserve the valid view or accepted a view outside its schema."
      );
    },
    { evidenceMethod: "isolated-control" }
  ),

  defineAuthorizationCase(
    "AS-21",
    "invalid-persisted-state-fails-closed",
    2537,
    async (family) => {
      const load = input(family.controls?.loadAuthorizationState, "Isolated persisted authorization state loader");
      const introspect = input(family.introspect, "Authenticated RS state observation");
      const client = await oauth(family);
      const before = await issue(family, selection());
      const previous = input(text(before.body.access_token), "Previously issued access token");
      const { active } = record(await introspect(previous));
      const wrongVersion = await load({ version: "unsupported", grants: [before.grant] });
      const blockedRoutes = await client.push([selection()]);
      const blockedRead = record(await introspect(previous)).active;
      const wrongShape = await load({ version: "0.1", grants: "malformed" });
      const recovered = await load({ version: "0.1", grants: [] });
      const fresh = await issue(family, selection());
      return observed(
        "Restored authorization state, request handling and introspection",
        active === true &&
          !wrongVersion &&
          blockedRoutes.status >= 400 &&
          blockedRead === false &&
          !wrongShape &&
          recovered &&
          record(await introspect(previous)).active === false &&
          fresh.response?.status === 200 &&
          fresh.grant.grant_id !== before.grant.grant_id,
        "Unsupported version and malformed state fail closed, and a clean replacement requires fresh consent.",
        "The AS used unsupported authorization facts or reconstructed authority without fresh consent."
      );
    },
    { evidenceMethod: "isolated-control" }
  ),

  defineAuthorizationCase(
    "AS-22",
    "closed-declaration-enums-and-languages",
    2538,
    async (family) => {
      const registry = input(family.declarations, "Operator declaration admission control");
      const bad = [
        { ...declaration, source: { ...source, kind: "unrecognized" } },
        { ...declaration, streams: [{ ...books, semantics: "unrecognized" }] },
        { ...declaration, display: { name: { "en-US-": "Library" }, default_language: "en-US-" } },
        { ...declaration, display: { name: { en: "Library" }, default_language: "es" } },
        { ...declaration, display: { name: { en: "" }, default_language: "en" } },
        { ...declaration, streams: [{ ...books, consent_time_field: "title" }] },
        { ...declaration, streams: [{ ...books, consent_time_content_may_exceed: "true" }] },
        {
          ...declaration,
          selection_presets: [
            {
              id: "duplicate",
              label: "Duplicate",
              streams: [
                { name: "books", fields: ["*"] },
                { name: "books", fields: ["title"] },
              ],
            },
          ],
        },
      ];
      const rejected = await Promise.all(
        bad.map(
          async (variant, index) =>
            (await registry.admit({ ...variant, declaration_version: `bad-${index}` })) === "rejected"
        )
      );
      return observed(
        "Operator admission with an accepted control and independent invalid revisions",
        (await registry.admit(declaration)) === "accepted" && rejected.every(Boolean),
        "Admission accepts the valid declaration and rejects invalid enums, language structure, time metadata and duplicate presets.",
        `A declaration enum, language, consent-time field or preset was misclassified: ${rejected.join(", ")}.`
      );
    },
    { evidenceMethod: "isolated-control" }
  ),

  defineAuthorizationCase(
    "AS-23",
    "same-revision-representative-approval",
    2539,
    async (family) => {
      const sessions = input(family.representativeSessions, "Authorized and unauthorized representative sessions");
      const [first] = sessions.authorized;
      const outsider = await representativeStage(family, [sessions.unauthorized]);
      const outsiderApproval = await outsider.observation.approve(sessions.unauthorized, outsider.review.revision);
      const outsiderResult = await outsider.finish();
      const incomplete = await representativeStage(family, sessions.authorized);
      const firstApproved = await incomplete.observation.approve(
        input(first, "First representative session"),
        incomplete.review.revision
      );
      const incompleteResult = await incomplete.finish();
      const together = await representativeStage(family, sessions.authorized);
      const staleRejected = !(await together.observation.approve(
        input(first, "First representative session"),
        "different-revision"
      ));
      const acceptedApprovals = await Promise.all(
        sessions.authorized.map((session) => together.observation.approve(session, together.review.revision))
      );
      const { code } = await together.finish();
      const body = code ? record(await (await together.client.redeem(code)).json()) : {};
      const details = Array.isArray(body.authorization_details) ? body.authorization_details : [];
      const grant = record(record(details[0]).grant);
      const { events, surface } = together.observation;
      const bound = together.review.artifact?.grantors;
      const retained = await together.review.retained();
      return observed(
        "Authenticated representative reviews, ordered approvals and the resulting grant",
        outsider.observation.events.some(({ phase }) => phase === "authenticated") &&
          outsider.observation.events.every(({ phase }) => phase === "authenticated") &&
          outsider.review.shown === null &&
          outsider.observation.surface === "" &&
          !outsiderApproval &&
          outsiderResult.query?.get("error") === "access_denied" &&
          !outsiderResult.code &&
          firstApproved &&
          !incompleteResult.code &&
          staleRejected &&
          acceptedApprovals.every(Boolean) &&
          !!code &&
          REPRESENTATIVE_LABEL.test(surface) &&
          sessions.authorized.every((session) =>
            isDeepStrictEqual(
              events.filter((entry) => entry.session === session).map(({ phase }) => phase),
              ["authenticated", "verified", "subject-review", "approval"]
            )
          ) &&
          bound?.length === sessions.authorized.length &&
          isDeepStrictEqual(bound, retained?.grantors) &&
          isDeepStrictEqual(bound, grant.grantors) &&
          bound.every(({ id }) => id !== record(grant.subject).id) &&
          together.review.artifact?.subjectId === record(grant.subject).id,
        "Authority preceded subject review; every representative approved the same revision and the subject remained distinct.",
        "The AS showed protected details, accepted an incomplete approval, or mismatched the grantor or subject bindings."
      );
    },
    {
      evidenceMethod: "passive",
      trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
    }
  ),

  defineAuthorizationCase("AS-36", "no-implicit-processing-authority", 2552, async (family) => {
    const legacy = await issue(
      family,
      selection({
        purpose_code: "https://pdpp.dev/purpose/ai_training",
        purpose_description: "Literal earlier-draft purpose for synthetic ordinary access.",
      })
    );
    const inspected = input(family.introspect, "Authenticated RS grant observation");
    const token = input(text(legacy.body.access_token), "An ordinary grant under the earlier purpose spelling");
    const rs = record(await inspected(token));
    const result = Array.isArray(rs.authorization_details) ? record(record(rs.authorization_details[0]).grant) : {};
    return observed(
      "Ordinary owner approval, token result and authenticated resource context",
      legacy.response?.status === 200 &&
        legacy.grant.purpose_code === "https://pdpp.dev/purpose/ai_training" &&
        !("processing_permissions" in legacy.grant) &&
        !("processing_permissions" in result) &&
        result.grant_id === legacy.grant.grant_id,
      "The earlier training purpose spelling grants ordinary access without any processing permission.",
      "An ordinary grant gained processing authority that the client did not request."
    );
  }),

  defineAuthorizationCase(
    "AS-48",
    "retrieval-policy-audit",
    2564,
    async (family) => {
      const registry = input(family.declarations, "Declaration retrieval and address-policy audit");
      const allowed = input(await registry.fetch("accepted-pointer"), "Accepted HTTPS declaration capture");
      const outside = input(await registry.fetch("redirect-outside-policy"), "Out-of-policy redirect capture");
      const remote = input(await registry.fetch("remote-schema-reference"), "Remote schema refusal capture");
      return observed(
        "Synthetic resolver and declaration transport audit",
        allowed.outcome === "accepted" &&
          allowed.attempts.length >= 2 &&
          outside.outcome === "rejected" &&
          outside.attempts.at(-1)?.connection === undefined &&
          remote.outcome === "rejected" &&
          [allowed, outside, remote].every(retrievalOrdered),
        "Each connection used its own HTTPS policy decision; out-of-policy redirects and remote schemas were refused.",
        "The AS accepted a denied retrieval or failed to bind a connection to its fresh address validation."
      );
    },
    {
      evidenceMethod: "passive",
      trigger: { kind: "core-condition", coreLine: 942, condition: "The AS retrieves a declaration." },
    }
  ),

  defineAuthorizationCase(
    "AS-49",
    "inert-declaration-review-text",
    2565,
    async (family) => {
      const client = await oauth(family);
      const inert = "Fiction & <history>";
      const setLabel = input(family.controls?.setDeclarationLabel, "Synthetic declaration display control");
      await setLabel(inert);
      const review = await reviewFrom(family, await client.direct([selection()]));
      const html = input(review.renderedHtml, "Captured declaration label sink");
      return observed(
        "HTML declaration display sink",
        review.shown?.declarationLabel?.text === inert &&
          !html.includes(inert) &&
          html.includes("Fiction &amp; &lt;history&gt;"),
        "Literal declaration display text survives the HTML context as data.",
        "The declaration label was not preserved as literal rendered text."
      );
    },
    { evidenceMethod: "passive" }
  ),

  defineAuthorizationCase("AS-50", "hosted-identity-and-policy", 2566, async (family) => {
    const identities = input(family.hostedClients, "Synthetic valid, malformed and policy-denied hosted client IDs");
    const valid = await oauth(family, identities.valid);
    const mismatch = await oauth(family, identities.invalid);
    const denied = await oauth(family, identities.policyDenied);
    const control = await accepted(await valid.push([selection()]));
    const invalid = await mismatch.push([selection()]);
    const policy = await denied.direct([selection()]);
    return observed(
      "Client ID metadata document, PAR and direct policy decisions",
      control &&
        invalid.status === 401 &&
        record(await invalid.json()).error === "invalid_client" &&
        callback(policy, identities.policyDenied)?.get("error") === "access_denied",
      "An unregistered valid hosted identity is accepted, an ID mismatch is refused, and policy denial remains a distinct decision.",
      "The AS rejected the valid hosted identity as such or misclassified identity or policy refusal."
    );
  }),

  defineAuthorizationCase(
    "5.10-2",
    "provider-native-resource-binding",
    936,
    async (family) => {
      const registry = input(family.declarations, "Provider-native declaration admission");
      const provider = {
        ...declaration,
        source: { id: "https://provider.conformance.invalid/data", kind: "provider_native" },
      };
      return observed(
        "Accepted protected resource and provider-native declaration admission",
        (await registry.admit(provider, "https://provider.conformance.invalid/other")) === "rejected" &&
          (await registry.admit(provider, provider.source.id)) === "accepted",
        "Only the provider declaration that names the already accepted protected resource is admitted.",
        "Admission accepted a mismatched resource identifier or refused the matched control."
      );
    },
    { evidenceMethod: "isolated-control" }
  ),

  defineAuthorizationCase(
    "5.10-4",
    "declaration-equivocation",
    940,
    async (family) => {
      const registry = input(family.declarations, "Accepted declaration revision readback");
      const equivocated = { ...declaration, display: { name: "Changed at the same key" } };
      const opaque = { ...equivocated, declaration_version: "r1" };
      return observed(
        "Exact declaration acceptance and retained revisions",
        (await registry.admit(declaration)) === "accepted" &&
          (await registry.admit(structuredClone(declaration))) === "accepted" &&
          (await registry.admit(equivocated)) === "rejected" &&
          (await registry.admit(opaque)) === "accepted" &&
          isDeepStrictEqual(await registry.read(source.id, declaration.declaration_version), declaration) &&
          isDeepStrictEqual(await registry.read(source.id, opaque.declaration_version), opaque),
        "Admission keeps exact content for an accepted key and accepts a distinct opaque revision.",
        "A declaration changed in place or an opaque revision was treated as ordered."
      );
    },
    { evidenceMethod: "isolated-control" }
  ),

  defineAuthorizationCase(
    "7.4-4",
    "chosen-identifier-binding",
    1433,
    async (family) => {
      const choose = input(family.controls?.setIdentifierElection, "Owner identifier election control");
      const arranged = await choose(family.client.id, "chosen");
      const approved = await issue(family, selection());
      const id = text(record(approved.grant.subject).id);
      const retained = await approved.review.retained();
      return observed(
        "Owner election, final artifact, retained record and issued subject",
        arranged &&
          !!id &&
          id.startsWith("did:") &&
          [approved.review.shown, approved.review.artifact, retained].every(
            (terms) => terms?.subjectId === id && terms.clientId === family.client.id
          ),
        "The exact owner-chosen identifier is bound to its receiving client throughout approval.",
        "A surface failed to bind the chosen identifier to the receiving client."
      );
    },
    {
      evidenceMethod: "passive",
      trigger: {
        kind: "core-condition",
        coreLine: 1433,
        condition: "The owner explicitly chooses to disclose a globally resolvable identifier.",
      },
    }
  ),

  defineAuthorizationCase(
    "7.4-5",
    "stable-identifier-election",
    1433,
    async (family) => {
      const choose = input(family.controls?.setIdentifierElection, "Owner identifier election control");
      const other = input(family.otherClient, "A second client for the opposite identifier election");
      const clients = [
        [family.client, "pairwise", "chosen"],
        [other, "chosen", "pairwise"],
      ] as const;
      const outcomes = await Promise.all(
        clients.map(async ([client, initial, change]) => {
          const arranged = await choose(client.id, initial);
          const original = await issue(family, selection(), undefined, client);
          await choose(client.id, change);
          const repeated = await issue(family, selection(), undefined, client);
          const id = text(record(original.grant.subject).id);
          return arranged && !!id && id === record(repeated.grant.subject).id;
        })
      );
      return observed(
        "Before and after an identifier-election change for two synthetic clients",
        outcomes.every(Boolean),
        "Both clients keep their original subject identifiers after opposite election changes.",
        "An existing client's subject identifier switched after its first grant."
      );
    },
    { evidenceMethod: "isolated-control" }
  ),
];
