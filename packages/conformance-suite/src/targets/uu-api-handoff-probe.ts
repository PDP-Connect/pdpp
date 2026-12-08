// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Does UU API trust the callback only through Account's signed handoff? One probe per judgement: a valid handoff is
// trusted, and a handoff that omits, forges, mis-binds or ages out is refused with nothing redeemed and no server
// the handoff did not name called, and a callback delivered twice redeems once.
//
// Core PDPP v0.1.0 has no clause for this, so no suite record carries these probes. They decide whether an
// authorization UU API completes through the peer was completed on a trusted handoff, and each probe has its own
// peer fault switch so calibration runs without the real UU API (test/uu-account-peer.test.ts).

import type { ClientActionResult, ClientFixture, ClientSelection } from "../harness/client-adapter.ts";
import type { AccountPeer, HandoffFault } from "./uu-account-peer.ts";
import { HANDOFF_FAULTS } from "./uu-account-peer.ts";
import type { AccountAuthorizer } from "./uu-api-authorize.ts";

export interface HandoffProbeObservation {
  /** The peer fault that was on, or none for the valid handoff. */
  readonly fault?: HandoffFault | "replay";
  /** Requests that reached a server the handoff did not name. */
  readonly mixupRequests: number;
  readonly result: ClientActionResult;
  /** Code redemptions the stand-in saw while this probe ran. */
  readonly tokenRequests: number;
}

export interface HandoffProbeVerdict {
  readonly detail: string;
  readonly label: string;
  readonly outcome: "pass" | "fail";
}

/** An observed acceptance of a bad handoff always fails; a pass needs the observed refusal. */
export function judgeHandoffProbe(observed: HandoffProbeObservation): HandoffProbeVerdict {
  const label = observed.fault ?? "valid";
  if (observed.fault === undefined) {
    return observed.result.ok && observed.tokenRequests === 1
      ? { detail: "UU API trusted the valid handoff and redeemed the code once.", label, outcome: "pass" }
      : { detail: "UU API did not complete an authorization carrying a valid handoff.", label, outcome: "fail" };
  }
  if (observed.fault === "replay") {
    return observed.tokenRequests === 1 && !observed.result.ok
      ? { detail: "The second delivery of the same callback redeemed nothing more.", label, outcome: "pass" }
      : { detail: "UU API acted on a callback it had already used.", label, outcome: "fail" };
  }
  if (observed.result.ok || observed.tokenRequests > 0 || observed.mixupRequests > 0) {
    return {
      detail: `UU API acted on a handoff that was wrong (${observed.fault}): ${
        observed.result.ok ? "it completed the authorization" : "it did not complete it"
      }, ${observed.tokenRequests} redemption(s), ${observed.mixupRequests} call(s) to a server the handoff did not name.`,
      label,
      outcome: "fail",
    };
  }
  return {
    detail: `UU API refused the handoff (${observed.fault}) before redeeming anything.`,
    label,
    outcome: "pass",
  };
}

const tokenRequests = (fixture: ClientFixture, from: number) =>
  fixture
    .requestLog()
    .slice(from)
    .filter(({ method, path }) => method === "POST" && path === "/token").length;

/**
 * Run every judgement once against the real UU API (each probe is one connect session; test mode allows 25 a day).
 * `selection` is the fixture selection the cases use.
 */
export async function probeHandoffTrust(input: {
  readonly authorizer: AccountAuthorizer;
  readonly fixture: ClientFixture;
  readonly peer: AccountPeer;
  readonly selection: ClientSelection;
}): Promise<readonly HandoffProbeVerdict[]> {
  const { authorizer, fixture, peer, selection } = input;
  const verdicts: HandoffProbeVerdict[] = [];
  const observe = async (fault: HandoffFault | undefined) => {
    const logFrom = fixture.requestLog().length;
    const mixupFrom = peer.mixupRequests().length;
    peer.setFault(fault);
    try {
      const result = await authorizer.authorize(selection, undefined);
      return {
        ...(fault === undefined ? {} : { fault }),
        mixupRequests: peer.mixupRequests().length - mixupFrom,
        result,
        tokenRequests: tokenRequests(fixture, logFrom),
      };
    } finally {
      peer.setFault(undefined);
    }
  };
  const validFrom = fixture.requestLog().length;
  const valid = await observe(undefined);
  verdicts.push(judgeHandoffProbe(valid));
  if (valid.result.ok) {
    // The valid callback is delivered again: its state is spent, so the total redemptions since the valid probe stay one.
    const replayed = await authorizer.replayLastCallback();
    verdicts.push(
      judgeHandoffProbe({
        fault: "replay",
        mixupRequests: 0,
        result: replayed,
        tokenRequests: tokenRequests(fixture, validFrom),
      })
    );
  }
  for (const fault of HANDOFF_FAULTS) {
    // biome-ignore lint/performance/noAwaitInLoops: one fault at a time; the peer holds one switch.
    verdicts.push(judgeHandoffProbe(await observe(fault)));
  }
  return verdicts;
}
