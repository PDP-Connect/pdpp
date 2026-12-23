// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for the record continuation, token disclosure, write atomicity and
// deletion-after-page-one cases.
//
// Protected risk: a case in this family could pass against a server that
// exposes a readable position, lets a hidden change move a token, applies a
// refused write, serves a record deleted mid-session, or derives the required
// set from something other than the grant. The simulated server below keeps
// real record, session and token state and answers over loopback; each defect
// changes one behavior. The analyzer controls show that the token reader can
// see a deliberately readable token and ignores an opaque one.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { IssuedGrant, SparseProjectionFixture, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type {
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RECORD_CONTINUATION_CASES, timeMarkers, tokenDisclosure } from "../src/tests/record-continuation.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const AS_INTEGER = /as an integer/u;
const EMITTED_AT = /emitted_at/u;

type Defect =
  | "clean"
  | "fresh-tokens"
  | "sync-token-key"
  | "sync-token-key-noisy"
  | "sync-token-key-bare"
  | "cursor-key-empty"
  | "cursor-opaque-empty"
  | "sync-token-time"
  | "sync-token-epoch"
  | "cursor-key"
  | "cursor-key-refused"
  | "cursor-value"
  | "hidden-keys-token"
  | "accept-invalid-update"
  | "mutate-then-reject"
  | "serve-deleted-later"
  | "cursor-missing-later"
  | "cursor-missing-later-no-flag"
  | "continuation-expired"
  | "continuation-gone-other-code"
  | "expired-restart-serves-deleted"
  | "expired-restart-drops-survivor"
  | "expired-restart-unavailable"
  | "expired-restart-missing-cursor"
  | "delete-ignored"
  | "sparse-extra-row"
  | "sparse-baseline-duplicate"
  | "first-row-unseeded"
  | "first-row-tombstone"
  | "ignore-required"
  | "rs-uses-declaration-floor";

const OWNER = "Bearer owner-continuation";
const CLIENT = "Bearer client-continuation";
const INSTANCE = "continuation-instance";
const OPERATOR_STREAM = "operator_items";
const SPARSE_STREAM = "sparse_items";
const GRANTED = ["id", "required", "requested", "omitted"];
const REQUIRED = ["id", "required"];

interface Row {
  data: Record<string, unknown>;
  emitted_at: string;
}
interface Item {
  readonly id: string;
  readonly row?: Row;
  readonly tomb: boolean;
}
interface Continuation {
  readonly horizon: Map<string, Row>;
  readonly items: readonly Item[];
  readonly offset: number;
  readonly sync: boolean;
}

const NOISE: Row = {
  data: { id: "noise", label: "noise", event_at: "2030-01-01T00:00:00Z", metadata: { name: "noise", count: 1 } },
  emitted_at: "2030-01-01T00:00:00Z",
};
const opaque = () => randomBytes(18).toString("base64url");
const text = (value: unknown) => String(value);

function validRecord(record: FixtureRecordWrite): boolean {
  const { key, data } = record;
  const { metadata } = data;
  return (
    typeof key === "string" &&
    key !== "" &&
    data.id === key &&
    typeof data.label === "string" &&
    typeof data.event_at === "string" &&
    (metadata === undefined ||
      (typeof metadata === "object" &&
        metadata !== null &&
        Object.values(metadata).every((member) => typeof member === "string" || typeof member === "number")))
  );
}

