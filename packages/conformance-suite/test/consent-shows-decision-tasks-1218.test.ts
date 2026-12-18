// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite checks that the page the owner approved shows what the case asked for. Protected risk: that check looking only
// at the plain approve and deny tasks, so a decision taken by a task that carries a choice first (narrow, set an expiry,
// elect an identifier) ended "no capture of the consent page was taken" and the case never ran.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";

const shows = (task: string) => {
  const consentShows = (AuthorizationJourney.prototype as unknown as Record<string, (...args: unknown[]) => string | undefined>).consentShows as (...args: unknown[]) => string | undefined;
  const html = '<main data-source-id="src">Share <b>notes</b> from src</main>';
  return consentShows.call({ run: { parameters: {} } }, [{ phase: "before", task, url: "http://x/pdpp/authorize", html }], [{ name: "notes", fields: [], instanceIds: [] }], "src");
};

describe("consentShows", () => {
  for (const task of ["approve", "deny", "narrow", "set-expiry", "set-language", "elect-identifier", "approve-as-grantor"]) {
    it(`reads the page a ${task} task decided on`, () => assert.equal(shows(task), undefined));
  }
  it("still says no consent page was captured when no decision task ran", () => assert.match(String(shows("show")), /no capture of the consent page/u));
});
