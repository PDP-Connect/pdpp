// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's narrowing on the product's own consent page, from the kit's page tasks alone. The case says what the owner
// chose (streams to drop, fields to keep, a time bound); the kit's `narrow` task says which control carries each, with
// `check`, `uncheck`, `text` and a repeat over the case's lists; the suite plays it and the page's own state is what the
// product receives.
//
// Protected risk: a consent page that offers narrowing is reported as not offering it ("A page task for this owner
// choice, which the product's page tasks do not offer") because the suite could not play the choice, so every record that
// needs a narrowed grant stays not run; or a task that narrows a different set than the case chose is played as if it
// narrowed the chosen one.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import { controlValue, expandCommands, type PageCommand, type PageTask, playOwner, runCommands } from "../src/harness/browser/owner-pages.ts";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { declaresNotOffered } from "../src/targets/http-target.ts";
import { isUnplayable, planOwnerPageChoice } from "../src/harness/families/owner-page-choice.ts";
import { reviewContract3 } from "../src/run/intake-3.ts";
import { browserInstalled } from "./fixtures/kit-stand-in.ts";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";

type Json = Record<string, unknown>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;

const DECLARED = { fixture_stream: ["id", "title", "secret"] };
const declared = (stream: string) => (DECLARED as Record<string, string[]>)[stream];
const OFFERED = new Set(["narrow", "set-expiry", "set-language"]);

describe("the owner's choice, planned for the page tasks", () => {
  it("does not take an empty list of accounts as a plain approval (broken twin: it was dropped)", () => {
    const plan = planOwnerPageChoice({ streams: { fixture_stream: { instanceIds: [] } } }, new Set(["narrow"]), declared);
    assert.ok(plan !== undefined, "the empty pick list reaches the plan as a choice");
  });

  it("drops a stream, keeps the chosen fields, clears the declared fields the owner did not keep, and sets a bound", () => {
    const plan = planOwnerPageChoice(
      { streams: { fixture_stream: { fields: ["id", "title"], timeRange: { since: "2026-03-01" } }, optional_stream: null } },
      OFFERED,
      declared
    );
    assert.ok(plan && !isUnplayable(plan));
    assert.equal(plan.decision, "narrow");
    assert.deepEqual(plan.choice.values, { "decision.dropStream": "optional_stream" });
    assert.deepEqual(plan.choice.lists["decision.dropStreams"], [{ stream: "optional_stream" }]);
    assert.deepEqual(plan.choice.lists["decision.keepFields"], [{ stream: "fixture_stream", field: "id" }, { stream: "fixture_stream", field: "title" }]);
    assert.deepEqual(plan.choice.lists["decision.dropFields"], [{ stream: "fixture_stream", field: "secret" }]);
    assert.deepEqual(plan.choice.lists["decision.timeBounds"], [{ stream: "fixture_stream", bound: "since", value: "2026-03-01" }]);
  });

  it("names the control the page tasks lack, and the choice it cannot take with another", () => {
    const none = planOwnerPageChoice({ language: "en-GB" }, new Set(["narrow"]), declared);
    assert.ok(none && isUnplayable(none));
    assert.equal(none.control, "owner-review.set-language");
    const both = planOwnerPageChoice({ language: "en-GB", expiresAt: "2027-01-01T00:00:00Z" }, OFFERED, declared);
    assert.ok(both && isUnplayable(both));
    assert.equal(both.control, "owner-review.set-language");
    // A pick of accounts alone is the plain approval after the page's own account step; a pick that also keeps fields is not played.
    const picked = planOwnerPageChoice({ streams: { fixture_stream: { instanceIds: ["a", "b"] } } }, OFFERED, declared);
    assert.ok(picked && !isUnplayable(picked));
    assert.equal(picked.decision, "approve");
    assert.deepEqual(picked.choice.lists["decision.pickInstances"], [
      { stream: "fixture_stream", instance: "a" },
      { stream: "fixture_stream", instance: "b" },
    ]);
    assert.deepEqual(picked.choice.lists["decision.afterPicks"], [{ picked: "2" }]);
    const instances = planOwnerPageChoice({ streams: { fixture_stream: { instanceIds: ["a"], fields: ["x"], resources: ["r"] } } }, OFFERED, declared);
    assert.ok(instances && isUnplayable(instances));
    assert.equal(instances.control, "owner-review.narrow");
    const grantor = planOwnerPageChoice({ representativeSessions: ["grantor"] }, OFFERED, declared);
    assert.ok(grantor && isUnplayable(grantor));
    assert.equal(grantor.control, "owner-review.approve-as-grantor");
  });

  it("takes an empty choice and an expiry or language the page offers", () => {
    assert.equal(planOwnerPageChoice({}, OFFERED, declared), undefined);
    assert.equal(planOwnerPageChoice({ streams: {} }, OFFERED, declared), undefined);
    const expiry = planOwnerPageChoice({ expiresAt: "2027-01-01T00:00:00Z" }, OFFERED, declared);
    assert.ok(expiry && !isUnplayable(expiry));
    assert.deepEqual([expiry.decision, expiry.choice.values["decision.expiresAt"]], ["set-expiry", "2027-01-01T00:00:00Z"]);
  });
});

