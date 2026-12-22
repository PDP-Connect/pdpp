// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney, OpenedReview } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const origin = "http://127.0.0.1:1";
const entry = `${origin}/review/session-fixture`;
const final = `${origin}/final/session-fixture`;
const callback = { state: "fixture-state", redirectUri: "http://127.0.0.1:9/callback" };
const actor = { origin, cookie: "fixture-session=one" };

function opened(url: string, terms: string): OpenedReview {
  return {
    arrivedBefore: 0, callback,
    outcome: {
      kind: "awaiting-decision", url, finalOrigin: origin,
      ran: [{ address: url, task: "show", commands: [],
        captured: { requesterLabel: { found: true, text: terms }, declarationLabel: { found: true, text: terms } } }],
      captures: [
        { url, task: "show", phase: "before", html: "" },
        { url, task: "show", phase: "after", html: terms },
      ],
    },
  };
}

for (const mode of ["approve", "deny", "stale", "unmarked", "no-choice", "refused", "stuck"] as const) {
  test(`kit final review: ${mode}`, async (t) => {
    const calls: string[] = [];
    const initial = opened(entry, "Two fields");
    const after = opened(final, "One field");
    const beforeStep = initial.outcome.ran.map((ran) => ({ ...ran, task: "initial-review" }));
    const staged: OpenedReview = { ...after, outcome: { ...after.outcome, ran: [...beforeStep, ...after.outcome.ran] } };
    const marked = mode !== "unmarked" && mode !== "no-choice";
    const failure = mode === "refused" || mode === "stuck";
    const journey = {
      authorizationEndpoint: () => `${origin}/authorize`,
      discoveredTokenAddress: () => `${origin}/token`,
      client: () => ({ id: "fixture-client", redirectUri: callback.redirectUri }),
      signedInOwner: async () => actor, ownerSession: async () => actor,
      openReview: async () => { calls.push("open"); return initial; },
      stageFinalReview: async (opening: unknown, task: string) => {
        assert.equal(opening, initial);
        assert.equal(task, "narrow");
        calls.push("choice");
        return failure
          ? { ...staged, outcome: { ...staged.outcome, kind: "stuck", url: final, reason: "narrow: final-review command not reached" } }
          : staged;
      },
      shownRefusal: async () => mode === "refused" ? { error: "invalid_request" } : undefined,
      decideOpenReview: async (decision: string, review: unknown) => {
        assert.equal(review, marked ? staged : initial);
        calls.push(decision);
        const arrival = new URLSearchParams(decision === "deny" ? { error: "access_denied", state: callback.state } : { code: "fixture-code", state: callback.state });
        return { outcome: { kind: "returned" }, arrival, arrivalUrl: `${callback.redirectUri}?${arrival}` };
      },
    } as unknown as AuthorizationJourney;
    const base = runFor(origin);
    const run: KitRun = { ...base, parameters: {
      ...base.parameters,
      pages: [...(base.parameters.pages ?? []), { task: "narrow", match: "{as}/review/*", commands:
        mode === "unmarked" ? [["click", "id", "allow"]] : [["click", "id", "continue"], ["final-review"], ["click", "id", "allow"]] }],
      addresses: { ...base.parameters.addresses, reviewEntry: "{as}/review/{sessionId}" },
      routes: {
        ...base.parameters.routes,
        reviewRead: {
          method: "POST", url: "{as}/read/{sessionId}", as: "owner",
          body: { selection: "{ownerNarrowing?}" },
          returns: { reviewDigest: "$.reviewDigest" },
        },
        reviewDecision: { method: "POST", url: "{as}/decide/{sessionId}", as: "owner", body: { revision: "{reviewDigest}" } },
      },
    } };
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const body = await request.json();
      if (request.url === `${origin}/read/session-fixture`) {
        calls.push("read");
        if (marked) assert.match(JSON.stringify(body), /second/u);
        return Response.json({ reviewDigest: marked ? "fixture-final" : "fixture-initial" });
      }
      assert.equal(request.url, `${origin}/decide/session-fixture`);
      assert.deepEqual(body, { revision: "fixture-initial" });
      calls.push("stale-route");
      return Response.json({ error: "stale_review" }, { status: 409 });
    });
    const family = authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run });
    assert.ok(family.review);
    const result = family.review(entry, mode === "no-choice" ? undefined : { streams: { second: null } }, callback);
    if (failure) {
      await assert.rejects(result, mode === "refused"
        ? (error: unknown) => error instanceof OwnerPageRefusal
        : (error: unknown) => error instanceof CaseStop && /narrow: final-review/u.test(error.outcome.reason.text));
      assert.deepEqual(calls, ["open", "choice"]);
      return;
    }
    const review = await result;
    assert.ok(review);
    assert.equal(review.renderedHtml, marked ? "One field" : "Two fields");
    assert.equal(review.revision, marked ? "fixture-final" : "fixture-initial");
    if (marked) assert.ok(review.earlierSteps?.some(({ label }) => label.text === "Two fields"));
    const finished = await review.finish(mode === "deny" ? "decline" : "approve", mode === "stale" ? "fixture-initial" : review.revision);
    if (mode === "stale") {
      assert.equal(finished.status, 409);
      assert.deepEqual(calls, ["open", "choice", "read", "stale-route"]);
    } else {
      assert.equal(new URL(finished.headers.get("location") ?? "").searchParams.get("state"), callback.state);
      assert.deepEqual(calls, ["open", ...(marked ? ["choice"] : []), "read", mode === "unmarked" ? "narrow" : mode === "deny" ? "deny" : "approve"]);
    }
  });
}
