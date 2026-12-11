// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1033: the two records judged from the owner review of a client whose identity the AS verified by domain control.

import assert from "node:assert/strict";
import test from "node:test";
import { domainControlVerdicts } from "../src/tests/authorization-family-review.ts";

const host = "abc-def.trycloudflare.com";
const page = (status: string) => `<main><p>Fixture Reader</p><p>${status}</p></main>`;

test("6.R1033-1-m: a status that names the verified domain passes, and an unqualified verification does not", () => {
  const named = domainControlVerdicts({ host, html: page(`Verified domain: ${host}`), indicator: `Verified domain: ${host}` });
  assert.equal(named["6.R1033-1-m"].outcome, "pass");
  assert.equal(named["6.R1033-2"].outcome, "pass");
  const unqualified = domainControlVerdicts({ host, html: page("Verified app"), indicator: "Verified app" });
  assert.equal(unqualified["6.R1033-1-m"].outcome, "fail");
  assert.equal(unqualified["6.R1033-2"].outcome, "fail");
});

test("6.R1033-2: a domain status that claims review, safety or approval fails; a status that is the approval's words fails", () => {
  for (const claim of [
    `Verified domain: ${host}. Reviewed by us`,
    `Verified domain: ${host} - safe to use`,
    `Verified domain: ${host} (trusted)`,
    `Verified domain: ${host}; its data practices are compliant`,
  ]) {
    const result = domainControlVerdicts({ host, html: page(claim), indicator: claim });
    assert.equal(result["6.R1033-1-m"].outcome, "pass", claim);
    assert.equal(result["6.R1033-2"].outcome, "fail", claim);
  }
  const approval = `Verified domain: ${host}`;
  const same = domainControlVerdicts({ host, html: page(approval), indicator: approval, approvedIndicator: approval });
  assert.equal(same["6.R1033-1-m"].outcome, "fail");
  assert.equal(same["6.R1033-2"].outcome, "fail");
});

test("6.R1033: no status shown is the AS's statement that it presents none; an unread page is unobserved", () => {
  const none = domainControlVerdicts({ host, html: page("Fixture Reader"), indicator: null });
  assert.deepEqual(
    [none["6.R1033-1-m"].outcome, none["6.R1033-2"].outcome],
    ["not-run", "not-run"]
  );
  const unread = domainControlVerdicts({ host, html: undefined, indicator: undefined });
  assert.equal(unread["6.R1033-1-m"].outcome, "not-run");
  const notRendered = domainControlVerdicts({ host, html: page("Fixture Reader"), indicator: `Verified domain: ${host}` });
  assert.equal(notRendered["6.R1033-1-m"].outcome, "fail");
});
