// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How far the run has moved the product's clock, so the browser's own clock can follow it. A page that signs a
// request in the owner's name stamps it with the browser's time; the product reads that stamp against its own moved
// clock and refuses it as expired or not yet valid, so the owner's page could not start once a case moved the clock.

import { isBootCredentialAdoptionError } from "../boot-adoption-error.ts";

let movedMs = 0;

/** The milliseconds the product's clock is ahead of (positive) or behind (negative) the machine's. */
export const productClockOffsetMs = (): number => movedMs;

/** Record a clock move the product made: `advance` seconds forward, or `setBack` seconds back. */
export function recordClockMove(move: { readonly advance: number } | { readonly setBack: number }): void {
  movedMs += ("advance" in move ? move.advance : -move.setBack) * 1000;
}

/**
 * Take the product's clock back to the machine's when a case ends, pass or fail: the next case, which may share the
 * instance, then starts on a clock the run has not moved. The launcher moves the clock of a running product only, so a
 * product the case left stopped is started first. A clock that cannot be taken back is thrown, never ignored: every
 * later verdict would rest on it.
 */
export async function restoreProductClock(channel: {
  readonly moveClock: (move: { readonly advance: number } | { readonly setBack: number }) => Promise<void>;
  readonly startAgain: () => Promise<void>;
} | undefined): Promise<void> {
  const seconds = Math.round(Math.abs(movedMs) / 1000);
  if (channel === undefined || seconds < 1) return;
  const back = movedMs > 0 ? { setBack: seconds } : { advance: seconds };
  try {
    await channel.moveClock(back);
  } catch (error) {
    if (isBootCredentialAdoptionError(error)) throw error;
    await channel.startAgain();
    await channel.moveClock(back);
  }
}

/** A new case starts on a product whose clock the run has not moved. */
export function resetProductClock(): void {
  movedMs = 0;
}

/** Script a page runs before its own scripts: `Date` reads the product's time. */
export const clockShimScript = (offsetMs: number): string =>
  offsetMs === 0
    ? ""
    : `(() => { const Real = Date; const offset = ${offsetMs}; ` +
      "class Shifted extends Real { constructor(...a) { if (a.length === 0) super(Real.now() + offset); else super(...a); } static now() { return Real.now() + offset; } } " +
      "globalThis.Date = Shifted; })();";
