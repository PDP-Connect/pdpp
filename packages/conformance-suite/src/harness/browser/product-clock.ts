// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How far the run has moved the product's clock, so the browser's own clock can follow it. A page that signs a
// request in the owner's name stamps it with the browser's time; the product reads that stamp against its own moved
// clock and refuses it as expired or not yet valid, so the owner's page could not start once a case moved the clock.

let movedMs = 0;

/** The milliseconds the product's clock is ahead of (positive) or behind (negative) the machine's. */
export const productClockOffsetMs = (): number => movedMs;

/** Record a clock move the product made: `advance` seconds forward, or `setBack` seconds back. */
export function recordClockMove(move: { readonly advance: number } | { readonly setBack: number }): void {
  movedMs += ("advance" in move ? move.advance : -move.setBack) * 1000;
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
