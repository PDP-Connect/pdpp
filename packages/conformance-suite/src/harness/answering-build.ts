// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which build answered: the build a server reports in its own health reply, compared to the build the run declares it
// measured. A pass that must describe the deployed product (not a fixture) rests on this comparison being equal.
// Pattern: lifecycle-case.ts lifecycleProvenance (a provenance note carried on the pass).

import type { Evidence } from "../report/result.ts";
import { request } from "./http.ts";

/** The build the run declares for the server: its commit and whether tracked files differed from it. */
export interface DeclaredBuild {
  readonly commit: string;
  readonly dirty: boolean;
}

/** The build a server reports in its health reply (`build`), with where the server got it. */
export interface AnsweredBuild {
  readonly commit: string;
  readonly dirty: boolean;
  /** "embedded" (written at build time), "git" (read at start-up), or "launcher" (set by whoever started it). */
  readonly source: BuildSource;
}

const BUILD_SOURCES = ["embedded", "git", "launcher"] as const;
export type BuildSource = (typeof BUILD_SOURCES)[number];
const isBuildSource = (value: unknown): value is BuildSource => BUILD_SOURCES.some((source) => source === value);

export type BuildComparison =
  | { readonly kind: "equal"; readonly declared: DeclaredBuild; readonly answered: AnsweredBuild }
  | { readonly kind: "different"; readonly declared: DeclaredBuild; readonly answered: AnsweredBuild }
  | { readonly kind: "launcher-declared"; readonly declared: DeclaredBuild; readonly answered: AnsweredBuild }
  | { readonly kind: "absent"; readonly why: string; readonly declared?: DeclaredBuild };

export interface MeasuredBuild {
  readonly comparison: BuildComparison;
  /** The health exchange the answer was read from, when a reply came. */
  readonly evidence?: Evidence;
  /** What the health reply says about the process that answered it, when a 200 reply came. */
  readonly reading?: HealthReading;
}

/** One health reply as read: where it was sent, when, and what it says about the process that answered it. */
export interface HealthReading {
  readonly origin: string;
  /** The server's own public key (`identity.publicKey`), when it reports one. */
  readonly publicKey?: string;
  readonly receivedAt: number;
  readonly sentAt: number;
  /** Whole seconds since the answering process started (`uptime`), when it reports them. */
  readonly uptimeSeconds?: number;
}

function readingOf(origin: string, sentAt: number, receivedAt: number, health: unknown): HealthReading {
  const { identity, uptime } = (typeof health === "object" && health !== null ? health : {}) as {
    identity?: unknown;
    uptime?: unknown;
  };
  const publicKey =
    typeof identity === "object" && identity !== null ? (identity as { publicKey?: unknown }).publicKey : undefined;
  return {
    origin,
    sentAt,
    receivedAt,
    ...(typeof publicKey === "string" && publicKey.length > 0 && { publicKey }),
    ...(typeof uptime === "number" && Number.isSafeInteger(uptime) && uptime >= 0 && { uptimeSeconds: uptime }),
  };
}

