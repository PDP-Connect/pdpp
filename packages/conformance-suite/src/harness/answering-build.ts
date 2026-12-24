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
  readonly source: BuildSource | "header";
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
/** A configured header reports a build without claiming how it was obtained. */
export function headerBuildOf(value: string | null): AnsweredBuild | undefined {
  const match = /^(?:[^,+\s]+\+)?([0-9a-f]{40}|[0-9a-f]{64})([+.-]dirty)?$/u.exec(value?.trim() ?? "");
  if (!match?.[1]) return undefined;
  return { commit: match[1], dirty: match[2] !== undefined, source: "header" };
}

export const isBuildHeaderName = (value: unknown): value is string =>
  typeof value === "string" && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(value);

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
  fetchImpl?: typeof fetch,
  healthBuildHeader?: string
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
    const body = answeredBuildOf(reply.json);
    if (healthBuildHeader !== undefined) {
      if (!isBuildHeaderName(healthBuildHeader)) {
        return { comparison: { kind: "absent", why: "The configured build header name is invalid.", declared }, evidence: reply.evidence };
      }
      const reported = headerBuildOf(reply.headers.get(healthBuildHeader));
      if (!reported) {
        return { comparison: { kind: "absent", why: `The answering server did not report one valid build in header ${healthBuildHeader}.`, declared }, evidence: reply.evidence };
      }
      if (body && (reported.commit !== body.commit || reported.dirty !== body.dirty)) {
        return { comparison: { kind: "absent", why: `The answering server's build in header ${healthBuildHeader} disagrees with its body.`, declared }, evidence: reply.evidence };
      }
      // A matching launcher-declared body must not be promoted to an independently measured build.
      return { comparison: compareBuild(declared, body ?? reported), evidence: reply.evidence };
    }
    return { comparison: compareBuild(declared, body), evidence: reply.evidence };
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
