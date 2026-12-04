// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY, object } from "../harness/client-selection.ts";
import type { AuthorizationFamily, AuthorizationFault } from "../harness/families/authorization.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { DATE_RANGE, INSTANT_RANGE, PURPOSE_CODE, PURPOSE_DESCRIPTION } from "./selection-request-shape.ts";

export const plain = { name: FIXTURE.stream, fields: [FIXTURE.minimum] };

export function selection(changes: Detail = {}): Detail {
  return {
    type: DATA_ACCESS,
    source: { id: FIXTURE.source },
    purpose_code: PURPOSE_CODE,
    access_mode: "single_use",
    streams: [plain],
    ...changes,
  };
}

export function defineAuthorizationCase(
  id: AuthorizationFault,
  slug: string,
  coreLine: number,
  run: FamilyCase<"authorization">["run"],
  options?: {
    readonly evidenceMethod?: RequirementRecord["evidenceMethod"];
    readonly trigger?: RequirementRecord["trigger"];
  }
): FamilyCase<"authorization"> {
  return {
    caseId: `${id}/authorization-family-${slug}`,
    family: "authorization",
    requirement: {
      id,
      role: "authorization-server",
      coreLine,
      level: id.startsWith("AS-") ? "section9-item" : "must",
      evidenceMethod: options?.evidenceMethod ?? "exchange",
      trigger: options?.trigger ?? { kind: "unconditional" },
    },
    run,
  };
}

export function observed(source: string, matches: boolean, success: string, failure: string): AssertionOutcome {
  return matches
    ? { outcome: "pass", evidence: [{ source, observation: success }] }
    : { outcome: "fail", detail: failure, evidence: [{ source, observation: failure }] };
}

export const record = (value: unknown): Detail => object(value) ?? {};

export async function discovery(family: AuthorizationFamily) {
  const response = await family.request(new Request(family.metadataUrl));
  if (response.status !== 200) {
    throw new MissingFamilyInput("Authorization Server metadata response");
  }
  return record(await response.json());
}

export async function oauth(family: AuthorizationFamily, client = family.client) {
  const metadata = await discovery(family);
  function endpoint(name: string) {
    const address = metadata[name];
    if (typeof address !== "string") {
      throw new MissingFamilyInput(`RFC 8414 ${name}`);
    }
    return new URL(address);
  }
  return {
    push(details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) {
      const verifier = randomBytes(32).toString("base64url");
      const params = new URLSearchParams({
        client_id: client.id,
        redirect_uri: client.redirectUri,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        state: "synthetic-authorization-state",
        authorization_details: JSON.stringify(details),
        ...changes,
      });
      return family.request(
        new Request(endpoint("pushed_authorization_request_endpoint"), {
          method: "POST",
          body: params,
          redirect: "manual",
        })
      );
    },
  };
}

export async function accepted(response: Response): Promise<boolean> {
  if (response.status !== 201) {
    return false;
  }
  const { request_uri: handle, expires_in: lifetime } = record(await response.json());
  return typeof handle === "string" && handle.length > 0 && typeof lifetime === "number" && lifetime > 0;
}

export async function publicRefusal(response: Response): Promise<boolean> {
  return response.status === 400 && record(await response.json()).error === "invalid_authorization_details";
}

function shapeCase(
  id: AuthorizationFault,
  slug: string,
  coreLine: number,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[]
) {
  return defineAuthorizationCase(id, slug, coreLine, async (family) => {
    const client = await oauth(family);
    const positive = await Promise.all(controls.map(async (value) => accepted(await client.push(value))));
    const negative = await Promise.all(invalid.map(async (value) => publicRefusal(await client.push(value))));
    return observed(
      "OAuth pushed authorization requests",
      positive.every(Boolean) && negative.every(Boolean),
      `Accepted ${positive.length} valid selections and classified ${negative.length} invalid selections.`,
      `Unexpected PAR decisions. Valid accepted: ${positive.join(", ")}. Invalid classified: ${negative.join(", ")}.`
    );
  });
}

const ordinary = [selection()];
const preset = [selection({ streams: undefined, selection_preset: "basic" })];
const timed = (time_range: unknown, stream: Detail = plain) => [selection({ streams: [{ ...stream, time_range }] })];
const instant = { name: FIXTURE.dateTime, fields: [FIXTURE.instantField] };
const externalPurpose = "https://client.conformance.invalid/purposes/reading-list";
const resource = { ...plain, resources: ["synthetic-record"] };
const processing = "https://pdpp.dev/processing/ai_training";

