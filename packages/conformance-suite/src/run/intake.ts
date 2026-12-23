// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Intake (contract section 5, step 1): read the two files, validate them against the contract's schemas, and review
// them statically before anything starts. A refusal names every problem and exits before a process is spawned.

import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, resolve } from "node:path";
import Ajv from "ajv/dist/2020.js";
import { finalReviewMarkerError } from "../harness/browser/final-review-marker.ts";
import { PROBES_WRITTEN } from "./absence-3.ts";
import { type Discovery, reviewContract3 } from "./intake-3.ts";
import { RETURN_NAMES } from "./origin.ts";
import type { FetchedSubject } from "./subject-fetch.ts";

const SCHEMAS = new URL("../../schema/", import.meta.url);

export interface Parameters {
  readonly addresses: Readonly<Record<string, string>>;
  readonly contract: string;
  readonly instance: { readonly kind: string };
  readonly launcher?: { readonly command: readonly string[]; readonly verbs: readonly string[] };
  readonly listeners?: readonly string[];
  readonly peers?: { readonly roles?: readonly string[]; readonly needs?: readonly string[] };
  readonly subject: { readonly id: string; readonly pins?: Record<string, unknown>; readonly selfTest?: boolean };
  readonly timings?: { readonly healthIntervalMs?: number; readonly lifetimes?: Record<string, number> | null; readonly startSeconds?: number; readonly waitSeconds?: number };
  readonly [key: string]: unknown;
}

export interface Contract {
  /** The contract round the kit is written to: `/2` is still read during the port, with a warning; `/3` is the target. */
  readonly contractVersion: 2 | 3;
  /** The conditions every result prints for this kit (version 3, contract section 3.5). */
  readonly conditions: readonly string[];
  /** Required actions the kit leaves unbound or not offered (version 3, section 3.3); non-empty means `incomplete`. */
  readonly gaps: readonly string[];
  /** What intake noticed without refusing: a `/2` kit, read for the last time. */
  readonly warnings: readonly string[];
  readonly declaration: Record<string, unknown>;
  readonly declarationDigest: string;
  /** The only names the launcher's `env` output may supply: the `${NAME}` placeholders the parameters use outside an origin. */
  readonly envNames: readonly string[];
  /** The launcher command with its first word resolved to the file intake checked, so the file run is the file checked. */
  readonly launcherCommand: readonly string[];
  readonly launcherCwd: string;
  /** Slot actions the declaration says the product does not provide. */
  readonly notOffered: readonly string[];
  readonly parameters: Parameters;
  readonly parametersDigest: string;
}

export class IntakeRefusal extends Error {
  readonly reasons: readonly string[];
  constructor(reasons: readonly string[]) {
    super(`Refused before anything started:\n${reasons.map((reason) => `  - ${reason}`).join("\n")}`);
    this.reasons = reasons;
  }
}

const sha = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

function readJsonFile(path: string, label: string, reasons: string[]): { text: string; value: Record<string, unknown> } | undefined {
  try {
    const text = readFileSync(path, "utf8");
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      reasons.push(`${label} ${path} is not a JSON object`);
      return undefined;
    }
    return { text, value: value as Record<string, unknown> };
  } catch (error) {
    reasons.push(`${label} ${path} cannot be read as JSON: ${(error as Error).message}`);
    return undefined;
  }
}

function validate(schemaName: string, value: unknown, label: string, reasons: string[]): void {
  const schema = JSON.parse(readFileSync(new URL(schemaName, SCHEMAS), "utf8")) as object;
  const check = new Ajv({ strict: false, allErrors: true }).compile(schema);
  if (!check(value)) {
    for (const error of check.errors ?? []) {
      reasons.push(`${label}${error.instancePath || " (top)"}: ${error.message ?? "invalid"}`);
    }
  }
}

