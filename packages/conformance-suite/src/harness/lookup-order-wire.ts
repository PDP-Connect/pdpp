// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The wire half of lookup order (Core 8.L2234a, RS-9a): a client request that carries a `filter[...]` parameter is
// refused as `invalid_request` before the product looks anything up. The suite sends three requests of its own for one
// record read and compares the refusals: the filter on a record the store does not hold, the same request without the
// filter, and the filter on a record the store holds. When the first two draw different refusals and the first matches
// the third, the filter was refused first as far as any wire shows. When the first draws the refusal the unfiltered
// request draws, the record was looked up first, and that is a violation the wire shows.
//
// Only that half is observable. A product that looks the record up first and ignores the result gives the same wire,
// so a consistent wire never passes the record: the internal order stays on the statement list (round 5, question 2).

import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";

export interface LookupAnswer {
  readonly status: number;
  readonly code?: string;
}

export interface LookupWireLeg {
  readonly category: "detail-filter";
  /** The filter on a record the store does not hold. */
  readonly filteredAbsent: LookupAnswer;
  /** The same request without the filter. */
  readonly plainAbsent: LookupAnswer;
  /** The filter on a record the store holds: the refusal the filter alone draws. */
  readonly filteredPresent: LookupAnswer;
}

export interface LookupWireReceipt {
  readonly provenance: "suite-observed";
  readonly legs: readonly LookupWireLeg[];
}

const same = (left: LookupAnswer, right: LookupAnswer) => left.status === right.status && left.code === right.code;
const FILTER_REFUSAL: LookupAnswer = { status: 400, code: "invalid_request" };
const source = "Suite's own requests on one record read";

const INTERNAL = reason.input(
  INPUT.statementList,
  "The resource server's statement of the order in which it looks a record up and refuses a client filter; the wire shows the filter refused first, but a product that looked the record up and ignored the result draws the same refusals, so only the statement can close the internal order."
);

/**
 * What the wire half decides. A violation is a `fail`; a consistent wire is a `not-run` that names the internal order
 * as the remainder; a pair that cannot tell the orders apart is a `not-run` that names the pair the suite could not get.
 */
export function judgeLookupWire(receipt: LookupWireReceipt | undefined): AssertionOutcome | undefined {
  if (receipt?.provenance !== "suite-observed" || !Array.isArray(receipt.legs)) {
    return undefined;
  }
  const [leg] = receipt.legs.filter(({ category }) => category === "detail-filter");
  if (!leg) {
    return undefined;
  }
  const { filteredAbsent, plainAbsent, filteredPresent } = leg;
  // The pair tells the orders apart only when the filter alone is refused and the absent record draws another refusal.
  if (!same(filteredPresent, FILTER_REFUSAL) || plainAbsent.status < 400 || plainAbsent.status >= 500 || same(plainAbsent, FILTER_REFUSAL)) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "lookup-order-distinguishing-pair",
        "A filtered read of a held record refused as invalid_request, and an unfiltered read of an absent record refused with a different 4xx, so the two orders draw different refusals."
      ),
    };
  }
  if (same(filteredAbsent, plainAbsent)) {
    const detail = `A client read of an absent record with a filter was answered ${plainAbsent.status}${plainAbsent.code ? ` ${plainAbsent.code}` : ""}, the answer of the same read without the filter, not the ${FILTER_REFUSAL.status} ${FILTER_REFUSAL.code} the filter draws on a held record: the record was looked up before the filter was refused.`;
    return { outcome: "fail", detail, evidence: [{ source, observation: detail }] };
  }
  if (same(filteredAbsent, filteredPresent)) {
    return { outcome: "not-run", reason: INTERNAL };
  }
  return {
    outcome: "not-run",
    reason: reason.fixture(
      "lookup-order-distinguishing-pair",
      "The filtered read of an absent record drew an answer that is neither the filter's refusal nor the absent record's, so the wire does not show which came first."
    ),
  };
}