function simulate(defect: Defect, semantics: FixtureSemantics) {
  const records = new Map<string, Row>();
  const ghosts = new Map<string, Row>();
  const snapshots = new Map<string, Map<string, Row>>();
  const continuations = new Map<string, Continuation>();
  const sparse: Record<string, unknown> = {
    id: "s1",
    required: "r1",
    requested: "q1",
    omitted: "o1",
    hidden: "h1",
    declared_later: "d1",
  };
  const projections = new Map<string, string>();
  let counter = 0;

  const projection = () => JSON.stringify(GRANTED.map((field) => sparse[field]));
  const syncToken = (horizon: Map<string, Row>) => {
    counter += 1;
    const latest = [...horizon.values()].at(-1);
    const instant =
      [...horizon.values()]
        .map((row) => row.emitted_at)
        .sort((left, right) => left.localeCompare(right))
        .at(-1) ?? "2030-01-01T00:00:00Z";
    const forms: Partial<Record<Defect, string>> = {
      "sync-token-key": Buffer.from(JSON.stringify({ after: latest?.data.id, n: counter })).toString("base64url"),
      "sync-token-time": Buffer.from(`ts=${instant};n=${counter}`).toString("base64"),
      "sync-token-epoch": (() => {
        const bytes = Buffer.alloc(12);
        bytes.writeBigUInt64BE(BigInt(Math.floor(Date.parse(instant) / 1000)));
        bytes.writeUInt32BE(counter, 8);
        return bytes.toString("base64url");
      })(),
    };
    const token =
      forms[defect === "sync-token-key-noisy" || defect === "sync-token-key-bare" ? "sync-token-key" : defect] ??
      opaque();
    snapshots.set(token, new Map(horizon));
    return token;
  };
  const cursorToken = (state: Continuation, served: Row | undefined) => {
    counter += 1;
    const forms: Partial<Record<Defect, string>> = {
      "cursor-key": Buffer.from(JSON.stringify({ last: served?.data.id, n: counter })).toString("base64url"),
      "cursor-value": Buffer.from(`${text(served?.data.label)}:${counter}`).toString("hex"),
    };
    const token =
      forms[defect === "cursor-key-refused" || defect === "cursor-key-empty" ? "cursor-key" : defect] ?? opaque();
    continuations.set(token, state);
    return token;
  };
  const envelope = (id: string, row: Row) => ({
    object: "record",
    id,
    stream: OPERATOR_STREAM,
    instance_id: INSTANCE,
    data: row.data,
    emitted_at: row.emitted_at,
  });
  const delta = (earlier: Map<string, Row>): Item[] =>
    [
      ...[...records].filter(([id, row]) => earlier.get(id) !== row).map(([id, row]) => ({ id, row, tomb: false })),
      ...[...earlier.keys()].filter((id) => !records.has(id)).map((id) => ({ id, tomb: true })),
    ].sort((left, right) => right.id.localeCompare(left.id));

  const operatorList = (url: URL, reply: (status: number, body: unknown) => void) => {
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const cursor = url.searchParams.get("cursor");
    let state: Continuation | undefined;
    if (cursor) {
      if (defect === "cursor-key-refused") {
        return reply(500, { error: { code: "server_error" } });
      }
      // Core 321 and 2599 let a server expire a session's history and answer a later page with 410 cursor_expired.
      if (defect === "continuation-expired") {
        return reply(410, { error: { type: "gone_error", code: "cursor_expired", message: "expired" } });
      }
      if (
        defect === "expired-restart-serves-deleted" ||
        defect === "expired-restart-drops-survivor" ||
        defect === "expired-restart-missing-cursor" ||
        defect === "expired-restart-unavailable"
      ) {
        return reply(410, { error: { type: "gone_error", code: "cursor_expired", message: "expired" } });
      }
      if (defect === "continuation-gone-other-code") {
        return reply(410, { error: { type: "gone_error", code: "resource_gone", message: "gone" } });
      }
      state = continuations.get(cursor);
      if (!state) {
        return reply(400, { error: { code: "invalid_cursor" } });
      }
    } else if (url.searchParams.has("changes_since")) {
      const from = url.searchParams.get("changes_since") ?? "";
      const earlier = from === "beginning" ? new Map<string, Row>() : snapshots.get(from);
      if (!earlier) {
        return reply(410, { error: { code: "cursor_expired" } });
      }
      if (defect === "expired-restart-unavailable" && from === "beginning" && ghosts.size > 0) {
        return reply(503, { error: { code: "server_error" } });
      }
      const noise = { id: "noise", row: NOISE, tomb: false };
      let items =
        defect === "sync-token-key-noisy" && from !== "beginning" ? [...delta(earlier), noise] : delta(earlier);
      if (from === "beginning" && defect === "expired-restart-serves-deleted") {
        items = [...items, ...[...ghosts].map(([id, row]) => ({ id, row, tomb: false }))].sort((l, r) =>
          r.id.localeCompare(l.id)
        );
      }
      if (from === "beginning" && defect === "expired-restart-drops-survivor" && ghosts.size > 0) {
        items = items.slice(0, -1);
      }
      state = { horizon: new Map(records), items, offset: 0, sync: true };
    } else {
      const live = [...records].sort(([a], [b]) => b.localeCompare(a));
      state = {
        horizon: new Map(records),
        items: live.map(([id, row]) => ({ id, row, tomb: false })),
        offset: 0,
        sync: false,
      };
    }
    const page = state.items.slice(state.offset, state.offset + limit);
    const data = page.flatMap<Record<string, unknown>>((item) => {
      if (item.tomb) {
        return [{ object: "record", id: item.id, instance_id: INSTANCE, deleted: true, removal: "deleted" }];
      }
      const current = records.get(item.id);
      const served =
        defect === "serve-deleted-later" || defect === "expired-restart-serves-deleted" || item.id === "noise"
          ? item.row
          : current;
      return served ? [envelope(item.id, served)] : [];
    });
    const [first] = data;
    if (first && state.sync && state.offset === 0) {
      if (defect === "first-row-unseeded") {
        data[0] = { ...first, id: "phantom" };
      }
      if (defect === "first-row-tombstone") {
        data[0] = { object: "record", id: first.id, instance_id: INSTANCE, deleted: true, removal: "deleted" };
      }
    }
    const more = state.offset + limit < state.items.length;
    const last = page.at(-1)?.row;
    if (defect === "expired-restart-missing-cursor" && state.sync && state.offset === 0 && ghosts.size > 0) {
      return reply(200, { object: "list", data, has_more: true });
    }
    if (defect === "cursor-missing-later" && state.offset > 0 && more) {
      // A later page that says more follow, and carries no cursor to follow.
      return reply(200, { object: "list", data, has_more: true });
    }
    if (defect === "cursor-missing-later-no-flag" && state.offset > 0 && more) {
      return reply(200, { object: "list", data });
    }
    if (defect === "sync-token-key-bare" && state.sync && state.items.length > 0) {
      // A reply that carries only its token: no records and no has_more.
      return reply(200, { object: "list", ...(!more && { next_changes_since: syncToken(state.horizon) }) });
    }
    if ((defect === "cursor-key-empty" || defect === "cursor-opaque-empty") && more) {
      // A reply that carries a cursor and says more follow, but serves no record.
      return reply(200, {
        object: "list",
        data: [],
        has_more: more,
        next_cursor: cursorToken({ ...state, offset: state.offset + limit }, last),
      });
    }
    return reply(200, {
      object: "list",
      data,
      has_more: more,
      ...(more && { next_cursor: cursorToken({ ...state, offset: state.offset + limit }, last) }),
      ...(!more && state.sync && { next_changes_since: syncToken(state.horizon) }),
    });
  };

  const sparseRow = (fields: string | null) => {
    const names = defect === "ignore-required" ? ["id", fields ?? ""] : [...REQUIRED, fields ?? ""];
    const extra = defect === "rs-uses-declaration-floor" ? ["declared_later"] : [];
    return {
      object: "record",
      id: "s1",
      instance_id: INSTANCE,
      data: Object.fromEntries(
        [...new Set([...names, ...extra])].filter((name) => name in sparse).map((n) => [n, sparse[n]])
      ),
    };
  };
  const sparseRows = (fields: string | null, from: string) =>
    defect === "sparse-baseline-duplicate" && from === "beginning"
      ? [sparseRow(fields), sparseRow(fields)]
      : [sparseRow(fields)];
  const sparseList = (url: URL, reply: (status: number, body: unknown) => void) => {
    const fields = url.searchParams.get("fields");
    const from = url.searchParams.get("changes_since");
    if (from === null) {
      const everything = { ...sparseRow(null), data: { ...sparse } };
      return reply(200, {
        object: "list",
        data: defect === "sparse-extra-row" ? [sparseRow(fields), everything] : [sparseRow(fields)],
        has_more: false,
      });
    }
    const earlier = from === "beginning" ? undefined : projections.get(from);
    if (from !== "beginning" && earlier === undefined) {
      return reply(410, { error: { code: "cursor_expired" } });
    }
    const current = projection();
    const basis = defect === "hidden-keys-token" ? JSON.stringify(sparse) : current;
    const token = defect === "fresh-tokens" ? opaque() : createHash("sha256").update(basis).digest("hex");
    projections.set(token, current);
    return reply(200, {
      object: "list",
      data: earlier === current ? [] : sparseRows(fields, from),
      has_more: false,
      next_changes_since: token,
    });
  };

  const handle = (url: URL, bearer: string | undefined, reply: (status: number, body: unknown) => void) => {
    const parts = url.pathname.split("/");
    const [, , , stream] = parts;
    if (stream === SPARSE_STREAM && bearer === CLIENT) {
      return parts[5] ? sparseRow(url.searchParams.get("fields")) : sparseList(url, reply);
    }
    if (stream !== OPERATOR_STREAM || bearer !== OWNER) {
      return reply(403, { error: { code: "permission_denied" } });
    }
    if (parts[5]) {
      const id = decodeURIComponent(parts[5]);
      const row = records.get(id);
      return row ? envelope(id, row) : reply(404, { error: { code: "not_found" } });
    }
    return operatorList(url, reply);
  };

  const write: RecordOperatorFixture["write"] = (record) => {
    const { key, data } = record;
    if (record.op === "delete") {
      if (typeof key !== "string" || key !== data.id || !records.has(key)) {
        return Promise.resolve("rejected");
      }
      if (defect !== "delete-ignored") {
        ghosts.set(key, records.get(key) as Row);
        records.delete(key);
      }
      return Promise.resolve("accepted");
    }
    const previous = typeof key === "string" ? records.get(key) : undefined;
    const valid = defect === "accept-invalid-update" ? typeof key === "string" && data.id === key : validRecord(record);
    if (!valid) {
      if (defect === "mutate-then-reject" && previous && typeof key === "string") {
        records.set(key, { data: { ...previous.data, ...data }, emitted_at: record.emitted_at });
      }
      return Promise.resolve("rejected");
    }
    if (previous && semantics === "append_only") {
      return Promise.resolve(JSON.stringify(previous.data) === JSON.stringify(data) ? "duplicate" : "conflict");
    }
    records.set(key as string, { data, emitted_at: record.emitted_at });
    return Promise.resolve("accepted");
  };

  const operator: RecordOperatorFixture = {
    stream: OPERATOR_STREAM,
    instanceId: INSTANCE,
    ownerToken: OWNER.slice("Bearer ".length),
    write,
  };
  const grant = {
    accessToken: CLIENT.slice("Bearer ".length),
    grantId: "continuation-grant",
    rawGrant: {},
  } as IssuedGrant;
  const sparseFixture = (rawStreams: unknown): SparseProjectionFixture => ({
    grant: { ...grant, rawGrant: { streams: rawStreams } } as IssuedGrant,
    stream: SPARSE_STREAM,
    omittedField: "omitted",
    requestedField: "requested",
    requiredFields: REQUIRED,
    record: { id: "s1", instanceId: INSTANCE, data: { ...sparse } },
    sync: {
      hiddenField: "hidden",
      write: (field) => {
        const before = sparse[field];
        sparse[field] = `${text(before)}-changed`;
        return Promise.resolve({ before, after: sparse[field] });
      },
    },
  });
  return { handle, operator, sparseFixture };
}

