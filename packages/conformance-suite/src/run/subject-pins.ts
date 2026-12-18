// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The pins of a run: which build and which configuration the run measured, as digests the run computes from its own
// kit and pins. Nobody types a digest. A signed statement is bound to these pins (report/attestation.ts), so the same
// pins must come out for the same product build on every machine and in every later run of it.
//
//   artifactSha256  [product, ...components by name]: a digest of each commit `subject.pins` names
//   configSha256    a digest of the kit's declaration (its digest) and its parameters without `subject.pins`: a commit
//                   the kit names is an artifact, never part of the configuration
//
// The run writes these to RUNDIR/subject-pins.json. `pdpp-conformance pins` computes the same file without a run.
// With --statements-dir, a run screens the signed statements only when the signed subject carries these exact pins.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { byCode, readSubjectPins, type SubjectPins } from "../report/subject.ts";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, member) =>
    isObject(member) ? Object.fromEntries(Object.entries(member).sort(([a], [b]) => byCode(a, b))) : member
  );

export interface RunSubjectPins {
  readonly artifactSha256: readonly string[];
  readonly components: Readonly<Record<string, { readonly commit: string; readonly sha256: string }>>;
  readonly configSha256: string;
  readonly note: string;
  readonly version: 1;
}

const build = (name: string, commit: string) => sha256(`pdpp-build/1\n${name}\n${commit}`);

/** The pins of a kit, or undefined when it pins no product. `declarationDigest` is the digest intake records. */
export function runSubjectPins(parameters: Json, declarationDigest: string): RunSubjectPins | undefined {
  const subject = isObject(parameters.subject) ? parameters.subject : {};
  const pins = isObject(subject.pins) ? subject.pins : undefined;
  if (!pins || typeof pins.product !== "string") return undefined;
  const components: Record<string, { commit: string; sha256: string }> = { product: { commit: pins.product, sha256: build("product", pins.product) } };
  const named = isObject(pins.components) ? pins.components : {};
  for (const name of Object.keys(named).sort(byCode)) {
    const commit = named[name];
    if (typeof commit === "string") components[`component:${name}`] = { commit, sha256: build(`component:${name}`, commit) };
  }
  const { pins: _pins, ...subjectWithoutPins } = subject;
  const configSha256 = sha256(canonical({ declaration: declarationDigest, parameters: { ...parameters, subject: subjectWithoutPins } }));
  return {
    version: 1,
    note: "Computed by the run from the pins and files of the kit it ran. artifactSha256 is [product, ...components by name].",
    artifactSha256: Object.values(components).map(({ sha256: digest }) => digest),
    configSha256,
    components,
  };
}

/** Names of the fields in which a signed subject differs from the run's pins; empty when they describe the same build. */
export function subjectDiffers(signed: SubjectPins, pins: Pick<RunSubjectPins, "artifactSha256" | "configSha256">): readonly string[] {
  const differs: string[] = [];
  const mine = [...pins.artifactSha256].sort(byCode);
  const theirs = [...signed.artifactSha256].sort(byCode);
  if (mine.length !== theirs.length || mine.some((digest, index) => digest !== theirs[index])) differs.push("the product or component build");
  if (signed.configSha256 !== pins.configSha256) differs.push("the kit's configuration");
  return differs;
}

export interface StatementScreening {
  /** Arguments for the suite's command line that screen the statements. Empty when none apply. */
  readonly args: readonly string[];
  readonly notes: readonly string[];
  /** The signed subject, which the target records as the run's subject so the screen can apply. */
  readonly subject?: SubjectPins;
}

const FILES = { statements: "statements.json", trustRoot: "trust-root.json", subject: "subject.json", revocations: "revocations.json" } as const;

/**
 * What `--statements-dir DIR` asks of a run. DIR holds what `sign-statements` wrote: statements.json, trust-root.json,
 * subject.json (and revocations.json when there is one). The statements are screened only when the signed subject
 * carries the pins this run computed; otherwise the run says so and screens nothing, so no statement can describe
 * another build.
 */
export function statementScreening(dir: string, pins: RunSubjectPins | undefined): StatementScreening {
  const missing = [FILES.statements, FILES.trustRoot, FILES.subject].filter((name) => !existsSync(join(dir, name)));
  if (missing.length > 0) return { args: [], notes: [`--statements-dir ${dir} has no ${missing.join(", ")}: no signed statement was screened`] };
  if (!pins) return { args: [], notes: ["the kit pins no product, so the run has no pins for a signed statement to name: no signed statement was screened"] };
  let signed: SubjectPins;
  try {
    signed = readSubjectPins(JSON.parse(readFileSync(join(dir, FILES.subject), "utf8")), "The signed subject");
  } catch (error) {
    return { args: [], notes: [`the signed subject is unreadable (${(error as Error).message}): no signed statement was screened`] };
  }
  const differs = subjectDiffers(signed, pins);
  if (differs.length > 0) {
    return { args: [], notes: [`the statements were signed for another ${differs.join(" and ")} than this run measured: no signed statement was screened`] };
  }
  const args = ["--statements", join(dir, FILES.statements), "--trust-root", join(dir, FILES.trustRoot), "--subject", join(dir, FILES.subject)];
  if (existsSync(join(dir, FILES.revocations))) args.push("--revocations", join(dir, FILES.revocations));
  return { args, notes: [], subject: signed };
}
