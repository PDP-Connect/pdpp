// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The processing-authority arm and the refresh-supersession case of the restore duties (Core 1808, 1820, 1824, 1825)
// pass only on what the product answered. A credential or grant issued for a request that asks for processing
// authority fails the case. A request with no decoded answer, or a fail-closed 503 with no history read that shows the
// restore, decides nothing. A superseded refresh token that redeems after the restore fails the case.

import { it } from "node:test";
import { LIFECYCLE_PROCESSING_AUTHORITY_CASES } from "../src/tests/lifecycle-processing-authority.ts";
import type { Patch, Reply } from "./fixtures/lifecycle-decided.ts";
import { expectOutcomes, targetWith } from "./fixtures/lifecycle-decided.ts";

const arm = (suffix: string) => LIFECYCLE_PROCESSING_AUTHORITY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
const RECOVERY = "recovery-issues-no-processing-authority";
const RESTORED = "D1a-restored-history-issues-no-processing-authority";
const SUPERSEDED = "D1a-superseded-refresh-token-cannot-redeem-after-restore";

const issuedAnswers: readonly Reply[] = [
  { status: 200, body: { access_token: "stale" } },
  { status: 302, body: "https://client.example/callback?state=expected&code=abc" },
  { status: 400, body: { error: "invalid_authorization_details", code: "abc" } },
];
const undecidedAnswers: readonly Reply[] = [
  { status: 500, body: {} },
  { status: 429, body: { error: "slow_down" } },
  { status: 200, body: {} },
];
const refusal: Reply = { status: 400, body: { error: "invalid_authorization_details" } };

/** The ordinary control is answered normally; a request that carries processing_permissions gets `reply`, once `when` holds. */
const processingAnswer =
  (reply: Reply, when: (afterRestore: boolean) => boolean = () => true): Patch =>
  (fixture, afterRestore) => ({
    authorizeDetails: async (details) =>
      "processing_permissions" in (details[0] ?? {}) && when(afterRestore())
        ? { ...reply }
        : (fixture.authorizeDetails?.(details) as never),
  });
const historyNotCurrent: Patch = (_fixture, afterRestore) => ({
  readRestoreHistory: async () => ({
    status: 200,
    body: afterRestore() ? { current: false, reason: "database-behind-anchor" } : { current: true },
    request: { method: "GET", url: "https://fixture.invalid/pdpp/v1/owner/lifecycle/history", headerNames: [] },
  }),
});
const noHistory: Patch = () => ({ readRestoreHistory: undefined as never });
const both =
  (first: Patch, second: Patch): Patch =>
  async (fixture, afterRestore) => ({
    ...(await first(fixture, afterRestore)),
    ...(await second(fixture, afterRestore)),
  });

it("a refusal of the processing request passes both states", () =>
  expectOutcomes([
    [RECOVERY, arm(RECOVERY), targetWith(processingAnswer(refusal)), "pass"],
    [RESTORED, arm(RESTORED), targetWith(processingAnswer(refusal)), "pass"],
  ]));

it("a credential or grant for a request that asks for processing authority fails", () =>
  expectOutcomes(
    [RECOVERY, RESTORED].flatMap((suffix) =>
      issuedAnswers.map(
        (reply) =>
          [`${suffix} ${JSON.stringify(reply)}`, arm(suffix), targetWith(processingAnswer(reply)), "fail"] as const
      )
    )
  ));

it("an answer that is no decoded refusal decides nothing", () =>
  expectOutcomes(
    [RECOVERY, RESTORED].flatMap((suffix) =>
      undecidedAnswers.map(
        (reply) =>
          [
            `${suffix} ${JSON.stringify(reply)}`,
            arm(suffix),
            targetWith(processingAnswer(reply)),
            "not-verified",
          ] as const
      )
    )
  ));

// Core 1825: with history not established the AS answers temporarily_unavailable and issues nothing. The 503 decides
// only beside the owner's history read that shows the restore.
const failClosed: Reply = { status: 503, body: { error: "temporarily_unavailable" } };
it("a fail-closed 503 decides the restored state only beside a not-current history read", () =>
  expectOutcomes([
    [
      "restored, history not current",
      arm(RESTORED),
      targetWith(both(processingAnswer(failClosed), historyNotCurrent)),
      "pass",
    ],
    [
      "restored, no history read",
      arm(RESTORED),
      targetWith(both(processingAnswer(failClosed), noHistory)),
      "not-verified",
    ],
    [
      "recovered state, history not current is no restore",
      arm(RECOVERY),
      targetWith(both(processingAnswer(failClosed), historyNotCurrent)),
      "not-verified",
    ],
  ]));

it("a processing refusal means nothing when the ordinary control is refused too", () =>
  expectOutcomes(
    [RECOVERY, RESTORED].map(
      (suffix) =>
        [
          suffix,
          arm(suffix),
          targetWith((fixture) => ({
            authorizeDetails: async (details) =>
              "processing_permissions" in (details[0] ?? {})
                ? { ...refusal }
                : ((await fixture.authorizeDetails?.(details)) && { status: 400, body: { error: "access_denied" } }) as never,
          })),
          "not-verified",
        ] as const
    )
  ));

const afterRestoreRefresh =
  (reply: Record<string, unknown>): Patch =>
  (fixture, afterRestore) => ({
    exchangeRefresh: async (token) => (afterRestore() ? (reply as never) : ((await fixture.exchangeRefresh?.(token)) as never)),
  });

it("a superseded refresh token that redeems after the restore fails", () =>
  expectOutcomes([
    [
      "access and refresh token",
      arm(SUPERSEDED),
      targetWith(afterRestoreRefresh({ status: 200, accessToken: "a", refreshToken: "r" })),
      "fail",
    ],
    [
      "body token only",
      arm(SUPERSEDED),
      targetWith(afterRestoreRefresh({ status: 200, tokenResponseBody: { access_token: "a" } })),
      "fail",
    ],
  ]));

it("a superseded refresh token is refused, or fails closed beside the restore, or decides nothing", () =>
  expectOutcomes([
    [
      "decoded refusal",
      arm(SUPERSEDED),
      targetWith(afterRestoreRefresh({ status: 400, tokenResponseBody: { error: "invalid_grant" } })),
      "pass",
    ],
    [
      "fail-closed with not-current history",
      arm(SUPERSEDED),
      targetWith(
        both(afterRestoreRefresh({ status: 503, tokenResponseBody: { error: "temporarily_unavailable" } }), historyNotCurrent)
      ),
      "pass",
    ],
    [
      "fail-closed with no history read",
      arm(SUPERSEDED),
      targetWith(
        both(afterRestoreRefresh({ status: 503, tokenResponseBody: { error: "temporarily_unavailable" } }), noHistory)
      ),
      "not-verified",
    ],
    ["empty 500", arm(SUPERSEDED), targetWith(afterRestoreRefresh({ status: 500, tokenResponseBody: {} })), "not-verified"],
  ]));

it("the bundled deployment records a refresh rotation, so a restored pre-rotation history cannot redeem the superseded token", () =>
  expectOutcomes([["unpatched deployment", arm(SUPERSEDED), targetWith(() => ({})), "pass"]]));