/** Read a health route once. Undefined when no 200 reply came; never throws. */
export async function readHealth(
  healthUrl: string | undefined,
  fetchImpl?: typeof fetch
): Promise<{ readonly reading: HealthReading; readonly evidence: Evidence } | undefined> {
  if (!healthUrl) {
    return undefined;
  }
  try {
    const url = new URL(healthUrl);
    const sentAt = Date.now();
    const reply = await request(url.origin, url.pathname, fetchImpl ? { fetch: fetchImpl } : {});
    return reply.status === 200
      ? { reading: readingOf(url.origin, sentAt, Date.now(), reply.json), evidence: reply.evidence }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the health replies describe the process that gave the deciding replies, across a restart the case caused.
 * Undefined when they do; otherwise the reason. The health route must be on the origin every deciding reply came from;
 * the server must report the same public key before the interruption and after the deciding reads; and the process
 * that answered after must have started later than the one that answered before, and not before the interruption.
 * `uptime` is in whole seconds, so each start is known to within a second and the comparison allows for that.
 */
export function answeringProcessTie(input: {
  readonly decidingOrigins: readonly (string | undefined)[];
  readonly before: HealthReading | undefined;
  readonly after: HealthReading | undefined;
  readonly interruptedAt: number;
}): string | undefined {
  const { decidingOrigins, before, after, interruptedAt } = input;
  if (!(before && after)) {
    return "The health route was not read both before the interruption and after the deciding replies.";
  }
  if (decidingOrigins.length === 0 || decidingOrigins.some((origin) => origin !== after.origin)) {
    return "The health route is not on the origin that gave the deciding replies.";
  }
  if (before.origin !== after.origin) {
    return "The two health reads were made on different origins.";
  }
  if (!(before.publicKey && after.publicKey)) {
    return "The health reply reports no server public key to tie the two reads to one server.";
  }
  if (before.publicKey !== after.publicKey) {
    return "The server reported a different public key after the interruption than before it.";
  }
  if (before.uptimeSeconds === undefined || after.uptimeSeconds === undefined) {
    return "The health reply reports no uptime, so the restart cannot be seen in it.";
  }
  const beforeStartedBy = before.receivedAt - before.uptimeSeconds * 1000;
  const afterStartedFrom = after.sentAt - (after.uptimeSeconds + 1) * 1000;
  const afterStartedBy = after.receivedAt - after.uptimeSeconds * 1000;
  if (afterStartedFrom < beforeStartedBy || afterStartedBy < interruptedAt) {
    return "The health reply does not show a process that started after the interruption.";
  }
  return undefined;
}

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * The `build` member of a health reply, or undefined when it is not a commit, a dirty flag and a known source. Every member
 * kept is validated, so the comparison can be published without text the target chose.
 */
export function answeredBuildOf(health: unknown): AnsweredBuild | undefined {
  if (typeof health !== "object" || health === null) {
    return undefined;
  }
  const { build } = health as { build?: unknown };
  if (typeof build !== "object" || build === null) {
    return undefined;
  }
  const { commit, dirty, source } = build as { commit?: unknown; dirty?: unknown; source?: unknown };
  if (typeof commit !== "string" || !COMMIT.test(commit) || typeof dirty !== "boolean" || !isBuildSource(source)) {
    return undefined;
  }
  return { commit, dirty, source };
}

/**
 * Equal only when the commit and the dirty flag both match and the server measured its own build. A build the launcher
 * declared to the server is what the launcher said, not what the server ran, so it is kept apart and never equal.
 */
export function compareBuild(
  declared: DeclaredBuild | undefined,
  answered: AnsweredBuild | undefined
): BuildComparison {
  if (!declared) {
    return { kind: "absent", why: "The run declares no build for the server." };
  }
  if (!answered) {
    return { kind: "absent", why: "The answering server reported no build.", declared };
  }
  if (answered.source === "launcher") {
    return { kind: "launcher-declared", declared, answered };
  }
  return answered.commit === declared.commit && answered.dirty === declared.dirty
    ? { kind: "equal", declared, answered }
    : { kind: "different", declared, answered };
}

const describe = (build: { readonly commit: string; readonly dirty: boolean }) =>
  `${build.commit}${build.dirty ? " (dirty)" : ""}`;

/** One line for the report: what was compared and how it came out. */
export function comparisonNote(comparison: BuildComparison): string {
  switch (comparison.kind) {
    case "absent":
      return comparison.why;
    case "equal":
      return `The answering server reported build ${describe(comparison.answered)} (${comparison.answered.source}), equal to the run's declared build.`;
    case "different":
      return `The answering server reported build ${describe(comparison.answered)} (${comparison.answered.source}); the run declares ${describe(comparison.declared)}.`;
    default:
      return `The answering server reported build ${describe(comparison.answered)} as declared by its launcher, not measured from the build; the run declares ${describe(comparison.declared)}.`;
  }
}

/** Read the answering server's health reply once and compare its build to the declared one. Never throws. */
export async function measureAnsweringBuild(
  healthUrl: string | undefined,
  declared: DeclaredBuild | undefined,
  fetchImpl?: typeof fetch
): Promise<MeasuredBuild> {
  if (!declared) {
    return { comparison: compareBuild(undefined, undefined) };
  }
  if (!healthUrl) {
    return {
      comparison: { kind: "absent", why: "The target names no health route for the answering server.", declared },
    };
  }
  try {
    const url = new URL(healthUrl);
    const sentAt = Date.now();
    const reply = await request(url.origin, url.pathname, fetchImpl ? { fetch: fetchImpl } : {});
    if (reply.status !== 200) {
      return {
        comparison: {
          kind: "absent",
          why: `The answering server's health route answered HTTP ${reply.status}.`,
          declared,
        },
        evidence: reply.evidence,
      };
    }
    return {
      comparison: compareBuild(declared, answeredBuildOf(reply.json)),
      evidence: reply.evidence,
      reading: readingOf(url.origin, sentAt, Date.now(), reply.json),
    };
  } catch {
    return {
      comparison: {
        kind: "absent",
        why: "The answering server's health route could not be read.",
        declared,
      },
    };
  }
}
