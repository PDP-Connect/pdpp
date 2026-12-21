// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, notRun, pass } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { caseReading, maskedText } from "./reading-statement.ts";

/**
 * A reader's judgement of prose the product published. Core asks some servers to "describe" or "state" something and
 * defines no fields for it, so a person reads the product's words against the Core clause. The reader is not the
 * party that built the check.
 *
 * `proseDigest` binds the reading to the exact words read (`proseDigest(lines)`), so a reading of an older statement
 * can never decide a statement that has changed since.
 */
export type ReadingFinding = "affirmed" | "contradicted" | "not-stated";

export interface ProseReading {
  /** Per Core clause key the case asks about. */
  readonly findings: Readonly<Record<string, ReadingFinding>>;
  /** sha256 (hex) of the prose that was read: its lines joined by "\n". */
  readonly proseDigest: string;
  /** Who read it. */
  readonly reader: string;
}

/** Readings keyed by the reading name a case asks for (the `review:<name>` input). */
export type ProseReadings = Readonly<Record<string, ProseReading>>;

export const proseDigest = (lines: readonly string[]): string =>
  createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");

const FINDINGS: readonly ReadingFinding[] = ["affirmed", "contradicted", "not-stated"];

/** Parse the JSON a deployment supplies. Anything malformed is dropped, never guessed at. */
export function parseProseReadings(value: unknown): ProseReadings {
  const readings: Record<string, ProseReading> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return readings;
  }
  for (const [name, raw] of Object.entries(value)) {
    const entry = raw as { reader?: unknown; proseDigest?: unknown; findings?: unknown };
    if (
      typeof entry?.reader !== "string" ||
      entry.reader.trim() === "" ||
      typeof entry.proseDigest !== "string" ||
      typeof entry.findings !== "object" ||
      entry.findings === null
    ) {
      continue;
    }
    const findings: Record<string, ReadingFinding> = {};
    for (const [clause, finding] of Object.entries(entry.findings)) {
      if (FINDINGS.includes(finding as ReadingFinding)) {
        findings[clause] = finding as ReadingFinding;
      }
    }
    readings[name] = { reader: entry.reader, proseDigest: entry.proseDigest, findings };
  }
  return readings;
}

export interface ClauseToRead {
  readonly id: string;
  /** What the reader looks for in the prose, in Core's words. */
  readonly text: string;
}

/**
 * Decide a record from the product's published prose and a reader's verdict.
 * - No reading, no reader name, or a digest that is not this prose's: not run, waiting for a signed statement of a reading
 *   of these exact words. A stale reading never decides.
 * - Any clause the reader found contradicted: fail.
 * - Every clause affirmed: pass.
 * - Otherwise (a clause missing or not stated): not run, naming the clauses.
 */
export function judgeProseReading(options: {
  readonly name: string;
  readonly core: string;
  readonly lines: readonly string[];
  readonly reading: ProseReading | undefined;
  readonly clauses: readonly ClauseToRead[];
}): CaseVerdict {
  const { name, core, lines, reading, clauses } = options;
  const digest = proseDigest(lines);
  const asked = (text: string) => notRun(reason.input(INPUT.review(name), text));
  const unreadProse = (why: string): CaseVerdict =>
    lines.some((line) => line.trim())
      ? caseReading([{ kind: name, text: maskedText(lines.join("\n")), asks: `whether the statement ${clauses.map(({ text }) => text).join("; ")}` }], { why })
      : asked(why);
  if (!reading) {
    return unreadProse(
      `${core}: the product's published statement (sha256 ${digest}) has no reader's verdict. A reader other than the builder reads it against: ${clauses.map((clause) => clause.text).join("; ")}.`
    );
  }
  if (reading.proseDigest !== digest) {
    return unreadProse(
      `${core}: the reading by ${reading.reader} is of prose with sha256 ${reading.proseDigest}; the statement served now has sha256 ${digest}, so the reading does not decide it.`
    );
  }
  const contradicted = clauses.filter((clause) => reading.findings[clause.id] === "contradicted");
  if (contradicted.length > 0) {
    return fail(
      `${core}: ${reading.reader} found the published statement contradicts: ${contradicted.map((clause) => clause.text).join("; ")}.`
    );
  }
  const unread = clauses.filter((clause) => reading.findings[clause.id] !== "affirmed");
  if (unread.length > 0) {
    return asked(
      `${core}: ${reading.reader} did not affirm from the published statement: ${unread.map((clause) => clause.text).join("; ")}.`
    );
  }
  return pass();
}

/** A verdict on prose in the vocabulary a per-record outcome uses. */
export function proseOutcome(verdict: CaseVerdict, source: string): AssertionOutcome {
  if (verdict.outcome === "pass") {
    return { outcome: "pass", evidence: [{ source, observation: "The reader affirmed each clause in the product's published statement." }] };
  }
  if (verdict.outcome === "fail") {
    return { outcome: "fail", detail: verdict.detail, evidence: [{ source, observation: verdict.detail }] };
  }
  return verdict.outcome === "not-run" ? { outcome: "not-run", reason: verdict.reason as Reason<NeedCode> } : { outcome: "inconclusive", reason: reason.rerun("The reading did not decide.") };
}
