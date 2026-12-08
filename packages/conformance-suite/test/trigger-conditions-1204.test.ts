// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

// Each trigger below says when a Core duty applies. A duty reported Not applicable on the wrong
// trigger reads as a pass in a conformance report, so the trigger text is pinned per record.

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const CONTINUOUS_EXCEPTION = /only when at least one covered grant is `continuous`/u;
const record = (id: string) => {
  const found = CORE_RECORDS.find((entry) => entry.id === id);
  assert.ok(found, `${id} is not in the inventory`);
  return found;
};
const trigger = (id: string) => {
  const { trigger: t } = record(id);
  assert.notEqual(t.kind, "unconditional", `${id} must be conditional`);
  return t as Extract<typeof t, { condition: string }>;
};
const sound = (id: string) => assert.deepEqual(requirementRecordProblems(spec, record(id)), [], id);

test("4.7-12 applies when the profile does not define retrieval, access control and integrity binding", () => {
  assert.deepEqual(trigger("4.7-12"), {
    kind: "core-condition",
    coreLine: 447,
    condition: "the profile does not define retrieval, access control, and integrity binding for it",
  });
  sound("4.7-12");
});

test("AS-20 applies to a token response that covers only Core data-access grants, with the continuous exception inside the duty", () => {
  assert.deepEqual(trigger("AS-20"), {
    kind: "core-condition",
    coreLine: 2536,
    condition: "For a token response that covers only Core `data-access` grants",
  });
  assert.match(record("AS-20").text, CONTINUOUS_EXCEPTION);
  sound("AS-20");
});

test("O9a-1 applies while no supported registered profile can yet supply valid processing authority", () => {
  assert.deepEqual(trigger("O9a-1"), {
    kind: "core-condition",
    coreLine: 2707,
    condition:
      "The client cites the learned-parameter exception and a supported registered profile cannot yet supply valid processing authority",
  });
  sound("O9a-1");
  // O9a-2 is the duty that starts once such a profile exists.
  assert.equal(trigger("O9a-2").condition, "A supported registered profile can supply valid processing authority");
});

test("8.L2187a applies to an operation confined to data outside the freshness scope", () => {
  assert.deepEqual(trigger("8.L2187a"), {
    kind: "optional-capability",
    coreLine: 2187,
    capability: "freshness-metadata",
    condition: "An operation confined to data outside this scope",
  });
  sound("8.L2187a");
});

test("coarsening and early release bind a client-token response; the 3600-second floor stays feature-scoped", () => {
  for (const id of ["8.L2195a", "8.10-6"]) {
    assert.deepEqual(
      trigger(id),
      {
        kind: "optional-capability",
        coreLine: 2195,
        capability: "freshness-metadata",
        condition: "In a client-token response",
      },
      id
    );
    sound(id);
  }
  assert.deepEqual(trigger("8.10-5"), {
    kind: "optional-capability",
    coreLine: 2175,
    capability: "freshness-metadata",
    condition: "The RS attaches freshness metadata",
  });
});

test("each signed-URL expiry bound applies under its own Core condition", () => {
  const bound = (condition: string) => ({
    kind: "optional-capability",
    coreLine: 2376,
    capability: "signed-url-blob-delivery",
    condition,
  });
  assert.deepEqual(trigger("8.15-7"), bound("A positive status result was cached"));
  assert.deepEqual(trigger("8.15-8"), bound("If no result was cached"));
  assert.deepEqual(trigger("8.15-9"), bound("the access token or grant expiration when present"));
  for (const id of ["8.15-7", "8.15-8", "8.15-9"]) {
    sound(id);
  }
});

test("S10-revocation-6 applies when a client revokes an access token that no refresh-token family covers", () => {
  assert.deepEqual(trigger("S10-revocation-6"), {
    kind: "optional-capability",
    coreLine: 2777,
    capability: "client-initiated revocation",
    condition: "A client revokes an access token and no refresh-token family covers the token's grants",
  });
  sound("S10-revocation-6");
});

test("recording a revocation disposition keeps one record per duty, each under its own condition", () => {
  const rfc7009 = { kind: "optional-capability", coreLine: 2781, capability: "RFC 7009 token revocation" } as const;
  assert.equal(
    CORE_RECORDS.some((entry) => entry.id === "S10-revocation-12"),
    false
  );
  assert.deepEqual(trigger("S10-revocation-12a"), {
    ...rfc7009,
    condition:
      "The request carries current client authentication, records a disposition, and a grant in its scope had already expired or been revoked",
  });
  assert.deepEqual(trigger("S10-revocation-12b"), {
    ...rfc7009,
    condition:
      "The request carries current client authentication and records a disposition while an instruction already exists for a grant in its scope",
  });
  assert.equal(record("S10-revocation-12a").text, record("S10-revocation-12b").text);
  for (const id of ["S10-revocation-12a", "S10-revocation-12b"]) {
    assert.equal(record(id).level, "must-not", id);
    assert.equal(record(id).role, "authorization-server", id);
    sound(id);
  }
});

// Core 2682 states that case C7 is "Not applicable until a processing permission's defining profile is published and
// supported". The three authorization-server outcomes of that case carry exactly that sentence, so an AS with no
// supported processing permission reports them Not applicable (Core 2660) instead of unverified.
for (const id of ["C7-3", "C7-4", "C7-7"]) {
  test(`${id} applies once a processing permission's defining profile is published and supported`, () => {
    assert.deepEqual(trigger(id), {
      kind: "optional-capability",
      coreLine: 2682,
      condition: "Not applicable until a processing permission's defining profile is published and supported",
      capability: "processing permission",
    });
    assert.ok(spec.includes(trigger(id).condition), `${id} condition is not literal Core text`);
    sound(id);
  });
}

test("AS-37c applies when the AS supports a processing permission, the lead-in of the Core item that holds it", () => {
  assert.deepEqual(trigger("AS-37c"), {
    kind: "optional-capability",
    coreLine: 2553,
    condition: "When it supports a processing permission",
    capability: "it supports a processing permission",
  });
  assert.ok(spec.includes(trigger("AS-37c").condition));
  sound("AS-37c");
});