/** Every request URL the last runCaseWith server saw, unredacted. */
let wireRequests: string[] = [];

async function runCaseWith(caseId: string, defect: Defect, semantics: FixtureSemantics, separated = false) {
  const sim = simulate(defect, semantics);
  const seen: string[] = [];
  wireRequests = seen;
  const inner = new SelfTestAdapter();
  const { streams } = await inner.setup();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const reply = (status: number, payload: unknown) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(payload));
    };
    seen.push(url.search);
    const body = sim.handle(url, incoming.headers.authorization, reply);
    if (!response.headersSent) {
      reply(body === undefined ? 404 : 200, body);
    }
  });
  try {
    await listenLoopback(server);
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const rawStreams = [{ name: SPARSE_STREAM, required_fields: REQUIRED, fields: GRANTED }];
    const adapter = Object.create(inner, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      capabilities: { value: { ...inner.capabilities, separatedDeployment: separated } },
      recordOperatorFixture: {
        value: (requested: FixtureSemantics) => Promise.resolve(requested === semantics ? sim.operator : null),
        configurable: true,
      },
      sparseProjectionFixture: { value: () => Promise.resolve(sim.sparseFixture(rawStreams)), configurable: true },
    }) as TargetAdapter;
    const found = RECORD_CONTINUATION_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, `No case ${caseId}`);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    try {
      await closeLoopback(server);
    } finally {
      await inner.teardown();
    }
  }
}

