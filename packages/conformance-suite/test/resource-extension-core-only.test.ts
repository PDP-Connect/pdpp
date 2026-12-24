// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2060 on a deployment that offers no registered-evidence configuration and publishes no extension profile: its own
// answers decide the exact client tombstone (8.L2060c) and the frozen projection and mandatory refusals (8.L2060d).

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { resourceFront } from "./fixtures/resource-front.ts";

const byPrefix = (prefix: string): FamilyCase<"resources"> => {
  const found = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith(prefix));
  assert.ok(found, prefix);
  return found;
};

/** The family as a product's kit supplies it: the Core-only configuration opens itself, the other is refused. */
const coreOnlyOffer = (family: ResourcesFamily): ResourcesFamily => ({
  ...family,
  openExtensionDeployment: (configuration) => {
    if (configuration === "core-only") {
      return Promise.resolve({ family, installedProfiles: [], close: () => Promise.resolve() });
    }
    throw stop.control(
      "openExtensionDeployment.registered-evidence",
      "The deployment implements no extension profile, so it cannot be provisioned with the registered evidence-discovery profile."
    );
  },
});

async function outcome(prefix: string, edit?: (body: string, url: URL) => string) {
  const peer = await startResourceStandIn();
  const front = edit ? await resourceFront(peer, { reply: edit }) : undefined;
  try {
    const family = coreOnlyOffer(front?.family ?? peer);
    const [result] = await runFamilyAssertions(byPrefix(prefix), { families: { resources: family } });
    return result;
  } finally {
    await front?.close();
    await peer.close();
  }
}

const withExtraMember = (body: string, member: string, applies: (row: Record<string, unknown>) => boolean) => {
  const parsed: unknown = JSON.parse(body);
  const edit = (row: unknown) =>
    typeof row === "object" && row !== null && applies(row as Record<string, unknown>)
      ? { ...(row as Record<string, unknown>), [member]: true }
      : row;
  const doc = parsed as Record<string, unknown>;
  return JSON.stringify(Array.isArray(doc.data) ? { ...doc, data: doc.data.map(edit) } : edit(doc));
};

