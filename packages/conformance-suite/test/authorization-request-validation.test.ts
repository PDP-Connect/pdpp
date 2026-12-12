// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Pushed authorization request validation: each Core record the authorization cases now judge is passed by the
// clean stand-in and failed by a seeded defect on the probe that decides it. A probe is one invalid detail, so a
// defect on one probe must fail only the records that probe contradicts.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationFault } from "../src/harness/families/authorization.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { DATE_RANGE, INSTANT_RANGE } from "../src/tests/selection-request-shape.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const caseNamed = (prefix: string) => {
  const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(`${prefix}/`));
  assert.ok(found, prefix);
  return found;
};

/** The stand-in, with the named seeded defect if one is given. */
function standIn(fault?: AuthorizationFault): AuthorizationFamily {
  const family = createAuthorizationStandIn(undefined, { supportsProcessingPermission: false });
  family.fault(fault);
  return family;
}

/**
 * The stand-in, except that a pushed request whose authorization_details match `accepts` is accepted. That is a
 * seeded defect on exactly the probes the predicate names; every other request goes to the stand-in unchanged.
 */
function acceptingProbes(accepts: (details: string) => boolean): AuthorizationFamily {
  const base = standIn();
  return {
    ...base,
    request: async (request: Request) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/par") {
        const details = String((await request.clone().formData()).get("authorization_details") ?? "");
        if (accepts(details)) {
          return Response.json({ request_uri: "urn:synthetic", expires_in: 60 }, { status: 201 });
        }
      }
      return base.request(request);
    },
  };
}

/** Each cited record's outcome, keyed by record id. */
async function outcomes(caseId: string, family: AuthorizationFamily): Promise<Record<string, string>> {
  const results = await runLegacyFamilyAssertions(caseNamed(caseId), { families: { authorization: family } });
  return Object.fromEntries(results.map(({ caseId: id, outcome }) => [id.split("@").at(-1) ?? id, outcome]));
}

/** The one outcome of a case that judges a single record, which its result is keyed by case id alone. */
const FIELDS_ONLY_INPUT = /selection supports only fields/u;
const only = (all: Record<string, string>) => Object.values(all)[0];
const pick = (all: Record<string, string>, ids: readonly string[]) =>
  Object.fromEntries(ids.map((id) => [id, all[id] ?? "absent"]));
const allOf = (ids: readonly string[], outcome: string) => Object.fromEntries(ids.map((id) => [id, outcome]));

const TIME_RECORDS = ["AS-27b", "6.11-14", "6.11-16", "6.11-17", "6.R1202-1"] as const;
const PERMISSION_RECORDS = ["AS-14a", "6.8-1", "6.8-2"] as const;
const DETAIL_RECORDS = ["8.4-3"] as const;
const UNKNOWN_MEMBER_RECORDS = ["6.6-5", "6.6-6"] as const;
const PURPOSE_RECORDS = ["AS-6a", "6.R1090-4", "6.R1090-6", "SA-1", "SA-1b"] as const;
const DESCRIPTION_RECORDS = ["AS-6b", "6.R1090-5a", "6.R1090-5b"] as const;

test("the clean stand-in passes every time-bound record", async () => {
  const out = await outcomes("AS-27b", standIn());
  assert.deepEqual(pick(out, TIME_RECORDS), allOf(TIME_RECORDS, "pass"), JSON.stringify(out));
});

test("the clean stand-in passes the processing-permission records", async () => {
  const out = await outcomes("AS-14a", standIn());
  assert.deepEqual(pick(out, PERMISSION_RECORDS), allOf(PERMISSION_RECORDS, "pass"), JSON.stringify(out));
});

test("the clean stand-in passes the unknown-type and unknown-member records", async () => {
  const detail = await outcomes("AS-1", standIn());
  assert.deepEqual(pick(detail, DETAIL_RECORDS), allOf(DETAIL_RECORDS, "pass"), JSON.stringify(detail));
  const members = await outcomes("6.6-6", standIn());
  assert.deepEqual(
    pick(members, UNKNOWN_MEMBER_RECORDS),
    allOf(UNKNOWN_MEMBER_RECORDS, "pass"),
    JSON.stringify(members)
  );
});

test("the clean stand-in passes the purpose-code records, including the description refusal", async () => {
  const out = await outcomes("AS-6a", standIn());
  assert.deepEqual(
    pick(out, [...PURPOSE_RECORDS, ...DESCRIPTION_RECORDS]),
    {
      ...allOf(PURPOSE_RECORDS, "pass"),
      ...allOf(DESCRIPTION_RECORDS, "pass"),
    },
    JSON.stringify(out)
  );
});

test("a seeded defect that stores any time_range fails each time-bound record its own grammar decides", async () => {
  const out = await outcomes("AS-27b", standIn("AS-27b"));
  for (const id of ["AS-27b", "6.11-16", "6.11-17"]) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
  }
  // 6.R1202-1 (probes 2 and 4) and 6.11-14 (probe 7) rest on probes only the declaration makes invalid. The fault takes them
  // into owner review, and the review refuses the approval. Since 6d809476ac a probe accepted into review is judged by that
  // review, which shows no violation, so they stay Not verified; the defects below that accept them fail each one.
  for (const id of ["6.R1202-1", "6.11-14"]) {
    assert.equal(out[id], "not-verified", `${id}: ${JSON.stringify(out)}`);
  }
});

