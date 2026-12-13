// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A route inventory and observations for a disposable fixture only. A recorded fixture is not an observation of a
 * deployed product, a declaration of supported product routes, or a conformance verdict. No HTTP is sent here.
 */
export interface AuthorizationEntry {
  readonly name: string;
  readonly binding: "interactive" | "pushed" | "noninteractive";
  readonly route: string;
}

export interface AuthorizationEntryInventory {
  readonly kind: "synthetic";
  readonly release: string;
  /** Fixture identity of the catalogue's observer, separate from the transaction observers. */
  readonly observer: string;
  readonly entries: readonly AuthorizationEntry[];
}

export interface AuthorizationEntryEvent {
  readonly release: string;
  readonly transaction: string;
  readonly entry: string;
  /** The disposable recorder's shared strictly increasing sequence, not inferred wall time. */
  readonly sequence: number;
  readonly observer: string;
  readonly kind: "public-validated" | "owner-authenticated" | "owner-resolved" | "owner-reviewed" | "client-observed";
  /** A categorical visibility observation only. Contents, human account and credential data are not captured. */
  readonly diagnostic?: "observed" | "not-observed";
}

export interface AuthorizationEntryCapture {
  readonly release: string;
  readonly entry: string;
  readonly binding: AuthorizationEntry["binding"];
  readonly route: string;
  readonly transaction: string;
  readonly events: readonly AuthorizationEntryEvent[];
}

type OpenReason =
  | "missing-capture"
  | "ambiguous-capture"
  | "unjoined-event"
  | "unordered-observations"
  | "shared-observer"
  | "incomplete-observations";

interface EntrySummary extends AuthorizationEntry {
  readonly status: "recorded" | "open";
  readonly reason?: OpenReason;
  readonly clientSequence?: readonly number[];
  readonly ownerSequence?: readonly number[];
  readonly resolutionSequence?: number;
  readonly diagnosticVisibility?: {
    readonly client: "observed" | "not-observed" | "unknown";
    readonly owner: "observed" | "not-observed" | "unknown";
  };
}

interface EntryInventorySummary {
  readonly kind: "synthetic";
  readonly status: "complete" | "open";
  readonly reason?: "invalid-inventory" | "unlisted-capture";
  readonly entries: readonly EntrySummary[];
}

const visible = (events: readonly AuthorizationEntryEvent[]): "observed" | "not-observed" | "unknown" =>
  events.some((event) => event.diagnostic === "observed")
    ? "observed"
    : events.length > 0 && events.every((event) => event.diagnostic === "not-observed")
      ? "not-observed"
      : "unknown";

function summarizeEntry(
  inventory: AuthorizationEntryInventory,
  entry: AuthorizationEntry,
  captures: readonly AuthorizationEntryCapture[]
): EntrySummary {
  const open = (reason: OpenReason): EntrySummary => ({ ...entry, status: "open", reason });
  const [capture, second] = captures.filter((item) => item.entry === entry.name);
  if (!capture) {
    return open("missing-capture");
  }
  if (second) {
    return open("ambiguous-capture");
  }
  const { events, release, transaction } = capture;
  if (
    release !== inventory.release ||
    capture.binding !== entry.binding ||
    capture.route !== entry.route ||
    !transaction.trim() ||
    events.some((event) => event.release !== release || event.transaction !== transaction || event.entry !== entry.name)
  ) {
    return open("unjoined-event");
  }
  let previous = 0;
  for (const { sequence } of events) {
    if (!Number.isSafeInteger(sequence) || sequence <= previous) {
      return open("unordered-observations");
    }
    previous = sequence;
  }

  const validation = events.filter((event) => event.kind === "public-validated");
  const authentication = events.filter((event) => event.kind === "owner-authenticated");
  const resolution = events.filter((event) => event.kind === "owner-resolved");
  const review = events.filter((event) => event.kind === "owner-reviewed");
  const client = events.filter((event) => event.kind === "client-observed");
  const owner = events.filter((event) => event.kind.startsWith("owner-"));
  const groups = [validation, client, owner].map((channel) => new Set(channel.map(({ observer }) => observer)));
  const sources = new Set([inventory.observer]);
  for (const group of groups) {
    for (const observer of group) {
      if (!observer.trim() || sources.has(observer)) {
        return open("shared-observer");
      }
      sources.add(observer);
    }
  }

  const start = validation[0]?.sequence;
  const before = client[0]?.sequence;
  if (validation.length !== 1 || start === undefined || before === undefined || start >= before) {
    return open("incomplete-observations");
  }
  const sequences = {
    clientSequence: client.map(({ sequence }) => sequence),
    ownerSequence: owner.map(({ sequence }) => sequence),
    diagnosticVisibility: { client: visible(client), owner: visible(review) },
  };
  if (entry.binding === "noninteractive") {
    // This fixture form intentionally has no owner interaction; it supplies no resolution claim.
    return owner.length === 0 ? { ...entry, ...sequences, status: "recorded" } : open("incomplete-observations");
  }

  const authenticatedAt = authentication[0]?.sequence;
  const resolvedAt = resolution[0]?.sequence;
  const reviewedAt = review[0]?.sequence;
  const lastClient = client.at(-1)?.sequence;
  if (
    authentication.length !== 1 ||
    resolution.length !== 1 ||
    review.length !== 1 ||
    authenticatedAt === undefined ||
    resolvedAt === undefined ||
    reviewedAt === undefined ||
    lastClient === undefined ||
    !(before < authenticatedAt && authenticatedAt < resolvedAt && resolvedAt < reviewedAt && reviewedAt < lastClient)
  ) {
    return open("incomplete-observations");
  }
  return { ...entry, ...sequences, status: "recorded", resolutionSequence: resolvedAt };
}

export function summarizeSyntheticAuthorizationEntries(
  inventory: AuthorizationEntryInventory,
  captures: readonly AuthorizationEntryCapture[]
): EntryInventorySummary {
  const names = new Set(inventory.entries.map(({ name }) => name));
  if (
    inventory.kind !== "synthetic" ||
    !inventory.release.trim() ||
    !inventory.observer.trim() ||
    names.size === 0 ||
    names.size !== inventory.entries.length ||
    inventory.entries.some(({ name, route }) => !name.trim() || !route.startsWith("/"))
  ) {
    return { kind: "synthetic", status: "open", reason: "invalid-inventory", entries: [] };
  }

  const entries = inventory.entries.map((entry) => summarizeEntry(inventory, entry, captures));
  if (captures.some(({ entry }) => !names.has(entry))) {
    return { kind: "synthetic", status: "open", reason: "unlisted-capture", entries };
  }
  return { kind: "synthetic", status: entries.some(({ status }) => status === "open") ? "open" : "complete", entries };
}