export const AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  shapeCase(
    "AS-1",
    "rar-envelope",
    2514,
    [ordinary],
    [[...ordinary, { type: "https://client.conformance.invalid/unknown-type" }]]
  ),
  shapeCase(
    "AS-2",
    "public-capabilities",
    2515,
    [ordinary, preset],
    [
      [selection({ streams: [{ ...plain, name: "undeclared" }] })],
      [selection({ streams: [{ ...plain, fields: ["undeclared"] }] })],
      [selection({ streams: undefined, selection_preset: "undeclared" })],
    ]
  ),
  shapeCase(
    "AS-5",
    "one-selection-form",
    2518,
    [ordinary, preset],
    [
      [selection({ selection_preset: "basic" })],
      [selection({ streams: undefined })],
      [selection({ streams: [{ name: FIXTURE.stream }] })],
      [selection({ streams: [{ ...plain, fields: [] }] })],
    ]
  ),
  shapeCase(
    "AS-6",
    "extension-purpose",
    2519,
    [[selection({ purpose_code: externalPurpose, purpose_description: PURPOSE_DESCRIPTION })]],
    [
      [selection({ purpose_code: externalPurpose })],
      [selection({ purpose_code: externalPurpose, purpose_description: " " })],
    ]
  ),
  defineAuthorizationCase("AS-14", "closed-processing-permissions", 2527, async (family) => {
    const metadata = await discovery(family);
    const supported = metadata.pdpp_processing_permissions_supported;
    const client = await oauth(family);
    const control = await accepted(await client.push([selection({ processing_permissions: [] })]));
    const refused = await Promise.all(
      [[processing], [processing, processing], [55], processing, null].map(async (processing_permissions) =>
        publicRefusal(await client.push([selection({ processing_permissions })]))
      )
    );
    return observed(
      "RFC 8414 metadata and pushed requests",
      Array.isArray(supported) && supported.length === 0 && control && refused.every(Boolean),
      "The empty advertised set and request pass. Unsupported, repeated and malformed permissions are refused.",
      "The AS advertised authority beyond the fixture's empty inventory, refused ordinary access, or accepted a bad permission."
    );
  }),
  shapeCase(
    "AS-27",
    "typed-time-bounds",
    2543,
    [timed(DATE_RANGE), timed(INSTANT_RANGE, instant)],
    [
      timed({}),
      timed({ since: "2026-02-29" }),
      timed(INSTANT_RANGE),
      timed({ since: DATE_RANGE.until, until: DATE_RANGE.since }),
      timed(DATE_RANGE, instant),
      timed({ since: "2026-01-01T25:00:00Z" }, instant),
      timed({ since: INSTANT_RANGE.until, until: INSTANT_RANGE.since }, instant),
    ]
  ),
  defineAuthorizationCase("AS-33", "detail-metadata", 2549, async (family) => {
    const { authorization_details_types_supported: types } = await discovery(family);
    const client = await oauth(family);
    const recovery = await accepted(await client.push([{ type: LIFECYCLE_RECOVERY, grant_ids: ["synthetic-grant"] }]));
    const unknown = await publicRefusal(
      await client.push([{ type: "https://client.conformance.invalid/unregistered" }])
    );
    const extra = await publicRefusal(
      await client.push([{ type: LIFECYCLE_RECOVERY, grant_ids: ["synthetic-grant"], misplaced: true }])
    );
    return observed(
      "RFC 8414 metadata and pushed requests",
      Array.isArray(types) &&
        types.includes(DATA_ACCESS) &&
        types.includes(LIFECYCLE_RECOVERY) &&
        recovery &&
        unknown &&
        extra,
      "Advertises both Core types, accepts recovery request syntax, and rejects unknown types.",
      "The advertised Core types or the corresponding request validation did not match."
    );
  }),
  shapeCase("6.6-6", "closed-detail-members", 1099, [ordinary], [[selection({ fixture_unknown: true })]]),
  shapeCase(
    "6.11-4",
    "sole-field-wildcard",
    1188,
    [[selection({ streams: [{ ...plain, fields: ["*"] }] })]],
    [
      [selection({ streams: [{ ...plain, fields: ["*", FIXTURE.minimum] }] })],
      [selection({ streams: [{ ...plain, fields: ["*", "*"] }] })],
    ]
  ),
  shapeCase(
    "6.11-5",
    "resource-single-instance",
    1190,
    [[selection({ streams: [resource] })]],
    [[selection({ streams: [{ ...resource, instance_ids: ["handle-a", "handle-b"] }] })]]
  ),
];
