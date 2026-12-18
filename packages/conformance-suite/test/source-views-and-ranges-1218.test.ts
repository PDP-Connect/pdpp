// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a product that publishes owner views from a source-level list, or reads a typed range only from the
// stream's own range declaration, is never shown a view or a range declaration to test, so the cases that need one stay
// not run. The suite derives the source-level list from the stream views it wrote, and declares a range filter over
// each consent-time field it seeds.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sourceViews, withSourceViews } from "../src/harness/kit/source-views.ts";
import { reviewContract3 } from "../src/run/intake-3.ts";
import { DEFAULT_NAMES, resourceData } from "../src/harness/standins/resources-data.ts";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;

describe("the source-level view list", () => {
  const titles = { id: "title", label: "Titles", fields: ["id", "title"] };
  it("lists each view the streams declare once, with its fields", () => {
    const streams = [{ name: "notes", views: [titles] }, { name: "other", views: [{ ...titles, fields: ["id"] }, { id: "short", fields: ["id"] }] }, { name: "plain" }];
    assert.deepEqual(sourceViews(streams), [titles, { id: "short", fields: ["id"] }]);
  });
  it("is left out when no stream declares a view, so a kit's optional member drops", () => {
    const declaration = { source: { id: "s" }, streams: [{ name: "plain" }] };
    assert.equal("views" in withSourceViews(declaration), false);
  });
  it("follows a changed view, because it is read from the streams each time", () => {
    const changed = withSourceViews({ streams: [{ name: "notes", views: [{ ...titles, fields: ["id", "title", "body"] }] }] });
    assert.deepEqual(changed.views, [{ id: "title", label: "Titles", fields: ["id", "title", "body"] }]);
  });
});

describe("a kit that places the source-level list", () => {
  const declaration = read("../examples/adapter-3/server/declaration.json");
  const parameters = read("../examples/adapter-3/server/parameters.json");
  const world = { suitePin: "0".repeat(40), isKitFile: () => true, statementList: new Set<string>(), probesWritten: new Set<string>(), resultSummaryError: () => undefined } as never;
  const withViews = (route: string) => {
    const routes = parameters.routes as Record<string, Json>;
    const body = (routes[route]?.body ?? {}) as Json;
    return { ...parameters, routes: { ...routes, [route]: { ...routes[route], body: { ...body, views: "{declaration.views?}" } } } };
  };
  const refusals = (candidate: Json) => reviewContract3(declaration, candidate, world).refusals.filter((refusal) => refusal.includes("declaration.views"));
  it("passes intake on a declaration route", () => {
    assert.deepEqual(refusals(withViews("declarationSubmit")), []);
  });
  it("is refused on a route that sends no declaration (broken twin)", () => {
    assert.notDeepEqual(refusals(withViews("ingest")), []);
  });
});

describe("the declared range filters", () => {
  const { declared } = resourceData(DEFAULT_NAMES, "https://fixture.invalid/source", "https://fixture.invalid/source");
  it("cover each consent-time stream the suite seeds, so a typed date and date-time range has a declaration to test", () => {
    for (const [stream, field] of [["moments", "at"], ["days", "day"]] as const) {
      const ranges = (declared[stream]?.query as { range_filters?: Record<string, string[]> }).range_filters?.[field];
      assert.ok(ranges?.includes("gte") && ranges.includes("lt"), stream);
    }
  });
  it("declare none for a stream without a time field (broken twin)", () => {
    assert.deepEqual(declared.tags?.query, {});
    assert.deepEqual(declared.folders?.query, {});
  });
});
