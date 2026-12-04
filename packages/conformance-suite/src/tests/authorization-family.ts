// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssessedAssertion } from "../report/result.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "./authorization-family-admission.ts";
import { AUTHORIZATION_GRANT_CASES } from "./authorization-family-grants.ts";
import { AUTHORIZATION_REVIEW_CASES } from "./authorization-family-review.ts";
import {
  accepted,
  defineAuthorizationCase,
  discovery,
  oauth,
  observed,
  plain,
  publicRefusal,
  reviewFrom,
  selection,
  shapeCase,
} from "./authorization-family-support.ts";
import { DATE_RANGE, INSTANT_RANGE, PURPOSE_DESCRIPTION } from "./selection-request-shape.ts";

import { LEAP_SECOND_RANGE } from "./selection-resolution.ts";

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
  defineAuthorizationCase("AS-6", "extension-purpose", 2519, async (family) => {
    const client = await oauth(family);
    const complete = [selection({ purpose_code: externalPurpose, purpose_description: PURPOSE_DESCRIPTION })];
    const allowed = await accepted(await client.push(complete));
    const review = allowed ? await reviewFrom(family, await client.direct(complete)) : undefined;
    const missing = await publicRefusal(await client.push([selection({ purpose_code: externalPurpose })]));
    const blank = await publicRefusal(
      await client.push([
        selection({
          purpose_code: externalPurpose,
          purpose_description: " ",
        }),
      ])
    );
    return observed(
      "Pushed requests and final review for a purpose outside Appendix A",
      allowed && missing && blank && review?.shown?.purposeDescription === PURPOSE_DESCRIPTION,
      "The complete purpose reaches owner review with its exact description; omitted or blank descriptions are refused.",
      "The AS rejected or misrepresented a complete purpose, or accepted a purpose without its required description."
    );
  }),
  defineAuthorizationCase("AS-14", "closed-processing-permissions", 2527, async (family) => {
    const metadata = await discovery(family);
    const supported = metadata.pdpp_processing_permissions_supported;
    const client = await oauth(family);
    const control = await accepted(await client.push([selection({ processing_permissions: [] })]));
    const refused = await Promise.all(
      [
        [processing],
        [processing, processing],
        ["https://conformance.invalid/processing/unregistered"],
        ["relative"],
        [55],
        processing,
        null,
      ].map(async (processing_permissions) => publicRefusal(await client.push([selection({ processing_permissions })])))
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
    [timed(DATE_RANGE), timed(INSTANT_RANGE, instant), timed(LEAP_SECOND_RANGE, instant)],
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
  ...AUTHORIZATION_REVIEW_CASES,
  ...AUTHORIZATION_GRANT_CASES,
  ...AUTHORIZATION_ADMISSION_CASES,
];

/** Evidence slots outside an in-process calibration scope. Include these in a broader assessment. */
export const AUTHORIZATION_EVIDENCE_GAPS = [
  {
    id: "AS-36",
    coreLine: 1154,
    suffix: "registered-permission-approval",
    condition: "The AS supports a processing permission.",
    missingInput: "A published, registered defining profile and an AS that implements its complete contract.",
  },
  {
    id: "AS-37",
    coreLine: 1486,
    suffix: "processing-authority-separate-from-read",
    condition: "The AS supports a processing permission.",
    missingInput:
      "A registered profile with a processing authority exchange and independent read-window, expiry and revocation observations.",
  },
  {
    id: "AS-38",
    coreLine: 1164,
    suffix: "operator-training-use",
    condition: null,
    missingInput: "A reviewed operator data-use inventory and authorization evidence for any training on owner data.",
  },
  {
    id: "AS-48",
    coreLine: 944,
    suffix: "deployment-retrieval-evidence",
    condition: "The AS retrieves declarations over the network.",
    missingInput: "A deployment capture binding TLS, DNS policy and each independently observed socket connection.",
  },
  {
    id: "AS-52",
    coreLine: 1234,
    suffix: "authenticated-noninteractive-authorization",
    condition: "The AS supports noninteractive authorization.",
    missingInput: "A supported noninteractive flow with a valid owner session and a matched eligible control.",
  },
  {
    id: "AS-54",
    coreLine: 1236,
    suffix: "deployment-timing-equivalence",
    condition: null,
    missingInput:
      "Repeated, interleaved timing measurements on the deployment across every supported entry point and protected-state variant.",
  },
  {
    id: "AS-24",
    coreLine: 1421,
    suffix: "companion-grants-remain-separate",
    condition: "A supported companion binding covers several grants with a single credential.",
    missingInput: "A deployment with a supported companion binding and captured multi-grant issuance and enforcement.",
  },
  {
    id: "AS-13",
    coreLine: 2526,
    suffix: "client-view-query-refusal",
    condition: null,
    missingInput: "A Resource Server read exercising a client-token query-time view against a valid frozen grant.",
  },
  {
    id: "5.10-3",
    coreLine: 938,
    suffix: "independent-publisher-trust",
    condition: null,
    missingInput: "A reviewed record of the AS's accepted publisher bindings and authority decisions.",
  },
].map(
  ({ id, coreLine, suffix, condition, missingInput }): AssessedAssertion => ({
    caseId: `${id}/authorization-family-${suffix}`,
    requirement: {
      id,
      role: "authorization-server",
      coreLine,
      evidenceMethod: id === "AS-38" || id === "5.10-3" ? "signed-statement" : "passive",
      level: id.startsWith("AS-") ? "section9-item" : "must",
      trigger: condition === null ? { kind: "unconditional" } : { kind: "core-condition", coreLine, condition },
    },
    outcome: "not-verified",
    missingInput,
  })
);
