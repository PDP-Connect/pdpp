// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that plays the owner's decision on its own page, and publishes the same review on a route, gets the final
// review read for the cases that compare it with the request: what the page showed (its named regions, one stream's
// row at a time), what the route says of the same session, and the revision the owner approved.
//
// Protected risk: a review the suite never read, so every case about the terms the owner was shown stays Not run; a term
// the page did not show filled from the route; a stale revision played as an ordinary page approval.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, test } from "node:test";
import { type CapturedRegion, isStreamRegion, REGION_READER, runCommands } from "../src/harness/browser/owner-pages.ts";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney, OpenedReview, OwnerCallbackExpectation } from "../src/harness/journey/authorization-journey.ts";
import { clientReturnOf } from "../src/harness/families/flip-auth-review-capture.ts";
import { authorizationResponseIn, type RouteReply } from "../src/harness/kit/route-template.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { PageCommand } from "../src/harness/browser/owner-pages.ts";

const OWNER_TOKEN = "owner-token";
const EXPIRES = "2026-06-30T00:00:00Z";
const WINDOW = { field: "day", type: "date", since: "2026-01-01", until: "2026-06-30" } as const;

async function product(refuses = false, takesNoDecision = false) {
  const decided: Record<string, unknown>[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://stand-in");
      if (url.pathname === "/api/review" && refuses) return send(400, { error: "access_denied", error_description: "stream x: fields outside the field ceiling" });
      if (url.pathname === "/api/review") {
        return send(200, {
          review: {
            digest: "d-1",
            access_mode: "continuous",
            expires_at: EXPIRES,
            purpose_code: "https://pdpp.dev/purpose/export",
            purpose_description: "Back up my notes.",
            streams: [{ name: "notes", fields: ["id", "title"], instance_ids: ["inst-a"], time_constraint: WINDOW }],
          },
        });
      }
      if (url.pathname === "/api/grants") return send(200, { grants: [{ grant_id: "g-other" }, { grant_id: "g-1" }] });
      if (url.pathname === "/api/consent") {
        return send(200, url.searchParams.get("grant_id") === "g-1"
          ? { grant_id: "g-1", evidence: { review_digest: "d-1" }, display_values: [{ id: "display.name", value: "Notes", language: "en" }] }
          : { grant_id: "g-other", evidence: { review_digest: "d-0" }, display_values: [] });
      }
      if (url.pathname === "/api/decide") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        decided.push(body);
        if (takesNoDecision) return send(404, { error: "not_found" });
        return body.digest === "d-1" || body.decision === "deny" ? send(200, { redirect_uri: "http://127.0.0.1:9/callback?code=c" }) : send(409, { error: "stale_review" });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    decided,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const COMMANDS: readonly PageCommand[] = [
  ["capture", "purposeCode", '[data-testid="purpose-code"]', "text"],
  ["capture", "accessMode", '[data-testid="access"]', "text"],
  ["capture", "timeExplanation", '[data-testid="time"]', "text"],
  ["capture", "stream.{stream}.fields", '[data-testid="fields-{stream}"]', "text"],
  ["capture", "stream.{stream}.instances", '[data-testid="instances-{stream}"]', "text"],
];

function kitRun(origin: string, narrowsOnRoute = false): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      addresses: { authorizationServer: origin, resourceServer: origin, reviewEntry: "{as}/review/{sessionId}" },
      authorizationEntry: { flow: "pushed-authorization-request", pkce: true },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: {
        reviewRead: {
          method: "GET",
          url: "{as}/api/review?session={sessionId}",
          as: "owner",
          returns: {
            reviewDigest: "$.review.digest",
            streams: "$.review.streams",
            accessMode: "$.review.access_mode",
            purposeCode: "$.review.purpose_code",
            purposeDescription: "$.review.purpose_description",
          },
        },
        ownerGrants: { method: "GET", url: "{as}/api/grants", as: "owner" },
        grantConsent: { method: "GET", url: "{as}/api/consent?grant_id={grantId}", as: "owner" },
        reviewDecision: {
          method: "POST",
          url: "{as}/api/decide",
          as: "owner",
          headers: { "content-type": "application/json" },
          body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}", ...(narrowsOnRoute && { owner_choices: "{ownerNarrowing?}" }) },
          returns: { redirectUri: "$.redirect_uri" },
        },
      },
    },
    secrets: { OWNER_TOKEN },
  };
}