function executable(command: string, cwd: string): string | undefined {
  const candidates = command.includes("/")
    ? [isAbsolute(command) ? command : resolve(cwd, command)]
    : (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((directory) => resolve(directory, command));
  return candidates.find((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export interface IntakeInput {
  readonly declarationFile: string;
  readonly launcherCwd?: string;
  readonly parametersFile: string;
  /** The running suite's commit; a version 3 kit's `subject.pins.suite` must name it. */
  readonly suitePin?: string;
  /** The product's discovery documents, when intake has them (a hosted instance); otherwise checked after start. */
  readonly discovery?: Discovery;
  /** Resolves a pin anchor when the run may reach the network; absent, anchors are not resolved and results print C2. */
  readonly resolveAnchor?: (key: string) => string | undefined;
  /** The published subjects the suite fetched (`subject-fetch.ts`); the ones that parse as JSON reach the version 3 review. */
  readonly subjects?: ReadonlyMap<string, FetchedSubject>;
}

const V2 = "pdpp-conformance-controls/2";
const V3 = "pdpp-conformance-controls/3";
const PORT_WARNING =
  "this kit is written to pdpp-conformance-controls/2, which the suite stops reading when the port ends: port it to /3 (CONTRACT-ROUND5 section 1)";

/** A regular file inside the kit directory, named without a PATH lookup (version 3, section 6.7). */
function kitFile(cwd: string) {
  const root = realpathSync(cwd);
  return (path: string): boolean => {
    try {
      const real = realpathSync(resolve(cwd, path));
      return !isAbsolute(path) && real.startsWith(`${root}/`) && statSync(real).isFile();
    } catch {
      return false;
    }
  };
}

/** The fetched subjects whose bytes parse as JSON; one that does not parse is left to its reader, which names the problem. */
function parsedSubjects(subjects: ReadonlyMap<string, FetchedSubject> | undefined): Record<string, unknown> {
  const parsed: Record<string, unknown> = {};
  for (const [name, subject] of subjects ?? []) {
    if (!("bytes" in subject)) continue;
    try {
      parsed[name] = JSON.parse(subject.bytes.toString("utf8"));
    } catch {
      // Not JSON: no review reads it as a document.
    }
  }
  return parsed;
}

export function intake(input: IntakeInput): Contract {
  const reasons: string[] = [];
  const declaration = readJsonFile(input.declarationFile, "The declaration", reasons);
  const parameters = readJsonFile(input.parametersFile, "The parameters", reasons);
  if (!(declaration && parameters)) {
    throw new IntakeRefusal(reasons);
  }
  const contract = parameters.value.contract;
  if (contract !== V2 && contract !== V3) {
    throw new IntakeRefusal([`parameters name contract ${JSON.stringify(contract)}; the suite reads ${V3} (and ${V2} until the port ends)`]);
  }
  const version = contract === V3 ? 3 : 2;
  const cwd = resolve(input.launcherCwd ?? dirname(resolve(input.parametersFile)));
  if (version === 3 && Array.isArray(parameters.value.pages)) {
    parameters.value.pages.forEach((candidate: unknown, index: number) => {
      if (typeof candidate !== "object" || candidate === null) return;
      const page = candidate as { readonly task?: unknown; readonly commands?: unknown };
      if (!Array.isArray(page.commands)) return;
      const problem = finalReviewMarkerError(page.task, page.commands);
      if (problem !== undefined) reasons.push(`parameters.pages[${index}].commands: ${problem}`);
    });
  }
  validate(`adapter-declaration-${version}.schema.json`, declaration.value, "declaration", reasons);
  validate(`adapter-parameters-${version}.schema.json`, parameters.value, "parameters", reasons);
  const typed = parameters.value as unknown as Parameters;
  let conditions: readonly string[] = [];
  let gaps: readonly string[] = [];
  if (reasons.length === 0 && version === 2) {
    reviewStatically(typed, cwd, reasons);
  }
  if (reasons.length === 0 && version === 3) {
    const review = reviewContract3(declaration.value, parameters.value, {
      suitePin: input.suitePin ?? "",
      ...(input.discovery && { discovery: input.discovery }),
      ...(input.resolveAnchor && { resolveAnchor: input.resolveAnchor }),
      fetched: parsedSubjects(input.subjects),
      isKitFile: kitFile(cwd),
      statementList: new Set(),
      probesWritten: PROBES_WRITTEN,
    });
    reasons.push(...review.refusals);
    conditions = review.conditions;
    gaps = review.gaps;
  }
  if (reasons.length > 0) {
    throw new IntakeRefusal(reasons);
  }
  const [first = "", ...rest] = typed.launcher?.command ?? [];
  const notOffered = ((declaration.value.notOffered ?? []) as { action?: string }[]).map((entry) => entry.action ?? "").filter(Boolean);
  const envNames = version === 3 ? [...((typed.launcher as { envNames?: string[] } | undefined)?.envNames ?? [])].sort() : placeholderNames(typed);
  return {
    contractVersion: version,
    conditions,
    gaps,
    warnings: version === 2 ? [PORT_WARNING] : [],
    declaration: declaration.value,
    declarationDigest: sha(declaration.text),
    envNames,
    // A version 3 launcher is a file inside the kit, never a PATH lookup (section 6.7).
    launcherCommand: [version === 3 ? resolve(cwd, first) : (executable(first, cwd) ?? first), ...rest],
    launcherCwd: cwd,
    notOffered,
    parameters: typed,
    parametersDigest: sha(parameters.text),
  };
}

const NAME = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/**
 * An origin the suite itself allocated: a listener placeholder or a peer, never a literal host and never a launcher value.
 * What follows it must be a path, a query or nothing, so no character after the origin can turn it into user information
 * (`{app}@host`) or another host (`{app}.host`).
 */
const ORIGIN = /^(?:http:\/\/127\.0\.0\.1:\$\{PDPP_PORT_[A-Za-z0-9_]+\}|\{app\}|\{as\}|\{rs\}|\{peer\.[a-z-]+\})(?=$|[/?#])/;
const PAGE_ORIGIN = /^(?:\{app\}|\{as\}|\{rs\}|\{request\})(?=$|[/?#*])/;
/** A path on the product's own listener. `//host` and `/\host` are not paths. */
const PATH_ONLY = /^\/(?![/\\])/;

function strings(value: unknown, path: string, out: { path: string; text: string }[]): void {
  if (typeof value === "string") {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => strings(item, `${path}[${index}]`, out));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      strings(item, `${path}.${key}`, out);
    }
  }
}

function placeholderNames(parameters: Parameters): string[] {
  const all: { path: string; text: string }[] = [];
  strings({ ...parameters, subject: undefined }, "parameters", all);
  return [...new Set(all.flatMap(({ text }) => [...text.matchAll(NAME)].map((match) => match[1] as string)))]
    .filter((name) => !name.startsWith("PDPP_"))
    .sort();
}

/**
 * Where the suite may send a request or look at a page: only the product's own listeners, as the suite allocated them.
 * A literal host, user information, a backslash, or any `${NAME}` the launcher could fill would let a kit point a case at
 * a stand-in. The suite checks the filled URL again before each request (origin.ts); this is the early, readable refusal.
 */
function reviewOrigins(parameters: Parameters, reasons: string[]): void {
  const rule = (path: string, text: string, pattern: RegExp, allowPath: boolean) => {
    const origin = pattern.exec(text);
    const rest = origin ? text.slice(origin[0].length) : text;
    const ok = origin !== null || (allowPath && PATH_ONLY.test(text));
    if (!ok) {
      reasons.push(
        `${path} is "${text}": it must start with {app}, {as}, {rs}, {peer.<role>} or the loopback port the suite allocated${allowPath ? ", or be a path" : ""}, followed by a path; anything else can name another host`
      );
      return;
    }
    if (rest.includes("\\")) {
      reasons.push(`${path} is "${text}": a backslash can change the host a client reads`);
    }
    const names = [...rest.matchAll(NAME)].map((match) => match[0]);
    if (names.length > 0) {
      reasons.push(`${path} is "${text}": ${names[0]} is filled from the launcher's output, and an address cannot depend on what the launcher prints`);
    }
  };
  for (const [name, template] of Object.entries(parameters.addresses)) {
    rule(`addresses.${name}`, template, ORIGIN, false);
  }
  const routes = (parameters.routes ?? {}) as Record<string, { url?: string; returns?: Record<string, string> }>;
  for (const [name, route] of Object.entries(routes)) {
    if (route.url) {
      rule(`routes.${name}.url`, route.url, ORIGIN, true);
    }
    for (const key of Object.keys(route.returns ?? {})) {
      if (!RETURN_NAMES.includes(key)) {
        reasons.push(`routes.${name}.returns.${key}: a route may return only ${RETURN_NAMES.join(", ")}; the suite owns every other value`);
      }
    }
  }
  const redirects = (parameters.peers as { client?: { redirectUris?: string[] } } | undefined)?.client?.redirectUris ?? [];
  redirects.forEach((uri, index) => rule(`peers.client.redirectUris[${index}]`, uri, ORIGIN, true));
  const pages = (parameters.pages ?? []) as { match?: string; task?: string }[];
  pages.forEach((page, index) => {
    if (page.match !== undefined) {
      rule(`pages[${index}].match (${page.task})`, page.match, PAGE_ORIGIN, false);
    }
  });
}

function reviewStatically(parameters: Parameters, cwd: string, reasons: string[]): void {
  const kind = parameters.instance.kind;
  if (kind !== "throwaway") {
    reasons.push(
      `instance kind "${kind}" is a hosted mode: its rules (contract section 7.2: tenant credential, environment mark, no reset) are not built in this command, so it will not run one`
    );
    return;
  }
  const launcher = parameters.launcher;
  if (!launcher?.verbs.includes("up")) {
    reasons.push("a throwaway product needs a launcher that offers `up`");
    return;
  }
  const [command = ""] = launcher.command;
  if (!executable(command, cwd)) {
    reasons.push(`the launcher \`${command}\` is not an executable file under ${cwd} or on PATH`);
  }
  if (!parameters.addresses.health) {
    reasons.push("addresses.health is missing: the suite cannot tell when the product is ready");
  }
  reviewOrigins(parameters, reasons);
}
