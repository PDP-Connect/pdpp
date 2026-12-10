import { setTimeout as sleep } from "node:timers/promises";
import { stop } from "../harness/case-stop.ts";

/**
 * Cases that judge what happens after a grant ends ask for a grant that really ends a short time from now and then
 * wait for it in real time. Nothing moves a clock. The ending the case waits for is the one the product answered, not
 * the one the case asked for.
 */

/** The longest wait a case accepts. A product that answers a later ending leaves the case Not run. */
const LONGEST_REAL_WAIT_MS = 600_000;
/** Each judged read is made at least this long before the ending, or after it. */
const MARGIN_MS = 2000;
/** The ending must survive the issuing and one first read. */
const SETUP_MS = 1000;
const DEFAULT_LIFETIME_SECONDS = 30;
const LIFETIME_VARIABLE = "PDPP_CONFORMANCE_SHORT_GRANT_SECONDS";
const WHOLE_SECOND_MS = 1000;
const FRACTION = /\.\d+Z$/u;

/** How far ahead the case asks the grant to end. A tester may shorten it for a product that allows it. */
function requestedLifetimeMs(): number {
  const seconds = Number(process.env[LIFETIME_VARIABLE]);
  return (Number.isFinite(seconds) && seconds >= 1 ? seconds : DEFAULT_LIFETIME_SECONDS) * WHOLE_SECOND_MS;
}

/** The ending to request, as whole-second epoch milliseconds. */
export function requestedGrantEndingMs(): number {
  return Math.floor((Date.now() + requestedLifetimeMs()) / WHOLE_SECOND_MS) * WHOLE_SECOND_MS;
}

/** The ending to request, as a whole-second RFC 3339 instant. */
export function requestedGrantEnding(): string {
  return new Date(requestedGrantEndingMs()).toISOString().replace(FRACTION, "Z");
}

/**
 * The ending the product answered for the issued grant. The case is Not run when the product answered no ending, one
 * already past, or one further away than a test can wait.
 */
export function answeredGrantEnding(expiresAt: unknown): number {
  let ending = Number.NaN;
  if (typeof expiresAt === "number") {
    ending = expiresAt;
  } else if (typeof expiresAt === "string") {
    ending = Date.parse(expiresAt);
  }
  if (!Number.isFinite(ending) || ending <= Date.now() + SETUP_MS || ending > Date.now() + LONGEST_REAL_WAIT_MS) {
    throw stop.input(
      "grant-expiry-within-ten-minutes",
      "A grant that ends a few seconds after the owner approves, within ten minutes, as the client asked"
    );
  }
  return ending;
}

/** Wait in real time until the instant is past by the margin. Returns the time the wait ended. */
export async function waitPastEnding(ending: number): Promise<number> {
  const remaining = ending + MARGIN_MS - Date.now();
  if (remaining > 0) {
    await sleep(remaining);
  }
  return Date.now();
}