describe("a repeat in a page task", () => {
  const repeat: PageCommand = ["each", "decision.dropFields", "f", [["uncheck", "css", "[data-testid=\"field-{f.stream}-{f.field}\"]", "if-offered"]]];

  it("is written out once per item, with the item's values in the selector", () => {
    const out = expandCommands([["click", "css", "#a"], repeat], { "decision.dropFields": [{ stream: "s", field: "x" }, { stream: "s", field: "y" }] });
    assert.deepEqual(out, [
      ["click", "css", "#a"],
      ["uncheck", "css", '[data-testid="field-s-x"]', "if-offered"],
      ["uncheck", "css", '[data-testid="field-s-y"]', "if-offered"],
    ]);
    assert.deepEqual(expandCommands([repeat], { "decision.dropFields": [] }), []);
  });

  it("quotes a stream label only as data in the assigned attribute selector", () => {
    const pick: PageCommand = ["each", "decision.pickInstances", "row", [["click", "css", '[data-testid="pick-{row.stream}-{row.instance}"]']]];
    const values = { "decision.pickInstances": [{ stream: "A B", instance: "one" }] };
    assert.deepEqual(expandCommands([pick], values), [["click", "css", '[data-testid="pick-\\41 \\20 \\42 -one"]']]);
    const unquoted: PageCommand = ["each", "decision.pickInstances", "row", [["click", "css", "[data-testid={row.stream}]"]]];
    assert.throws(() => expandCommands([unquoted], values), /cannot go in a selector/u);
  });

  it("refuses a list the case does not supply and an item value that would change the selector", () => {
    assert.throws(() => expandCommands([repeat], {}), /does not supply/u);
    assert.throws(() => expandCommands([repeat], { "decision.dropFields": [{ stream: "s", field: 'x"] , [y' }] }), /cannot go in a selector/u);
  });

  it("is refused by intake for a list the task may not repeat over, for the name record and inside another repeat", () => {
    const declaration = read("../examples/adapter-3/server/declaration.json");
    const base = read("../examples/adapter-3/server/parameters.json");
    const pages = base.pages as Json[];
    const refusals = (task: string, command: unknown) =>
      reviewContract3(declaration, { ...base, pages: [...pages.filter((page) => page.task !== task), { task, match: "{request}/consent*", commands: [command, ["click", "css", "#go"]] }] }, {
        suitePin: "0000000000000000000000000000000000000001",
        probesWritten: new Set(),
        statementList: new Set(),
        isKitFile: () => true,
        resultSummaryError: () => undefined,
      }).refusals.join("\n");
    const good = ["each", "decision.dropFields", "f", [["uncheck", "css", "#{f.field}", "if-offered"]]];
    assert.doesNotMatch(refusals("narrow", good), /repeat|selector value/u);
    // The repeat's own `{f.key}` values are the repeat's, not case values (12-18: the kit's narrow task was refused as `unknown case value {d.stream}`).
    assert.doesNotMatch(refusals("narrow", good), /unknown case value/u);
    assert.match(refusals("narrow", ["each", "decision.dropFields", "record", [["uncheck", "css", "#{record.field}"]]]), /named record/u);
    assert.match(refusals("approve", good), /repeat over decision.dropFields not allowed in task approve/u);
    assert.match(refusals("narrow", ["each", "decision.dropFields", "f", [["uncheck", "css", "#{g.field}"]]]), /selector value \{g.field\}/u);
  });
});