/** The owner's browser, as the journey presents it: the page held open on `session`, regions read by selector. */
function journeyOn(origin: string, regions: Readonly<Record<string, string>>, extra: Readonly<Record<string, CapturedRegion>> = {}, behaviour: { stays?: boolean; offersNothing?: "refusal" | "refusal with a way back" | "other page" } = {}) {
  const read: string[] = [];
  const played: string[] = [];
  const url = `${origin}/review/s-1`;
  const page = { url, task: "show" } as const;
  const captured: Record<string, CapturedRegion> = {
    purposeCode: { found: true, text: "https://pdpp.dev/purpose/export" },
    accessMode: { found: true, text: "Ongoing access" },
    timeExplanation: { found: true, text: "From 2026-01-01 to 2026-06-30." },
    ...extra,
  };
  const journey = {
    authorizationEndpoint: () => `${origin}/authorize`,
    client: () => ({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
    signedInOwner: () => Promise.resolve({ cookie: "session=owner", origin }),
    ownerSession: () => Promise.resolve({ cookie: "session=owner", origin }),
    lastArrival: () => undefined,
    pageAddresses: () => Promise.resolve([] as string[]),
    readRegion: (selector: string): Promise<CapturedRegion> => {
      read.push(selector);
      const text = regions[selector];
      return Promise.resolve(text === undefined ? { found: false } : { found: true, text });
    },
    openReview: (_location: string, _picks: unknown, callback?: OwnerCallbackExpectation) =>
      Promise.resolve({
        ...(callback && { callback }),
        outcome: {
          kind: "awaiting-decision",
          url,
          finalOrigin: origin,
          ran: [{ address: url, task: page.task, commands: COMMANDS, captured }],
          captures: [
            { task: "show", phase: "before", url, html: "" },
            { task: "show", phase: "after", url, html: "<p>review</p>" },
          ],
        },
        arrivedBefore: 0,
      }),
    shownRefusal: () => Promise.resolve(behaviour.offersNothing?.startsWith("refusal") ? { status: 200 } : undefined),
    decideOpenReview: (decision: string, opened: OpenedReview) => {
      played.push(decision);
      if (behaviour.offersNothing === "refusal with a way back" && decision === "deny") {
        const back = new URL(opened.callback?.redirectUri ?? "http://127.0.0.1:9/callback");
        back.searchParams.set("error", "access_denied");
        return Promise.resolve({ outcome: { kind: "returned", captures: [] }, arrival: back.searchParams, arrivalUrl: back.href });
      }
      if (behaviour.offersNothing) return Promise.resolve({ outcome: { kind: "stuck", captures: [], url, reason: "The page offers nothing matching the declared control." } });
      if (behaviour.stays) return Promise.resolve({ outcome: { kind: "stuck", captures: [], url, reason: "Every task for this page ran and the page did not move on." } });
      const expected = opened.callback;
      assert.ok(expected, "the fixture must know which request the listener is returning");
      const receipt = new URL(expected.redirectUri);
      receipt.searchParams.set("code", "page");
      receipt.searchParams.set("state", expected.state);
      return Promise.resolve({
        outcome: { kind: "returned", captures: [] },
        arrival: receipt.searchParams,
        arrivalUrl: receipt.href,
      });
    },
  } as unknown as AuthorizationJourney;
  return { journey, read, played };
}

const PAGE = {
  '[data-testid="fields-notes"]': "Fields: id, title",
  '[data-testid="instances-notes"]': "Accounts: inst-a",
};

describe("the owner's review read for a product that plays the decision on its page", () => {
  it("reads the page's terms by stream, the route's terms as the artifact, and the revision the owner approved", async () => {
    const live = await product();
    try {
      const { journey, read } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.deepEqual(read, ['[data-testid="fields-notes"]', '[data-testid="instances-notes"]'], "one stream's row is read for each stream the route lists");
      assert.equal(review?.revision, "d-1");
      assert.equal(review?.artifact?.purposeDescription, "Back up my notes.");
      assert.equal(review?.shown?.timeExplanation, "From 2026-01-01 to 2026-06-30.");
      assert.deepEqual(review?.shown?.streams, [{ name: "notes", fields: ["id", "title"], instance_ids: ["inst-a"], time_constraint: WINDOW }]);
      assert.equal(review?.shown?.purposeDescription, undefined, "a term the page did not show is not filled from the route");
      assert.equal(review?.renderedHtml, "<p>review</p>");
    } finally {
      await live.close();
    }
  });

  it("hands the product's own refusal on its review route to the case as the owner's review refusing the request", async () => {
    const live = await product(true);
    try {
      const { journey } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      await assert.rejects(
        () => family.review?.(`${live.origin}/review/s-1`) ?? Promise.resolve(),
        (error: unknown) => error instanceof ProductAnswer && error.member === "authorization.review" && error.status === 400
      );
    } finally {
      await live.close();
    }
  });

  it("declines a review the product refused, on the same session, so the client's callback is seen", async () => {
    const live = await product(true);
    try {
      const { journey } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const location = `${live.origin}/review/s-1`;
      await assert.rejects(() => family.review?.(location) ?? Promise.resolve(), ProductAnswer);
      const concluded = await family.observeReviewEntry?.(location);
      assert.ok(concluded instanceof Response, `got ${String(concluded)} decided ${JSON.stringify(live.decided)}`);
      assert.equal(concluded.status, 302);
      assert.equal(new URL(concluded.headers.get("location") ?? "").searchParams.get("state"), "synthetic-authorization-state");
      assert.equal(live.decided[0]?.decision, "deny");
      assert.equal(live.decided[0]?.session, "s-1");
    } finally {
      await live.close();
    }
  });

  it("reads a stream's fields from the page's own wording of a request the owner may narrow", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, { ...PAGE, '[data-testid="fields-notes"]': "You are sharing: id, title" });
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.deepEqual(review?.shown?.streams, [{ name: "notes", fields: ["id", "title"], instance_ids: ["inst-a"], time_constraint: WINDOW }]);
    } finally {
      await live.close();
    }
  });

  it("reads the purpose a sentence of the page holds, not the sentence around it", async () => {
    const live = await product();
    try {
      const shownFor = async (extra: Readonly<Record<string, CapturedRegion>>) => {
        const { journey } = journeyOn(live.origin, PAGE, extra);
        const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
        return (await family.review?.(`${live.origin}/review/s-1`))?.shown?.purposeDescription;
      };
      const sentence = { found: true, text: "This app says: “Back up my notes.”" };
      assert.equal(await shownFor({ purposeDescription: sentence, "purposeDescription.sentence": sentence }), "Back up my notes.");
      // A page that shows another purpose keeps its own words, so the case that compares them still sees the difference.
      const other = { found: true, text: "This app says: “Sell my notes.”" };
      assert.equal(await shownFor({ purposeDescription: other, "purposeDescription.sentence": other }), other.text);
    } finally {
      await live.close();
    }
  });

  it("reads the retention the page states, even when a note runs on from it with no separator", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, PAGE, { retention: { found: true, text: "Deleted after 30 daysThis is the app's declared policy." } });
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.deepEqual(review?.shown?.retention, { max_duration: "P30D", on_expiry: "delete" });
    } finally {
      await live.close();
    }
  });

  it("reads a retention in the words the kit declares, and nothing from words it does not declare or a sentence that says more", async () => {
    const live = await product();
    try {
      const retentionWords = { delete: ["erases its data after"], anonymize: ["strips names after"] };
      const read = async (text: string, extra: object = {}, declared: object = { retentionWords }) => {
        const { journey } = journeyOn(live.origin, PAGE, { requesterLabel: { found: true, text: "Reader" }, retention: { found: true, text }, ...extra });
        const run = kitRun(live.origin);
        Object.assign(run.parameters, { requesterWords: ["this app"], ...declared });
        const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run });
        return (await family.review?.(`${live.origin}/review/s-1`))?.shown;
      };
      const promise = "This app erases its data after 30 days. Nobody checks this.";
      assert.deepEqual((await read(promise))?.retention, { max_duration: "P30D", on_expiry: "delete" });
      assert.deepEqual((await read("Reader strips names after P1Y"))?.retention, { max_duration: "P1Y", on_expiry: "anonymize" });
      // The client's own name may hold any character; a sentence with no name in front is read too.
      for (const name of ["Notes.app", "Reader, Inc. (beta)"]) {
        assert.deepEqual((await read(`${name} erases its data after 30 days.`, { requesterLabel: { found: true, text: name } }))?.retention, { max_duration: "P30D", on_expiry: "delete" }, name);
      }
      for (const text of ["Erases its data after 30 days", "Reader erases its data after 30 days.Nobody checks this."]) {
        assert.deepEqual((await read(text))?.retention, { max_duration: "P30D", on_expiry: "delete" }, text);
      }
      for (const text of ["When you close your account, Reader erases its data after 30 days.", "Unless you keep your account, this app erases its data after 30 days.", "Reader keeps everything; a test copy erases its data after 30 days.", "It is not true that Reader erases its data after 30 days.", "Nobody at Reader erases its data after 30 days.", "Another app erases its data after 30 days."]) {
        assert.equal((await read(text))?.retention, undefined, text);
      }
      for (const text of ["Reader never erases its data after 30 days.", "Reader does not say. Others erases its data after 30 days.", "Reader erases its data after 30 days without a request."]) {
        assert.equal((await read(text))?.retention, undefined, text);
      }
      // "Or sooner" leaves the longest time as it is: that time is read, also when it is not the requested one.
      for (const [text, days] of [["Reader erases its data after 30 days, or sooner if you ask.", "P30D"], ["Reader erases its data after 90 days or earlier.", "P90D"]] as const) {
        assert.deepEqual((await read(text))?.retention, { max_duration: days, on_expiry: "delete" }, text);
      }
      for (const text of ["Reader erases its data after 30 days, or later if it must.", "Reader erases its data after 30 days, or sooner or later.", "Reader erases its data after 30 days, or sooner if you ask, unless it needs it.", "Reader erases its data after 30 days, or sooner if you ask or later if it must.", "Reader erases its data after 30 days, or sooner if you ask but otherwise never.", "Reader erases its data after 30 days, or sooner if you ask (backups are kept forever).", "Reader erases its data after 30 days, or sooner if you use Notes.app, otherwise never.", "Reader erases its data after 30 days.5 or more.", "Reader never erases its data after 30 days, or sooner."]) {
        assert.equal((await read(text))?.retention, undefined, text);
      }
      assert.equal((await read(promise, {}, {}))?.retention, undefined, "words no kit declares");
      const both = { retentionWords: { delete: ["ends it after"], anonymize: ["ends it after"] } };
      assert.equal((await read("Reader ends it after 30 days.", {}, both))?.retention, undefined, "words for both outcomes");
      assert.equal((await read("Reader keeps it for 30 days.", {}, { retentionWords: { delete: [" "] } }))?.retention, undefined, "blank words");
      assert.deepEqual((await read("Deleted after 30 days", {}, {}))?.retention, { max_duration: "P30D", on_expiry: "delete" });
      // The client identifier is what the page draws, never the one the route answers with.
      assert.equal((await read(promise, { clientId: { found: true, text: " shown-client " } }))?.clientId, "shown-client");
      assert.equal((await read(promise, { clientId: { found: false } }))?.clientId, undefined);
    } finally {
      await live.close();
    }
  });

  it("takes a stream's window from the route only when the page's time wording was read", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, PAGE, { timeExplanation: { found: false } });
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.equal(review?.shown?.streams?.[0]?.time_constraint, undefined);
    } finally {
      await live.close();
    }
  });

  it("reads an expiry region the page did not draw as an observed absence, and a drawn day it cannot read as unread", async () => {
    const live = await product();
    try {
      const absent = journeyOn(live.origin, PAGE, { expiresAt: { found: false } });
      const none = await authorizationFamilyFromKit({ journey: absent.journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) }).review?.(`${live.origin}/review/s-1`);
      assert.equal(none?.shown?.expiresAt, null);
      const drawn = journeyOn(live.origin, PAGE, { expiresAt: { found: true, text: "30 Jun 2026" } });
      const day = await authorizationFamilyFromKit({ journey: drawn.journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) }).review?.(`${live.origin}/review/s-1`);
      assert.equal(day?.shown?.expiresAt, undefined, "a day is not the instant the grant ends");
      // The review route states the instant for the same session: the page's drawn day is then read as that instant.
      const stated = kitRun(live.origin);
      (stated.parameters.routes as { reviewRead: { returns: Record<string, string> } }).reviewRead.returns.expiresAt = "$.review.expires_at";
      const withRoute = await authorizationFamilyFromKit({ journey: drawn.journey, metadataUrl: `${live.origin}/m`, run: stated }).review?.(`${live.origin}/review/s-1`);
      assert.equal(withRoute?.shown?.expiresAt, EXPIRES);
      // Words the kit names as "no end date" state that there is none; a dated end is not read as one.
      const worded = kitRun(live.origin);
      Object.assign(worded.parameters, { noExpiryWords: ["With no end date", " "] });
      const expiryOf = async (text: string) => {
        const { journey } = journeyOn(live.origin, PAGE, { expiresAt: { found: true, text } });
        return (await authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: worded }).review?.(`${live.origin}/review/s-1`))?.shown?.expiresAt;
      };
      assert.equal(await expiryOf("With no end date."), null);
      assert.equal(await expiryOf("Until 30 Jun 2026."), undefined);
    } finally {
      await live.close();
    }
  });

  it("leaves the terms unread, not guessed, when the page shows none of a stream's row", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, {});
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.equal(review?.shown, null);
      assert.equal(review?.artifact?.streams[0]?.name, "notes");
    } finally {
      await live.close();
    }
  });

  it("asks the product's decision route when its page shows a refusal in place of the decision", async () => {
    const live = await product();
    try {
      const finish = async (offersNothing: "refusal" | "other page") => {
        const { journey } = journeyOn(live.origin, PAGE, {}, { offersNothing });
        const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
        return (await family.review?.(`${live.origin}/review/s-1`))?.finish("approve", "d-1");
      };
      await finish("refusal");
      assert.deepEqual(live.decided.map(({ decision, session, digest }) => ({ decision, session, digest })), [{ decision: "approve", session: "s-1", digest: "d-1" }]);
      await assert.rejects(finish("other page"), /did not take the owner's decision/u);
      assert.equal(live.decided.length, 1, "a page that states no refusal is not decided elsewhere");
    } finally {
      await live.close();
    }
  });

  it("takes the page's own way back to the client when page and route both refuse the approval", async () => {
    const live = await product(false, true);
    try {
      const finish = async (offersNothing: "refusal" | "refusal with a way back") => {
        const { journey, played } = journeyOn(live.origin, PAGE, {}, { offersNothing });
        const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
        const answer = await (await family.review?.(`${live.origin}/review/s-1`))?.finish("approve", "d-1");
        return { played, answer };
      };
      const back = await finish("refusal with a way back");
      assert.deepEqual(back.played, ["approve", "deny"]);
      assert.equal(new URL(back.answer?.headers.get("location") ?? "").searchParams.get("error"), "access_denied");
      const stays = await finish("refusal");
      assert.equal(stays.answer?.status, 404, "without a way back the route's refusal is the answer");
    } finally {
      await live.close();
    }
  });

  it("plays the owner's own revision on the page and sends a stale one to the product's decision route", async () => {
    const live = await product();
    try {
      const { journey, played } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const callback = { state: "revision-review", redirectUri: family.client.redirectUri };
      const review = await family.review?.(`${live.origin}/review/s-1`, undefined, callback);
      const stale = await review?.finish("approve", "stale-d-1");
      assert.equal(stale?.status, 409);
      assert.deepEqual(await stale?.json(), { error: "stale_review" });
      assert.deepEqual(played, [], "a stale revision is never played on the page, which sends only the revision it showed");
      assert.equal(live.decided[0]?.digest, "stale-d-1");
      const ordinary = await review?.finish("approve", "d-1");
      assert.equal(ordinary?.status, 302);
      assert.equal(ordinary?.headers.get("location"), `${callback.redirectUri}?code=page&state=revision-review`);
      assert.deepEqual(played, ["approve"]);
    } finally {
      await live.close();
    }
  });

  it("sends the owner's decision to the product's route when the page offers none", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, PAGE, {}, { stays: true });
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const review = await family.review?.(`${live.origin}/review/s-1`);
      const answer = await review?.finish("approve", "d-1");
      assert.equal(answer?.status, 302);
      assert.equal(live.decided[0]?.digest, "d-1");
      assert.equal(live.decided[0]?.decision, "approve");
      assert.equal(new URL(answer?.headers.get("location") ?? "").searchParams.get("state"), "synthetic-authorization-state", "the route left the state off; the client's own is on the callback");
    } finally {
      await live.close();
    }
  });

  it("sends the owner's narrowing on the decision route that carries it, not on a page that cannot take it", async () => {
    const live = await product();
    try {
      const { journey, played } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin, true) });
      const review = await family.review?.(`${live.origin}/review/s-1`, { streams: { notes: { fields: ["id"] } } });
      const answer = await review?.finish("approve", "d-1");
      assert.equal(answer?.status, 302);
      assert.deepEqual(played, [], "the page was not asked to take the narrowing");
      assert.equal(new URL(answer?.headers.get("location") ?? "").searchParams.get("state"), "synthetic-authorization-state");
      assert.equal(live.decided[0]?.digest, "d-1");
      assert.ok(live.decided[0]?.owner_choices !== undefined, "the route carries the narrowing");
      assert.deepEqual((live.decided[0]?.owner_choices as { fields?: unknown }).fields, { notes: ["id"] });
    } finally {
      await live.close();
    }
  });

  it("reads no review route when the kit names none, as before", async () => {
    const { journey } = journeyOn("http://127.0.0.1:1", PAGE);
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    const review = await family.review?.("http://127.0.0.1:1/review/s-1");
    assert.equal(review?.shown, null);
    assert.equal(review?.revision, "");
  });
});

