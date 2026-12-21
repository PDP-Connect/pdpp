// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The interruption of one revocation, for a product the run can crash and start again (the run's case channel): the
// suite sends the revocation itself, and when it armed the interruption, the product is killed once it acknowledged the
// request and the answer never reaches the caller (Core 2541: a retried delete must complete after such a stop). Also the
// product's clock, moved by the launcher's clock verb or, with none, waited out in real time up to a cap.

import { stop } from "../case-stop.ts";
import { CaseChannelError } from "../case-channel-client.ts";
import { publishedFailure } from "../published-failure.ts";

/** The part of the run's case channel the interruption uses. */
export interface InterruptionChannel {
  readonly crash: () => Promise<unknown>;
  readonly startAgain: (configuration?: Readonly<Record<string, unknown>>) => Promise<void>;
  readonly moveClock: (move: { readonly advance: number }) => Promise<void>;
}

export interface RevocationInterruption {
  readonly crashAfterNextRevocation: () => Promise<void>;
  readonly restart: () => Promise<void>;
  readonly advanceTo: (time: number) => Promise<void>;
  readonly crash: () => Promise<void>;
  /** Send the revocation; when the interruption is armed, the product is killed after it acknowledged and the answer is dropped. */
  readonly around: <T extends { readonly status: number }>(send: () => Promise<T>) => Promise<T>;
}

/** The longest move of the clock this control makes: it serves a pause between two requests, not a lifetime. */
const MOVE_CAP_MS = 5 * 60_000;

/** The longest real wait for a move of the clock when the launcher offers no clock verb. */
const REAL_WAIT_CAP_MS = 150_000;

async function action<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CaseChannelError) throw stop.control(`case-channel.${name}`, `The run could not ${name}: ${publishedFailure(error)}`);
    throw error;
  }
}

export function revocationInterruption(
  channel: InterruptionChannel,
  options: { readonly clock: boolean; readonly configuration: Readonly<Record<string, unknown>>; readonly now?: () => number }
): RevocationInterruption {
  const now = options.now ?? Date.now;
  let armed = false;
  let offsetMs = 0;
  return {
    crashAfterNextRevocation: async () => {
      armed = true;
    },
    crash: async () => {
      await action("crash", () => channel.crash());
    },
    restart: async () => {
      await action("start-again", () => channel.startAgain(options.configuration));
    },
    advanceTo: async (time) => {
      const ahead = time - (now() + offsetMs);
      if (ahead > MOVE_CAP_MS) {
        throw stop.control("tokens.controls.advanceBriefly", `A short move of the product's clock: ${Math.ceil(ahead / 1000)} s is past the ${MOVE_CAP_MS / 1000} s this control makes`);
      }
      if (ahead <= 0) return;
      if (options.clock) {
        const seconds = Math.ceil(ahead / 1000);
        await action("clock", () => channel.moveClock({ advance: seconds }));
        offsetMs += seconds * 1000;
        return;
      }
      if (ahead > REAL_WAIT_CAP_MS) {
        throw stop.control("tokens.controls.advanceTo", `A clock the suite can move: the launcher offers no clock verb, and ${Math.ceil(ahead / 1000)} s is past the real-time wait cap of ${REAL_WAIT_CAP_MS / 1000} s`);
      }
      await new Promise((done) => setTimeout(done, ahead));
    },
    around: async (send) => {
      if (!armed) return await send();
      armed = false;
      const answer = await send();
      // A refusal retained nothing: the product did not acknowledge, so nothing is killed after it. Any 2xx is an acknowledgement.
      if (answer.status < 200 || answer.status >= 300) return answer;
      await action("crash", () => channel.crash());
      throw new Error("The product was killed after it acknowledged the revocation; the answer was never delivered.");
    },
  };
}