describe("the parameters schema takes the repeat and the checkbox commands", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(read("../schema/adapter-io-3.schema.json"));
  const valid = ajv.compile(read("../schema/adapter-parameters-3.schema.json"));
  const base = read("../examples/adapter-3/server/parameters.json");
  const accepts = (command: unknown) => valid({ ...base, pages: [...(base.pages as Json[]).filter(({ task }) => task !== "narrow"), { task: "narrow", match: "{request}/consent*", commands: [command, ["click", "css", "#go"]] }] });

  it("accepts a repeat over the case's lists and a checkbox command", () => {
    assert.equal(accepts(["each", "decision.dropFields", "f", [["uncheck", "css", "#{f.field}", "if-offered"], ["text", "css", "#t", "{f.value}"]]]), true, JSON.stringify(valid.errors));
    assert.equal(accepts(["check", "css", "#a"]), true, JSON.stringify(valid.errors));
  });

  it("refuses a repeat named record, a list the suite does not supply and a repeat inside a repeat", () => {
    assert.equal(accepts(["each", "decision.dropFields", "record", [["uncheck", "css", "#a"]]]), false);
    assert.equal(accepts(["each", "records", "r", [["uncheck", "css", "#a"]]]), false);
    assert.equal(accepts(["each", "decision.dropFields", "f", [["each", "decision.dropFields", "g", [["uncheck", "css", "#a"]]]]]), false);
    assert.equal(accepts(["check", "css", "#a", "sometimes"]), false);
  });
});

describe("a date control keeps what the case chose", () => {
  it("writes an instant as the control holds it, and refuses one the control would change", () => {
    assert.equal(controlValue("2026-03-01", "date"), "2026-03-01");
    assert.equal(controlValue("2026-03-01T00:00:00.000Z", "date"), "2026-03-01");
    assert.equal(controlValue("2026-03-01T10:30:00Z", "date"), null);
    assert.equal(controlValue("2026-03-01T10:30:00Z", "datetime-local"), "2026-03-01T10:30");
    assert.equal(controlValue("2026-03-01T10:30:15.250Z", "datetime-local"), "2026-03-01T10:30:15.250");
    assert.equal(controlValue("2026-03-01T10:30:15.2501Z", "datetime-local"), null);
    assert.equal(controlValue("not a time", "date"), null);
    assert.equal(controlValue("anything", "text"), "anything");
  });
});