describe("the owner's credential for the source the client's request named", () => {
  // A product scopes the owner's credential to one source, so a review of another source is refused with the default
  // source's credential ("owner token is not scoped to the requested source").
  async function scoped() {
    const reads: { readonly token: string | undefined; readonly status: number }[] = [];
    const decided: Record<string, unknown>[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        const url = new URL(request.url ?? "/", "http://stand-in");
        const body = Buffer.concat(chunks).toString("utf8");
        if (url.pathname === "/owner/token") return send(200, { access_token: `token-for-${(JSON.parse(body) as { source_id: string }).source_id}` });
        if (url.pathname === "/api/review") {
          const token = request.headers["x-pdpp-owner-token"] as string | undefined;
          const status = token === "token-for-https://source.example/other" ? 200 : 400;
          reads.push({ token, status });
          return status === 200
            ? send(200, { review: { digest: "d-1", access_mode: "continuous", streams: [{ name: "notes", fields: ["id"], instance_ids: ["inst-a"] }] } })
            : send(400, { error: "access_denied", error_description: "owner token is not scoped to the requested source" });
        }
        if (url.pathname === "/api/decide") {
          const parsed = JSON.parse(body) as Record<string, unknown>;
          decided.push({ ...parsed, token: request.headers["x-pdpp-owner-token"] });
          return send(200, { redirect_uri: "http://127.0.0.1:9/callback?code=c" });
        }
        return send(200, {});
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return {
      origin,
      reads,
      decided,
      close: () => {
        server.closeAllConnections();
        return new Promise<void>((resolve) => server.close(() => resolve()));
      },
    };
  }

  const withMint = (run: KitRun): KitRun => ({
    ...run,
    parameters: {
      ...run.parameters,
      routes: {
        ...run.parameters.routes,
        ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", headers: { "content-type": "application/json" }, body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
        reviewRead: {
          method: "GET",
          url: "{as}/api/review?session={sessionId}",
          as: "owner",
          headers: { "x-pdpp-owner-token": "{ownerToken}" },
          returns: { reviewDigest: "$.review.digest", streams: "$.review.streams", accessMode: "$.review.access_mode" },
        },
        reviewDecision: {
          method: "POST",
          url: "{as}/api/decide",
          as: "owner",
          headers: { "content-type": "application/json", "x-pdpp-owner-token": "{ownerToken}" },
          body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" },
          returns: { redirectUri: "$.redirect_uri" },
        },
      },
    },
  });

  const push = (origin: string) =>
    new Request(`${origin}/par`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ authorization_details: JSON.stringify([{ type: "data_access", source: { id: "https://source.example/other" }, streams: [] }]) }),
    });

  it("reads the review with the owner's credential for the source the request named, not the default source's", async () => {
    const live = await scoped();
    try {
      const { journey } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: withMint(kitRun(live.origin)) });
      await family.request(push(live.origin)).catch(() => undefined);
      const review = await family.review?.(`${live.origin}/review/s-1`);
      assert.deepEqual(live.reads.map(({ status }) => status), [200], "the first read already carried the credential for the requested source");
      assert.equal(review?.revision, "d-1", "the revision the owner approved was read, so a stale approval can be told from this one");
      await review?.finish("approve", "stale-d-0");
      assert.equal(live.decided[0]?.token, "token-for-https://source.example/other", "the decision route got the same source's credential");
    } finally {
      await live.close();
    }
  });
});

