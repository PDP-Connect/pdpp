// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

type Leg = {
  readonly scopeFingerprint: string;
  readonly visibleRows: number;
  readonly equalitySignalled: boolean;
  readonly orderingSignalled: boolean;
};

type Pair = {
  readonly unchanged: Leg;
  readonly hiddenChange: Leg;
  /** Synthetic write provenance and exact unchanged visible projection, independently captured. */
  readonly hiddenChangeOutsideScope: boolean;
  readonly sameVisibleProjection: boolean;
};

export interface SessionComparisonReceipt {
  readonly provenance: "independent-authorized-capture";
  readonly actor: "client-grant" | "owner-session";
  readonly effectiveScopeFingerprint: string;
  readonly populated: Pair;
  readonly empty: Pair;
}

const fingerprint = /^[a-f0-9]{64}$/u;

function matched(pair: Pair | undefined, scope: string, empty: boolean): pair is Pair {
  return pair?.sameVisibleProjection === true && pair.hiddenChangeOutsideScope === true &&
    pair.unchanged !== undefined && pair.hiddenChange !== undefined &&
    pair.unchanged.visibleRows === pair.hiddenChange.visibleRows &&
    [pair.unchanged, pair.hiddenChange].every((leg) =>
      leg.scopeFingerprint === scope &&
      Number.isSafeInteger(leg.visibleRows) &&
      (empty ? leg.visibleRows === 0 : leg.visibleRows > 0) &&
      typeof leg.equalitySignalled === "boolean" && typeof leg.orderingSignalled === "boolean"
    );
}

/** Compare categorical observations only. The receipt never contains a continuation token. */
export function judgeSessionComparison(
  receipt: SessionComparisonReceipt | undefined,
  actor: SessionComparisonReceipt["actor"]
) {
  if (receipt?.provenance !== "independent-authorized-capture" || receipt.actor !== actor ||
      !fingerprint.test(receipt.effectiveScopeFingerprint)) {
    return "not-run";
  }
  const scope = receipt.effectiveScopeFingerprint;
  const pairs = [receipt.populated, receipt.empty];
  const accepted = pairs.filter((pair, i) => matched(pair, scope, i === 1));
  if (accepted.some(({ unchanged, hiddenChange }) =>
    unchanged.equalitySignalled !== hiddenChange.equalitySignalled ||
    unchanged.orderingSignalled !== hiddenChange.orderingSignalled
  )) {
    return "fail";
  }
  return accepted.length === pairs.length ? "pass" : "not-run";
}
