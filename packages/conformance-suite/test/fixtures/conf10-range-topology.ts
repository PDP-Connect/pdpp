// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Only a synthetic evidence fixture. These labels are not attestations or a runtime adapter.
type Context = {
  readonly release: string;
  readonly surface: string;
  readonly transaction: string;
};

type RangeBounds = {
  readonly first: number;
  readonly last: number;
  readonly total: number;
};

export interface RangeFixture {
  readonly declared?: {
    readonly origin: "fixture-catalog";
    readonly context: Context;
    readonly ranges: "supported" | "unsupported";
  };
  readonly observed?: {
    readonly origin: "fixture-client";
    readonly context: Context;
    readonly complete: boolean;
    readonly status: number;
    readonly advertisesBytes: boolean;
    readonly returnedLength: number;
    readonly range?: RangeBounds;
    readonly observedFullFallback?: boolean;
  };
}

type RangeDisposition = "observed" | "contradiction" | "missing" | "unsupported-fixture";
type TopologyDisposition = "observed" | "missing" | "co-located-fixture";

function matches(left: Context, right: Context): boolean {
  return left.release.length > 0 && left.release === right.release &&
    left.surface.length > 0 && left.surface === right.surface &&
    left.transaction.length > 0 && left.transaction === right.transaction;
}

export function classifySyntheticRange({ declared, observed }: RangeFixture): RangeDisposition {
  if (
    !declared || !observed || declared.origin !== "fixture-catalog" ||
    observed.origin !== "fixture-client" || observed.complete !== true ||
    !matches(declared.context, observed.context)
  ) {
    return "missing";
  }
  if (observed.status === 206) {
    if (declared.ranges !== "supported" || !observed.advertisesBytes) {
      return "contradiction";
    }
    const { range, returnedLength } = observed;
    return range && [range.first, range.last, range.total, returnedLength].every(Number.isSafeInteger) &&
      range.first >= 0 && range.first <= range.last && range.last < range.total &&
      returnedLength === range.last - range.first + 1
      ? "observed"
      : "contradiction";
  }
  if (declared.ranges === "unsupported" && observed.status === 200 &&
      observed.observedFullFallback === true && !observed.advertisesBytes && !observed.range &&
      Number.isSafeInteger(observed.returnedLength) && observed.returnedLength >= 0) {
    return "unsupported-fixture";
  }
  return "missing";
}

type Topology = Context & {
  readonly deployment: string;
  readonly topology: "co-located" | "separated";
};

type ExchangeObservation = {
  readonly topology: Topology;
  readonly event: string;
  readonly sequence: number;
  readonly link: string;
  readonly redirect: string;
};

export interface SeparatedFixture {
  readonly topology: Topology;
  readonly send?: ExchangeObservation & {
    readonly origin: "fixture-rs-observer";
    readonly side: "send";
  };
  readonly receive?: ExchangeObservation & {
    readonly origin: "fixture-as-observer";
    readonly side: "receive";
  };
}

function matchesTopology(left: Topology, right: Topology): boolean {
  return matches(left, right) && left.deployment.length > 0 &&
    left.deployment === right.deployment && left.topology === right.topology;
}

export function matchSyntheticSeparatedExchange({ topology, send, receive }: SeparatedFixture): TopologyDisposition {
  if (!matchesTopology(topology, topology)) {
    return "missing";
  }
  if (topology.topology === "co-located") {
    return send || receive ? "missing" : "co-located-fixture";
  }
  if (
    !send || !receive || send.origin !== "fixture-rs-observer" || receive.origin !== "fixture-as-observer" ||
    send.side !== "send" || receive.side !== "receive" ||
    !matchesTopology(topology, send.topology) || !matchesTopology(topology, receive.topology) ||
    send.event.length === 0 || receive.event.length === 0 || send.event === receive.event ||
    !Number.isSafeInteger(send.sequence) || !Number.isSafeInteger(receive.sequence) ||
    send.sequence < 0 || send.sequence >= receive.sequence ||
    send.link.length === 0 || send.link !== receive.link ||
    send.redirect.length === 0 || send.redirect !== receive.redirect
  ) {
    return "missing";
  }
  return "observed";
}