/** A consent page whose controls hold their own state and send it with Approve, as a page does. */
function consentPage(received: Json[]): Promise<{ readonly origin: string; close(): Promise<void> }> {
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    if (url.pathname === "/done") {
      received.push(Object.fromEntries([...url.searchParams].map(([key, value]) => [key, value])));
      response.writeHead(200, { "content-type": "text/html" }).end("<p>done</p>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><body>
      <form action="/done" method="get">
        <details data-testid="customize"><summary data-testid="open">Customize</summary>
          <input type="checkbox" name="optional" data-testid="keep-optional_stream" checked>
          <input type="checkbox" name="id" data-testid="field-fixture_stream-id" checked disabled>
          <input type="checkbox" name="title" data-testid="field-fixture_stream-title" checked>
          <input type="checkbox" name="secret" data-testid="field-fixture_stream-secret" checked>
          <input type="date" name="since" data-testid="time-since-fixture_stream" value="2026-01-01" min="2026-01-01" max="2026-12-31">
        </details>
        <button type="submit" data-testid="approve">Approve</button>
      </form></body>`);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      })
    )
  );
}

const NARROW: PageTask = {
  task: "narrow",
  match: "{as}/consent*",
  commands: [
    ["click", "css", "[data-testid=\"open\"]"],
    ["each", "decision.dropStreams", "s", [["uncheck", "css", "[data-testid=\"keep-{s.stream}\"]"]]],
    ["each", "decision.keepFields", "k", [["check", "css", "[data-testid=\"field-{k.stream}-{k.field}\"]"]]],
    ["each", "decision.dropFields", "d", [["uncheck", "css", "[data-testid=\"field-{d.stream}-{d.field}\"]", "if-offered"]]],
    ["each", "decision.timeBounds", "t", [["text", "css", "[data-testid=\"time-{t.bound}-{t.stream}\"]", "{t.value}"]]],
    ["click", "css", "[data-testid=\"approve\"]"],
  ],
};

async function narrow(task: PageTask, lists: Record<string, Record<string, string>[]>) {
  const received: Json[] = [];
  const product = await consentPage(received);
  const browser = await HeadlessBrowser.launch();
  try {
    const outcome = await playOwner({
      decision: "narrow",
      origins: new Set([product.origin]),
      page: browser.page,
      returned: () => received.length > 0,
      script: [task],
      secrets: {},
      startUrl: `${product.origin}/consent`,
      lists,
      values: { as: product.origin, "decision.dropStream": "optional_stream" },
    });
    return { outcome, received };
  } finally {
    await browser.close();
    await product.close();
  }
}

describe("narrowing played on a consent page", { skip: !browserInstalled }, () => {
  const lists = {
    "decision.dropStreams": [{ stream: "optional_stream" }],
    "decision.keepFields": [{ stream: "fixture_stream", field: "id" }, { stream: "fixture_stream", field: "title" }],
    "decision.dropFields": [{ stream: "fixture_stream", field: "secret" }, { stream: "fixture_stream", field: "never_offered" }],
    "decision.timeBounds": [{ stream: "fixture_stream", bound: "since", value: "2026-03-01T00:00:00Z" }],
  };

  it("sends the page what the owner chose: the stream dropped, the field cleared, the bound set, the rest kept", async () => {
    const { outcome, received } = await narrow(NARROW, lists);
    assert.equal(outcome.kind, "returned", outcome.kind === "stuck" ? outcome.reason : "");
    // The disabled minimum field is not sent by a form, as a page would not; the others are the page's own state.
    assert.deepEqual(received, [{ title: "on", since: "2026-03-01" }]);
  });

  it("goes on without the click when the page keeps a field the case asked to clear (a floor field), as the click is optional", async () => {
    const { outcome } = await narrow(NARROW, { ...lists, "decision.dropFields": [{ stream: "fixture_stream", field: "id" }] });
    assert.notEqual(outcome.kind, "stuck");
  });

  it("broken twin: the same untick, not optional, stops and approves nothing", async () => {
    const strict: PageTask = { ...NARROW, commands: NARROW.commands.map((c) => (c[0] === "each" && c[1] === "decision.dropFields" ? ["each", "decision.dropFields", "d", [["uncheck", "css", "[data-testid=\"field-{d.stream}-{d.field}\"]"]]] : c)) as PageTask["commands"] };
    const { outcome, received } = await narrow(strict, { ...lists, "decision.dropFields": [{ stream: "fixture_stream", field: "id" }] });
    assert.equal(outcome.kind, "stuck");
    assert.match(outcome.kind === "stuck" ? outcome.reason : "", /does not let the owner change it/u);
    assert.deepEqual(received, []);
  });

  it("stops when the page has no control for a field the case asked to keep, and when its date control refuses the bound", async () => {
    const missing = await narrow(NARROW, { ...lists, "decision.keepFields": [{ stream: "fixture_stream", field: "ghost" }] });
    assert.equal(missing.outcome.kind, "stuck");
    assert.match(missing.outcome.kind === "stuck" ? missing.outcome.reason : "", /offers nothing matching/u);
    const outside = await narrow(NARROW, { ...lists, "decision.timeBounds": [{ stream: "fixture_stream", bound: "since", value: "2027-06-01" }] });
    assert.equal(outside.outcome.kind, "stuck");
    assert.match(outside.outcome.kind === "stuck" ? outside.outcome.reason : "", /control bounds do not take the requested date or time\./u);
    assert.deepEqual([...missing.received, ...outside.received], []);
  });

  it("broken twin: a task that types into the page something other than the owner's choice is refused", async () => {
    const typing: PageTask = { ...NARROW, commands: [["each", "decision.timeBounds", "t", [["text", "css", "[data-testid=\"time-since-fixture_stream\"]", "2026-02-02"]]], ["click", "css", "[data-testid=\"approve\"]"]] };
    const { outcome, received } = await narrow(typing, lists);
    assert.equal(outcome.kind, "stuck");
    assert.match(outcome.kind === "stuck" ? outcome.reason : "", /types into a page/u);
    assert.deepEqual(received, []);
  });
});

describe("the authorization family built from a kit's page tasks", () => {
  const journey = { client: () => ({ id: "c", redirectUri: "http://127.0.0.1:1/callback" }), authorizationEndpoint: () => "http://127.0.0.1:2/authorize" } as unknown as AuthorizationJourney;
  const kit = (tasks: string[]) => ({ bases: {}, multiInstance: false, secrets: {}, parameters: { pages: tasks.map((task) => ({ task, match: "{as}/x", commands: [["click", "css", "#a"]] })) } }) as unknown as KitRun;

  it("says the product keeps no owner language preference when the declaration lists set-language as not offered", () => {
    const notOffered = { notOffered: [{ action: "owner-review.set-language", reason: "none" }] };
    assert.equal(declaresNotOffered(notOffered, "owner-review.set-language"), true);
    assert.equal(declaresNotOffered(notOffered, "owner-review.set-expiry"), false);
    assert.equal(declaresNotOffered(undefined, "owner-review.set-language"), false);
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://x/meta", run: kit(["show", "approve"]), ownerLanguageUnsupported: true });
    assert.equal(family.ownerLanguagePreference, "unsupported");
    assert.equal(authorizationFamilyFromKit({ journey, metadataUrl: "http://x/meta", run: kit(["show"]) }).ownerLanguagePreference, undefined);
  });

  it("stops a choice the kit has no page task for by the choice's own name, before the owner is taken anywhere", async () => {
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://x/meta", run: kit(["show", "approve"]) });
    const stoppedOn = async (choice: Parameters<NonNullable<typeof family.review>>[1]) => {
      try {
        await family.review?.("http://127.0.0.1:2/authorize?x", choice);
      } catch (error) {
        return (error as { outcome?: { reason?: { code?: string } } }).outcome?.reason?.code;
      }
      return undefined;
    };
    assert.equal(await stoppedOn({ streams: { s: null } }), "control:owner-review.narrow");
    assert.equal(await stoppedOn({ language: "en" }), "control:owner-review.set-language");
  });
});

describe("a click the page may not offer", { skip: !browserInstalled }, () => {
  // The owner-facing service uses a disclosure to show the owner's grants. Once the list is open, the disclosure is absent.
  const SHOWN = `<!doctype html><body><ul data-testid="list">grants</ul></body>`;
  const LOCKED = `<!doctype html><body><button data-testid="show" onclick="document.body.insertAdjacentHTML('beforeend','<ul data-testid=list>grants</ul>')">Show</button></body>`;
  const TASK: PageCommand[] = [
    ["wait", "css", "[data-testid=\"list\"], [data-testid=\"show\"]", 5],
    ["click", "css", "[data-testid=\"show\"]", "if-offered"],
    ["wait", "css", "[data-testid=\"list\"]", 5],
  ];
  async function play(html: string, commands: readonly PageCommand[]): Promise<string> {
    const server = createServer((_, response) => response.writeHead(200, { "content-type": "text/html" }).end(html));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await HeadlessBrowser.launch();
    try {
      await browser.page.navigate(origin);
      await runCommands(browser.page, commands, new Set([origin]), {}, {});
      return "ran";
    } catch (error) {
      return (error as Error).message;
    } finally {
      await browser.close();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }

  it("presses the button when the page has it and goes on when the list is already open", async () => {
    assert.equal(await play(LOCKED, TASK), "ran");
    assert.equal(await play(SHOWN, TASK), "ran");
  });

  it("broken twin: a click without if-offered stops on a page that has no such button", async () => {
    assert.match(await play(SHOWN, [["click", "css", "[data-testid=\"show\"]"]]), /offers nothing matching/u);
  });
});

describe("a field the page keeps ticked", { skip: !browserInstalled }, () => {
  // The owner-facing service keeps a required field checked and disabled.
  const PAGE = `<!doctype html><body><input type="checkbox" data-testid="field-id" checked disabled></body>`;
  async function play(commands: readonly PageCommand[]): Promise<string> {
    const server = createServer((_, response) => response.writeHead(200, { "content-type": "text/html" }).end(PAGE));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await HeadlessBrowser.launch();
    try {
      await browser.page.navigate(origin);
      await runCommands(browser.page, commands, new Set([origin]), {}, {});
      return "ran";
    } catch (error) {
      return (error as Error).message;
    } finally {
      await browser.close();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }

  it("is left alone by an optional untick, and the approval goes on", async () => {
    assert.equal(await play([["uncheck", "css", "[data-testid=\"field-id\"]", "if-offered"]]), "ran");
  });

  it("broken twin: an untick that is not optional stops, saying the page does not let the owner change it", async () => {
    assert.match(await play([["uncheck", "css", "[data-testid=\"field-id\"]"]]), /does not let the owner change it/u);
  });
});