test("a seeded defect that accepts a bound of the wrong type for its field fails 6.R1202-1", async () => {
  const wrongType = (details: string) => {
    const stream = JSON.parse(details)[0]?.streams?.[0];
    const range = JSON.stringify(stream?.time_range);
    return (
      (stream?.name === SELECTION_FIXTURE.stream && range === JSON.stringify(INSTANT_RANGE)) ||
      (stream?.name === SELECTION_FIXTURE.dateTime && range === JSON.stringify(DATE_RANGE))
    );
  };
  const out = await outcomes("AS-27b", acceptingProbes(wrongType));
  assert.equal(out["6.R1202-1"], "fail", JSON.stringify(out));
  // Probe 7 (a time_range on the stream with no consent field) is not accepted, so 6.11-14 still passes.
  assert.equal(out["6.11-14"], "pass", JSON.stringify(out));
});

test("a seeded defect that accepts only the time_range with no bound fails 6.11-16 and 6.11-17 alone", async () => {
  const out = await outcomes(
    "AS-27b",
    acceptingProbes((details) => details.includes('"time_range":{}'))
  );
  assert.equal(out["6.11-16"], "fail", JSON.stringify(out));
  assert.equal(out["6.11-17"], "fail", JSON.stringify(out));
  assert.equal(out["AS-27b"], "fail", JSON.stringify(out));
  // The other time-bound records each rest on probes this defect does not accept.
  assert.equal(out["6.R1202-1"], "pass", JSON.stringify(out));
  assert.equal(out["6.11-14"], "pass", JSON.stringify(out));
});

test("a seeded defect that accepts a time_range on the stream with no consent field fails 6.11-14 alone", async () => {
  const out = await outcomes(
    "AS-27b",
    acceptingProbes(
      (details) => details.includes(`"name":"${SELECTION_FIXTURE.optional}"`) && details.includes("time_range")
    )
  );
  assert.equal(out["6.11-14"], "fail", JSON.stringify(out));
  assert.equal(out["6.11-16"], "pass", JSON.stringify(out));
  assert.equal(out["6.R1202-1"], "pass", JSON.stringify(out));
});

test("a seeded defect that ignores a malformed or unsupported permission fails 6.8-1 and 6.8-2", async () => {
  const out = await outcomes("AS-14a", standIn("AS-14a"));
  for (const id of ["AS-14a", "6.8-1", "6.8-2"]) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
  }
});

test("a seeded defect that accepts an unknown detail type fails 8.4-3", async () => {
  const out = await outcomes("AS-1", standIn("AS-1"));
  assert.equal(out["8.4-3"], "fail", JSON.stringify(out));
});

test("a seeded defect that ignores an unknown detail member fails 6.6-5 and 6.6-6", async () => {
  const out = await outcomes("6.6-6", standIn("6.6-6"));
  for (const id of UNKNOWN_MEMBER_RECORDS) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
  }
});

test("a complete purpose refusal without a policy witness leaves the purpose records unverified", async () => {
  const out = await outcomes("AS-6a", standIn("AS-6a"));
  for (const id of ["AS-6a", "6.R1090-6", "SA-1", "SA-1b"]) {
    assert.equal(out[id], "not-verified", `${id}: ${JSON.stringify(out)}`);
  }
});

test("a seeded defect that accepts a purpose without its description fails the description records", async () => {
  const out = await outcomes(
    "AS-6a",
    acceptingProbes(
      (details) =>
        details.includes('"purpose_code":"https://client.conformance.invalid/purposes/reading-list"') &&
        !details.includes("purpose_description")
    )
  );
  for (const id of DESCRIPTION_RECORDS) {
    assert.equal(out[id], "fail", `${id}: ${JSON.stringify(out)}`);
  }
  // Accepting the descriptionless request leaves the complete purpose, which the same case accepts, passing.
  assert.equal(out["AS-6a"], "pass", JSON.stringify(out));
  assert.equal(out["6.R1090-6"], "pass", JSON.stringify(out));
});

// Core 5.3-7: a request that uses a parameter the stream's declaration does not support, or a time_range on a stream
// with no consent_time_field, is refused. Each half has its own valid control.
test("the clean stand-in passes 5.3-7, and a target without the declaration control is Not verified naming it", async () => {
  const out = await outcomes("5.3-7", standIn());
  assert.equal(only(out), "pass", JSON.stringify(out));

  const base = standIn();
  const { declareFieldsOnlySelection: _control, ...controls } = base.controls ?? {};
  const [result] = await runLegacyFamilyAssertions(caseNamed("5.3-7"), {
    families: { authorization: { ...base, controls: { ...controls } } },
  });
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
  assert.match(JSON.stringify(result), FIELDS_ONLY_INPUT);
});

test("a seeded defect that accepts an unsupported selection parameter fails 5.3-7 and no sibling record", async () => {
  const out = await outcomes("5.3-7", standIn("5.3-7"));
  assert.equal(only(out), "fail", JSON.stringify(out));
  // The time-bound case reads the same stand-in: its records are unaffected by a defect on `resources`.
  const siblings = await outcomes("AS-27b", standIn("5.3-7"));
  assert.deepEqual(pick(siblings, TIME_RECORDS), allOf(TIME_RECORDS, "pass"), JSON.stringify(siblings));
});

test("a server that accepts a time_range on the stream with no consent field fails 5.3-7", async () => {
  const out = await outcomes(
    "5.3-7",
    acceptingProbes(
      (details) => details.includes(`"name":"${SELECTION_FIXTURE.optional}"`) && details.includes("time_range")
    )
  );
  assert.equal(only(out), "fail", JSON.stringify(out));
});