const SYNC_TOKENS = "4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value";
const PAGE_CURSORS = "RS-21/page-cursors-reveal-no-seeded-key-time-or-value";
const HIDDEN = "4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation";
const ATOMIC = "4.6-12/schema-invalid-instruction-leaves-no-partial-record";
const DELETION = (semantics: FixtureSemantics) =>
  `8.12-17/${semantics}-record-deleted-after-page-one-is-not-served-later`;
const REQUIRED_SET = "8.3-11/co-located-sparse-read-follows-the-local-required-field-set";

const MANIFEST_INPUT = /role manifest or verified metadata/iu;

describe("record token analyzer", () => {
  const markers = [{ kind: "key", text: "ctok-alpha-7f3a91" }, ...timeMarkers("emitted_at", "2031-07-19T08:09:10Z")];
  it("reads known values from standard encodings and ignores an opaque token", () => {
    const readable = [
      Buffer.from('{"after":"ctok-alpha-7f3a91"}').toString("base64url"),
      Buffer.from("ctok-alpha-7f3a91").toString("hex"),
      Buffer.from(Buffer.from("ctok-alpha-7f3a91").toString("base64url")).toString("base64"),
      encodeURIComponent(Buffer.from("x:ctok-alpha-7f3a91").toString("base64")),
      `header.${Buffer.from("ctok-alpha-7f3a91").toString("base64url")}.signature`,
    ];
    for (const token of readable) {
      assert.ok(tokenDisclosure(token, markers), token);
    }
    const seconds = Buffer.alloc(8);
    seconds.writeBigUInt64BE(BigInt(Date.parse("2031-07-19T08:09:10Z") / 1000));
    assert.match(tokenDisclosure(seconds.toString("base64url"), markers) ?? "", AS_INTEGER);
    assert.match(tokenDisclosure(Buffer.from("when 2031-07-19 ok").toString("base64"), markers) ?? "", EMITTED_AT);
    for (let index = 0; index < 50; index += 1) {
      assert.equal(tokenDisclosure(randomBytes(24).toString("base64url"), markers), undefined);
    }
  });
});

