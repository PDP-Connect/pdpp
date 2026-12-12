// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderPublisherRecords } from "../scripts/render-publisher-records.ts";
import { PUBLISHER_RECORDS } from "../src/publisher/records.ts";
import { referenceTargets } from "../src/publisher/reference.ts";
import { observeAll } from "../src/publisher/run.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const ROLES = new Set([
  "collection-runtime",
  "profile-publisher",
  "conformance-report-publisher",
  "specification-publisher",
  "registry-maintainer",
  "declaration-publisher",
]);
/** The finding that decides a record, where it carries a different name from the record. */
const FINDING_OF: Readonly<Record<string, readonly string[]>> = {
  "HD-report-1": ["9.4-1"],
  "IR-report-1": ["9.5-1"],
  "7.3-11": ["child-dispatch-1", "child-dispatch-2"],
  "7.8-2": ["live-read", "cached-read", "signed-url"],
  "8.17-2": ["in-scope-projection", "outside-grant-denial"],
};

const observed = observeAll();
const findingsOf = (document: string) =>
  Object.values(observed[document]?.results ?? {}).flatMap(({ findings }) => Object.entries(findings));

test("the 72 publisher and runtime records each end exactly once, and the table is current", () => {
  const ids = PUBLISHER_RECORDS.map(({ id }) => id);
  assert.equal(ids.length, 72);
  assert.equal(new Set(ids).size, 72);
  for (const id of ids) {
    const record = CORE_RECORDS.find((entry) => entry.id === id);
    assert.ok(record, `${id} is a catalog record`);
    assert.ok(ROLES.has(record.role), `${id} belongs to a publisher or runtime role`);
  }
  assert.equal(readFileSync(here("../PUBLISHER-RECORDS.md"), "utf8"), renderPublisherRecords());
});

test("a record that ends as a check is decided by a finding of a reference target, and the twin of it fails", () => {
  for (const { id, ending } of PUBLISHER_RECORDS) {
    if (ending !== "check") {
      continue;
    }
    const names = FINDING_OF[id] ?? [id];
    const conforming = Object.keys(observed).filter((key) => key.endsWith("/conforming"));
    const decided = conforming.filter((key) => findingsOf(key).some(([rule]) => names.includes(rule)));
    assert.ok(decided.length > 0, `${id} is decided on a conforming reference document`);
    for (const key of decided) {
      assert.ok(
        findingsOf(key)
          .filter(([rule]) => names.includes(rule))
          .every(([, status]) => status !== "fail"),
        `${id} does not fail on ${key}`
      );
    }
    const twins = Object.keys(observed).filter(
      (key) =>
        !key.endsWith("/conforming") &&
        findingsOf(key).some(([rule, status]) => names.includes(rule) && status === "fail")
    );
    assert.ok(twins.length > 0, `${id} fails on a twin, so the check can fail`);
  }
});

test("every conforming document breaks no rule and every twin breaks exactly the rules it names", () => {
  for (const [target, documents] of Object.entries(referenceTargets())) {
    for (const [name, { breaks }] of Object.entries(documents)) {
      const failed = findingsOf(`${target}/${name}`)
        .filter(([, status]) => status === "fail")
        .map(([rule]) => rule)
        .sort((a, b) => a.localeCompare(b));
      assert.deepEqual(
        failed,
        [...breaks].sort((a, b) => a.localeCompare(b)),
        `${target}/${name}`
      );
    }
  }
});

test("the pinned expected file is the whole observed result", () => {
  const pinned = JSON.parse(readFileSync(here("../targets/publisher-reference.expected.json"), "utf8"));
  assert.deepEqual(pinned, observed);
});

test("a shareable report cannot show its deployment, so the failure-domain rule reads incomplete there, never pass", () => {
  const rule = findingsOf("report-shareable/conforming").find(([name]) => name === "HD-report-3");
  assert.equal(rule?.[1], "incomplete");
});

test("the profile observation targets stay incomplete: synthetic evidence never reports a deployment pass", () => {
  for (const key of ["profile-7.3-11", "profile-7.8-2", "profile-8.17-2"]) {
    assert.equal(observed[`${key}/conforming`]?.results["profile-publisher-observations"]?.status, "incomplete", key);
  }
});