describe("a display task's regions", () => {
  const fakePage = (evaluated: string[]) =>
    ({
      pressing: () => undefined,
      url: () => Promise.resolve("http://127.0.0.1:1/review"),
      evaluate: (script: string) => {
        evaluated.push(script);
        return Promise.resolve({ found: true, text: "x" });
      },
    }) as unknown as BrowserPage;

  it("leaves a region that names {stream} for the review's own streams, and does not wait for it", async () => {
    const evaluated: string[] = [];
    const captured: Record<string, CapturedRegion> = {};
    await runCommands(fakePage(evaluated), COMMANDS, new Set(["http://127.0.0.1:1"]), {}, {}, captured);
    assert.deepEqual(Object.keys(captured), ["purposeCode", "accessMode", "timeExplanation"]);
    assert.equal(evaluated.length, 3);
    assert.equal(isStreamRegion('[data-testid="fields-{stream}"]'), true);
    assert.equal(isStreamRegion('[data-testid="fields-notes"]'), false);
  });

  it("looks only briefly for a region once an earlier region of the task was read", async () => {
    const asked: string[] = [];
    const page = {
      pressing: () => undefined,
      url: () => Promise.resolve("http://127.0.0.1:1/review"),
      evaluate: (script: string) => {
        asked.push(script);
        return Promise.resolve(script.includes("present") ? { found: true, text: "x" } : { found: false });
      },
    } as unknown as BrowserPage;
    const captured: Record<string, CapturedRegion> = {};
    const started = Date.now();
    await runCommands(
      page,
      [["capture", "first", "present", "text"], ["capture", "second", "absent", "text"]],
      new Set(["http://127.0.0.1:1"]),
      {},
      {},
      captured
    );
    assert.equal(captured.first?.found, true);
    assert.equal(captured.second?.found, false);
    assert.ok(Date.now() - started < 5_000, "the absent region did not cost the full wait");
  });

  it("looks only briefly for the first region after the task's own wait found the page (a 20 s grant must not spend its life looking)", async () => {
    const page = {
      pressing: () => undefined,
      url: () => Promise.resolve("http://127.0.0.1:1/review"),
      evaluate: (script: string) => Promise.resolve(script.includes("review") ? true : { found: false }),
    } as unknown as BrowserPage;
    const captured: Record<string, CapturedRegion> = {};
    const started = Date.now();
    await runCommands(
      page,
      [["wait", "css", "review", 5], ["capture", "fatal", "absent", "text"], ["capture", "other", "absent", "text"]],
      new Set(["http://127.0.0.1:1"]),
      {},
      {},
      captured
    );
    assert.equal(captured.fatal?.found, false);
    assert.ok(Date.now() - started < 2_000, "the absent regions did not cost the full wait");
  });

  it("reads the words of a closed disclosure, which a browser gives no innerText", () => {
    const read = (el: unknown) =>
      new Function("document", "HTMLImageElement", `return ${REGION_READER("x", "text")}`)({ querySelector: () => el, documentElement: { getAttribute: () => null } }, class {});
    const closed = { innerText: "", textContent: "Accounts: inst-a", closest: (selector: string) => (selector.startsWith("details") ? {} : null) };
    const open = { innerText: "Accounts: inst-b", textContent: "Accounts: inst-b", closest: () => null };
    const hiddenForOtherReasons = { innerText: "", textContent: "secret", closest: () => null };
    assert.deepEqual(read(closed), { found: true, text: "Accounts: inst-a" });
    assert.deepEqual(read(open), { found: true, text: "Accounts: inst-b" });
    assert.deepEqual(read(hiddenForOtherReasons), { found: true, text: "" });
  });

  it("finds the retained display of an approval the client never exchanged by the review digest in the owner's grant listing", async () => {
    const live = await product();
    try {
      const { journey } = journeyOn(live.origin, PAGE);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${live.origin}/m`, run: kitRun(live.origin) });
      const callback = { state: "retained-display-review", redirectUri: family.client.redirectUri };
      const review = await family.review?.(`${live.origin}/review/s-1`, undefined, callback);
      const approved = await review?.finish("approve", review.revision);
      assert.equal(approved?.headers.get("location"), `${callback.redirectUri}?code=page&state=retained-display-review`);
      assert.deepEqual(await review?.retainedDisplay?.(), [{ member: "display.name", language: "en", text: "Notes" }]);
    } finally {
      await live.close();
    }
  });
});

describe("the reads that bind a review's connection to the client's handle", () => {
  it("offers a client read of the stream's records on the resource address only when the kit can mint an owner credential", async () => {
    const seen: { url: string; auth: string | undefined }[] = [];
    const server = createServer((request, response) => {
      seen.push({ url: request.url ?? "", auth: request.headers.authorization });
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const { journey } = journeyOn(origin, {});
      const base = kitRun(origin);
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          addresses: { ...base.parameters.addresses, streamRecords: "{rs}/v1/streams/{stream}/records" },
        },
      };
      const plain = authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run });
      assert.equal(plain.instanceRecords, undefined, "no mint route, no owner read to compare with");
      const minting: KitRun = {
        ...run,
        parameters: {
          ...run.parameters,
          routes: {
            ...run.parameters.routes,
            ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", returns: { token: "$.access_token" } },
          },
        },
      };
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run: minting });
      assert.ok(family.instanceRecords, "the kit declares both the records address and owner mint");
      await family.instanceRecords.client("tok", "notes");
      assert.deepEqual(seen, [{ url: "/v1/streams/notes/records", auth: "Bearer tok" }]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

test("a decision route that answers with the browser redirect sent the app its authorization response", () => {
  const reply = (status: number, location?: string) => ({ status, headers: new Headers(location === undefined ? {} : { location }) });
  const code = "https://client.example/callback?code=one&state=two";
  const refused = "https://client.example/callback?error=access_denied";
  assert.equal(authorizationResponseIn(reply(302, code)), code);
  assert.equal(authorizationResponseIn(reply(303, refused)), refused);
  // A sign-in or a next page, an address with no origin, and an answer that is no redirect are not authorization responses.
  assert.equal(authorizationResponseIn(reply(302, "https://server.example/sign-in?return_to=x")), undefined);
  assert.equal(authorizationResponseIn(reply(302, "/callback?code=one")), undefined);
  assert.equal(authorizationResponseIn(reply(302)), undefined);
  assert.equal(authorizationResponseIn(reply(200, code)), undefined);
});

test("a refused decision that names the app's callback with an error is the refusal the app receives", () => {
  const answered = (status: number, redirectUri?: string) => clientReturnOf({ reply: { status }, returned: { redirectUri } } as unknown as RouteReply);
  const refused = "https://client.example/callback?error=access_denied";
  assert.equal(answered(403, refused), refused);
  assert.equal(answered(200, "https://client.example/callback?code=one"), "https://client.example/callback?code=one");
  assert.equal(answered(302, refused), refused);
  // Not a refusal the app was sent: no error on the callback, a code on it, a server failure, or no callback at all.
  assert.equal(answered(403, "https://client.example/callback"), undefined);
  assert.equal(answered(403, `${refused}&code=one`), undefined);
  assert.equal(answered(503, refused), undefined);
  // A stale review decided nothing about the request.
  assert.equal(answered(409, refused), undefined);
  assert.equal(answered(403), undefined);
});