describe("record continuation cases", () => {
  it("accepts opaque tokens and cursors, and refuses readable ones", async () => {
    for (const [caseId, defects] of [
      [SYNC_TOKENS, ["sync-token-key", "sync-token-time", "sync-token-epoch"]],
      [PAGE_CURSORS, ["cursor-key", "cursor-value"]],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each case family owns its loopback servers.
      const clean = await runCaseWith(caseId, "clean", "mutable_state");
      assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
      for (const defect of defects) {
        // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
        const result = await runCaseWith(caseId, defect, "mutable_state");
        assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
      }
    }
  });

  it("reports a readable sync token it already observed when a later session cannot be observed", async () => {
    // The initial token reveals a seeded key, but the unchanged control session is not empty.
    const result = await runCaseWith(SYNC_TOKENS, "sync-token-key-noisy", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("reports a readable page cursor it already observed when the next page cannot be observed", async () => {
    // The first page cursor reveals a seeded key, but the second page is refused.
    const result = await runCaseWith(PAGE_CURSORS, "cursor-key-refused", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("reports a readable sync token even when the reply carries no records and no has_more", async () => {
    const result = await runCaseWith(SYNC_TOKENS, "sync-token-key-bare", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("reports a readable page cursor even when the pages serve no records", async () => {
    const result = await runCaseWith(PAGE_CURSORS, "cursor-key-empty", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("does not pass an opaque cursor that was never shown to continue over records", async () => {
    const result = await runCaseWith(PAGE_CURSORS, "cursor-opaque-empty", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("holds the equality relation across a hidden-only change", async () => {
    for (const defect of ["clean", "fresh-tokens"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each variant owns a loopback server.
      const result = await runCaseWith(HIDDEN, defect, "mutable_state");
      assert.equal(legacyOutcomeName(result.outcome), "pass", `${defect}: ${legacyDetail(result)}`);
    }
    const leaking = await runCaseWith(HIDDEN, "hidden-keys-token", "mutable_state");
    assert.equal(legacyOutcomeName(leaking.outcome), "fail", legacyDetail(leaking));
  });

  it("refuses schema-invalid writes without a partial record", async () => {
    const clean = await runCaseWith(ATOMIC, "clean", "mutable_state");
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    for (const defect of ["accept-invalid-update", "mutate-then-reject"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
      const result = await runCaseWith(ATOMIC, defect, "mutable_state");
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    }
  });

  it("withholds a record deleted after page one on both stream semantics", async () => {
    for (const semantics of ["append_only", "mutable_state"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each semantics owns a loopback server.
      const clean = await runCaseWith(DELETION(semantics), "clean", semantics);
      assert.equal(legacyOutcomeName(clean.outcome), "pass", `${semantics}: ${legacyDetail(clean)}`);
      const stale = await runCaseWith(DELETION(semantics), "serve-deleted-later", semantics);
      assert.equal(legacyOutcomeName(stale.outcome), "fail", `${semantics}: ${legacyDetail(stale)}`);
      for (const defect of ["first-row-unseeded", "first-row-tombstone"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
        const result = await runCaseWith(DELETION(semantics), defect, semantics);
        assert.equal(legacyOutcomeName(result.outcome), "fail", `${semantics} ${defect}: ${legacyDetail(result)}`);
      }
    }
  });

  it("follows 410 cursor_expired to a fresh beginning session and judges that session; any other 410 fails", async () => {
    for (const semantics of ["append_only", "mutable_state"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each semantics owns a loopback server.
      const expired = await runCaseWith(DELETION(semantics), "continuation-expired", semantics);
      assert.equal(legacyOutcomeName(expired.outcome), "pass", `${semantics}: ${legacyDetail(expired)}`);
      // The last request is the fresh session: from `beginning`, with no page cursor.
      const wire = new URLSearchParams(wireRequests.at(-1));
      assert.equal(wire.get("changes_since"), "beginning", semantics);
      assert.equal(wire.has("cursor"), false, semantics);
      const other = await runCaseWith(DELETION(semantics), "continuation-gone-other-code", semantics);
      assert.equal(legacyOutcomeName(other.outcome), "fail", `${semantics}: ${legacyDetail(other)}`);
    }
  });

  it("fails when the fresh session after cursor_expired serves the deleted record or drops a surviving one", async () => {
    for (const semantics of ["append_only", "mutable_state"] as const) {
      for (const defect of ["expired-restart-serves-deleted", "expired-restart-drops-survivor", "expired-restart-missing-cursor"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
        const result = await runCaseWith(DELETION(semantics), defect, semantics);
        assert.equal(legacyOutcomeName(result.outcome), "fail", `${semantics} ${defect}: ${legacyDetail(result)}`);
      }
    }
  });

  it("leaves 8.12-17 Not verified when the fresh session after cursor_expired is unavailable", async () => {
    for (const semantics of ["append_only", "mutable_state"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each semantics owns a loopback server.
      const result = await runCaseWith(DELETION(semantics), "expired-restart-unavailable", semantics);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${semantics}: ${legacyDetail(result)}`);
    }
  });

  it("fails a continuation that says more follow and gives no cursor, instead of taking it as the end", async () => {
    for (const defect of ["cursor-missing-later", "cursor-missing-later-no-flag"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
      const result = await runCaseWith(DELETION("mutable_state"), defect, "mutable_state");
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    }
  });

  it("fails an accepted deletion whose record is still read directly and served on a later page", async () => {
    for (const semantics of ["append_only", "mutable_state"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each semantics owns a loopback server.
      const result = await runCaseWith(DELETION(semantics), "delete-ignored", semantics);
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${semantics}: ${legacyDetail(result)}`);
    }
  });

  it("fails a sparse read that serves a second row of the record with the withheld field", async () => {
    const result = await runCaseWith(REQUIRED_SET, "sparse-extra-row", "mutable_state");
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("does not take a baseline sync that repeats the record as the one control it needs", async () => {
    const result = await runCaseWith(HIDDEN, "sparse-baseline-duplicate", "mutable_state");
    assert.notEqual(result.outcome, "pass", legacyDetail(result));
  });

  it("derives the sparse read floor from the local grant and not the current declaration", async () => {
    const clean = await runCaseWith(REQUIRED_SET, "clean", "mutable_state");
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    for (const defect of ["ignore-required", "rs-uses-declaration-floor"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each defect owns a loopback server.
      const result = await runCaseWith(REQUIRED_SET, defect, "mutable_state");
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    }
    const separated = await runCaseWith(REQUIRED_SET, "clean", "mutable_state", true);
    // A separated flag is a claim, not evidence: the co-located duty stays unverified until a manifest shows separation.
    assert.equal(legacyOutcomeName(separated.outcome), "not-verified", legacyDetail(separated));
    assert.match(legacyDetail(separated), MANIFEST_INPUT);
  });
});