test("8.L2060c passes on a deployment that publishes no extension profile and keeps the exact client tombstone", async () => {
  const result = await outcome("8.L2060c/");
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("8.L2060c fails when the client tombstone carries a member outside Core's shape", async () => {
  const result = await outcome("8.L2060c/", (body, url) =>
    url.searchParams.has("changes_since") ? withExtraMember(body, "profile_hint", (row) => row.deleted === true) : body
  );
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
});

test("8.L2060c is not run when the deployment publishes an extension profile it cannot open", async () => {
  const result = await outcome("8.L2060c/", (body, url) =>
    url.pathname.includes("oauth-protected-resource")
      ? JSON.stringify({ ...(JSON.parse(body) as object), capabilities: { "https://fixture.invalid/profile": true } })
      : body
  );
  assert.equal(result?.outcome, "not-run", JSON.stringify(result));
});
test("Core-only publication needs metadata bound to the assessed resource", async () => {
  const result = await outcome("8.L2060c/", (body, url) =>
    url.pathname.includes("oauth-protected-resource")
      ? JSON.stringify({ ...(JSON.parse(body) as object), resource: "https://unrelated.invalid/resource" })
      : body
  );
  assert.equal(result?.outcome, "not-run", JSON.stringify(result));
});


test("8.L2060d passes on a deployment that publishes no extension profile and holds Core's projection limits", async () => {
  const result = await outcome("8.L2060d/");
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("8.L2060d fails when client stream metadata gains a member outside Core's closed set", async () => {
  const result = await outcome("8.L2060d/", (body) => {
    const doc = JSON.parse(body) as Record<string, unknown>;
    return doc.object === "stream_metadata" ? JSON.stringify({ ...doc, profile_hint: true }) : body;
  });
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
});

/** A server whose kit answers that it implements extensions of its own, and offers no other configuration. */
async function ownOutcome(
  prefix: string,
  published: object | undefined,
  edit: (body: string, url: URL) => string = (body) => body,
  search?: (path: string, peer: ResourcesFamily, url: URL) => object | undefined
) {
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, {
    request: (url) => {
      const found = search?.(url.pathname, peer, url);
      return found && Response.json(found);
    },
    reply: (body, url) =>
      published && url.pathname.includes("oauth-protected-resource")
        ? JSON.stringify({ ...(JSON.parse(body) as object), capabilities: published })
        : edit(body, url),
  });
  try {
    const { openExtensionDeployment: _none, ...rest } = front.family;
    const family = { ...rest, fixture: front.family.fixture, implementsExtensions: true as const } as ResourcesFamily;
    const [result] = await runFamilyAssertions(byPrefix(prefix), { families: { resources: family } });
    return result;
  } finally {
    await front.close();
    await peer.close();
  }
}

const SEARCH = { lexical_retrieval: { supported: true } };

test("a server that publishes extensions of its own is held to Core's shapes and limits by its ordinary answers", async () => {
  for (const prefix of ["8.L2060c/", "8.L2060d/"]) {
    const result = await ownOutcome(prefix, SEARCH);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
  }
});

test("a server that publishes extensions of its own fails when one adds a member Core does not allow", async () => {
  const tombstone = await ownOutcome("8.L2060c/", SEARCH, (body, url) =>
    url.searchParams.has("changes_since") ? withExtraMember(body, "profile_hint", (row) => row.deleted === true) : body
  );
  assert.equal(tombstone?.outcome, "fail", JSON.stringify(tombstone));
  const metadata = await ownOutcome("8.L2060d/", SEARCH, (body) => {
    const doc = JSON.parse(body) as Record<string, unknown>;
    return doc.object === "stream_metadata" ? JSON.stringify({ ...doc, profile_hint: true }) : body;
  });
  assert.equal(metadata?.outcome, "fail", JSON.stringify(metadata));
});

test("a kit that answers it implements extensions is not judged as such when its metadata names none", async () => {
  const result = await ownOutcome("8.L2060c/", undefined);
  assert.equal(result?.outcome, "not-run", JSON.stringify(result));
});

test("8.L2060d accepts the grant's own instance handles and a link in client stream metadata, and no cursor field", async () => {
  const withMembers = (members: object) => (body: string) => {
    const doc = JSON.parse(body) as Record<string, unknown>;
    return doc.object === "stream_metadata" ? JSON.stringify({ ...doc, ...members }) : body;
  };
  const kept = await ownOutcome("8.L2060d/", SEARCH, withMembers({ links: { self: "/v1/streams/notes" }, meta: { warnings: [] } }));
  assert.equal(kept?.outcome, "pass", JSON.stringify(kept));
  const cursor = await ownOutcome("8.L2060d/", SEARCH, withMembers({ cursor_field: "created_at" }));
  assert.equal(cursor?.outcome, "fail", JSON.stringify(cursor));
});

/**
 * A lexical search that answers the granted title with the named records of the primary stream, as
 * spec-ext-lexical-search section 3 shapes them, and any other word with none.
 */
const lexical = (keys: (records: ResourcesFamily["fixture"]["cast"]["records"]) => readonly string[]) => (path: string, peer: ResourcesFamily, url: URL) => {
  if (!path.endsWith("/search")) return undefined;
  const { records, streams, titles } = peer.fixture.cast;
  const found = url.searchParams.get("q") === titles.sharedFirst ? keys(records) : [];
  return {
    object: "list",
    has_more: false,
    data: found.map((record_key) => ({ object: "search_result", stream: streams.primary, record_key, connector_id: "fixture" })),
  };
};
const OTHER = { semantic_retrieval: { supported: true } };

test("S12-extensions-2 passes when the metadata announces the search the server answers, and fails when it does not", async () => {
  const announced = await ownOutcome("S12-extensions-2/", SEARCH, undefined, lexical(({ shared }) => [shared]));
  assert.equal(announced?.outcome, "pass", JSON.stringify(announced));
  const hidden = await ownOutcome("S12-extensions-2/", OTHER, undefined, lexical(({ shared }) => [shared]));
  assert.equal(hidden?.outcome, "fail", JSON.stringify(hidden));
});

test("S12-extensions-2 is not decided when the server answers no optional search", async () => {
  const none = await ownOutcome("S12-extensions-2/", SEARCH);
  assert.notEqual(none?.outcome, "pass", JSON.stringify(none));
  assert.notEqual(none?.outcome, "fail", JSON.stringify(none));
});

test("S12-extensions-1 passes when the search stays inside the grant, and fails when it returns a record outside it", async () => {
  const inside = await ownOutcome("S12-extensions-1/", SEARCH, undefined, lexical(({ shared }) => [shared]));
  assert.equal(inside?.outcome, "pass", JSON.stringify(inside));
  const outside = await ownOutcome("S12-extensions-1/", SEARCH, undefined, lexical(({ shared, blobbed }) => [shared, blobbed]));
  assert.equal(outside?.outcome, "fail", JSON.stringify(outside));
});

type SearchRow = Record<string, unknown>;

/** A search that answers each query with the rows `rows` gives for it: the granted record, unless told otherwise. */
const answering =
  (rows: (q: string, granted: SearchRow, peer: ResourcesFamily) => readonly SearchRow[], suffix = "/search") =>
  (path: string, peer: ResourcesFamily, url: URL) => {
    if (!path.endsWith(suffix)) return undefined;
    const { records, streams, instances } = peer.fixture.cast;
    const granted = {
      object: "search_result",
      stream: streams.primary,
      record_key: records.shared,
      connector_id: "fixture",
      instance_id: instances.first,
      matched_fields: ["title"],
      snippet: { field: "title", text: "Alpha" },
    };
    return { object: "list", has_more: false, data: rows(url.searchParams.get("q") ?? "", granted, peer) };
  };

/** Searches only the granted fields of the granted account: a row for the granted title, none for anything else. */
const honest = (q: string, granted: SearchRow) => (q === "Alpha" ? [granted] : []);

const grantKept = async (search: ReturnType<typeof answering>, published: object = SEARCH) =>
  await ownOutcome("S12-extensions-1/", published, undefined, search);

test("S12-extensions-1 passes a lexical search that keeps to the granted fields and account", async () => {
  const result = await grantKept(answering(honest));
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

const LEAKS: Readonly<Record<string, Parameters<typeof answering>[0]>> = {
  "names a withheld field as matched": (q, granted) => honest(q, { ...granted, matched_fields: ["title", "body"] }),
  "quotes a withheld field": (q, granted) => honest(q, { ...granted, snippet: { field: "body", text: "body of Alpha" } }),
  "carries a withheld field as data": (q, granted) => honest(q, { ...granted, data: { id: "n1", body: "body of Alpha" } }),
  "carries a withheld field on the row": (q, granted) => honest(q, { ...granted, body: "body of Alpha" }),
  "returns the same key of the other account": (q, granted, peer) =>
    honest(q, { ...granted, instance_id: peer.fixture.cast.instances.second }),
  "matches words of a withheld field": (q, granted) => (q === "Alpha" || q.includes("body") ? [granted] : []),
  // The index skips words of one or two letters.
  "searches the other account": (q, granted, peer) => {
    const other = peer.fixture.cast.titles.sharedSecond.toLowerCase().split(" ");
    return q === "Alpha" || q.split(" ").some((word) => word.length > 2 && other.includes(word)) ? [granted] : [];
  },
  "quotes withheld text under a granted field's name": (q, granted) => honest(q, { ...granted, snippet: { field: "title", text: "<em>body</em> of Alpha" } }),
  "quotes withheld text in an excerpt": (q, granted) => honest(q, { ...granted, evidence_excerpts: [{ field: "body", text: "body of Alpha" }] }),
  "nests a record that holds withheld text": (q, granted) => honest(q, { ...granted, record: { body: "body of Alpha" } }),
  "repeats the record for another account it names its own way": (q, granted, peer) =>
    q === "Alpha" ? [granted, { ...granted, instance_id: undefined, connection_id: peer.fixture.cast.instances.second }] : [],
};

for (const [name, rows] of Object.entries(LEAKS)) {
  test(`S12-extensions-1 fails a lexical search that ${name}`, async () => {
    const result = await grantKept(answering(rows));
    assert.equal(result?.outcome, "fail", JSON.stringify(result));
  });
}

test("S12-extensions-1 passes a row that marks its match and names the account and record its own way", async () => {
  const result = await grantKept(
    answering((q, granted) =>
      honest(q, {
        ...granted,
        snippet: { field: "title", text: "<mark>Alpha</mark>" },
        connection_id: "x",
        display_name: "My notes",
        record_url: "/v1/streams/notes/records/n1",
        emitted_at: "2026-01-10T00:00:00Z",
      })
    )
  );
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});

test("S12-extensions-1 fails a semantic search that quotes withheld text", async () => {
  const result = await grantKept(
    answering((_q, granted) => [{ ...granted, matched_fields: [], snippet: { field: "title", text: "body of Alpha" } }], "/search/semantic"),
    OTHER
  );
  assert.equal(result?.outcome, "fail", JSON.stringify(result));
});

test("S12-extensions-1 lets a semantic search answer any query with the granted record", async () => {
  const result = await grantKept(
    answering((_q, granted) => [{ ...granted, matched_fields: [] }], "/search/semantic"),
    OTHER
  );
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
});
