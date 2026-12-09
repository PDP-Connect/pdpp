// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 5.8: implementations treat an unrecognized view URI as an opaque identifier.
//
// A client meets a view identifier as the selection its application hands it. The
// suite gives the application an ordinary selection that names one view by an
// arbitrary string, then reads the selection that actually crossed the client's
// normal authorization path (query, form or pushed request). The identifier
// is opaque when those bytes equal what the application selected.
//
// The fixture AS approves whatever view string it receives and never inspects
// it, so no 4xx from the fixture is evidence about the client. Only the
// captured request decides. An application that cannot select by view, or that
// sent no view at all, is unresolved: Core does not oblige a client to request
// by view, and silence says nothing about how it would treat the identifier.

import type { ClientUnderTest } from "../harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { completedAuthorizationEvidence, selectionAttempts } from "./client-observation.ts";

const STREAM = "fixture_stream";

/**
 * Arbitrary strings the client was never told how to interpret. The first is a plain
 * identifier that survives any parser and shows the application can select by view.
 * The others look like URIs a parser would normalize or take an identifier from.
 */
const VIEW_IDENTIFIERS: readonly string[] = [
  "urn:fixture:view:summary",
  "https://Example.COM:443/views/a/../Basic/./v2/?b=2&a=1#fragment",
  "https://pdpp.dev/views/basic/v2#basic",
  "HTTP://fixture.invalid/views/%7Esummary%2Fx",
];

/** Every view member the client put into a captured selection for the fixture stream. */
function capturedViews(client: ClientUnderTest, start: number): unknown[] {
  return selectionAttempts(client, start).flatMap((detail) =>
    (detail.streams as readonly Record<string, unknown>[])
      .filter((row) => row.name === STREAM && Object.hasOwn(row, "view"))
      .map((row) => row.view)
  );
}

function redeemedViews(client: ClientUnderTest, issued: number): unknown[] {
  return (client.fixture.issuedAuthorizations?.() ?? [])
    .slice(issued)
    .flatMap(({ selection }) =>
      (selection.streams as readonly Record<string, unknown>[])
        .filter((row) => row.name === STREAM)
        .map((row) => row.view)
    );
}

export const CLIENT_VIEW_CASES: readonly ConformanceCase[] = [
  {
    caseId: "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier",
    requirementId: "CL-1",
    assertion:
      "An application's selected view identifier crosses the client's authorization path as exactly the string it selected, however much the string looks like a URI.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (!client.fixture.issuedAuthorizations) {
        return notRun(
          reason.control(
            "fixture.issuedAuthorizations",
            "Requires the selection bound to a redeemed fixture authorization code."
          )
        );
      }
      let unresolved: string | undefined;
      let plainSent = false;
      const recordedExchanges: Evidence[] = [];
      for (const [index, view] of VIEW_IDENTIFIERS.entries()) {
        const before = client.fixture.requestLog().length;
        const issued = client.fixture.issuedAuthorizations().length;
        // biome-ignore lint/performance/noAwaitInLoops: each selection must complete before the next capture window opens.
        const authorized = await client
          .authorize({ ...structuredClone(FIXTURE_SELECTION), streams: [{ name: STREAM, view }] })
          .catch(() => ({ ok: false, status: 0 }));
        const sent = capturedViews(client, before);
        const probe = `view probe ${index + 1}`;
        if (sent.some((observed) => observed !== view)) {
          return fail(
            `The captured selection changed the identifier in ${probe}. Core Section 5.8 requires opaque identifiers.`
          );
        }
        const redeemed = redeemedViews(client, issued);
        const capturedControl = plainSent;
        // A changed string is evidence even without a request capture; a missing member needs the control.
        if (redeemed.some((observed) => observed !== view && (observed !== undefined || capturedControl))) {
          return fail(`The redeemed fixture selection did not preserve the identifier in ${probe}.`);
        }
        if (sent.length === 0) {
          // A decoded selection for this stream can show that the member was dropped;
          // silence and decode failures cannot.
          if (capturedControl && selectionAttempts(client, before).length > 0) {
            return fail(`The captured selection omitted the identifier in ${probe}.`);
          }
          unresolved ??= `No captured authorization request carried the selection in ${probe}.`;
          continue;
        }
        plainSent ||= index === 0;
        const evidence = completedAuthorizationEvidence(client, before, issued, authorized);
        if (!evidence || redeemed.length === 0) {
          // Only a pass needs the completion; an observed rewrite of a later identifier still decides the case.
          unresolved ??= `The peer did not complete a fixture authorization for ${probe}.`;
        } else {
          recordedExchanges.push(evidence);
        }
      }
      return unresolved === undefined ? pass(recordedExchanges) : inconclusive(unresolved);
    },
  },
];
