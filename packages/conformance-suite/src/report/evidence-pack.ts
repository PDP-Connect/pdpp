// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The evidence pack: one run's results in a new directory, with a sha256 per file.
//
//   manifest.json   identity, configuration hash, parent link, sha256 of every file below
//   public/         the four shareable views. They omit request/response bodies and all product prose.
//   private/        what a rerun reassesses from, and the request and answer behind each Fail. Stays with the submitter.
//
// The pack is the source of truth for `--rerun-failed`. Credentials pass through `redactCredentials` and the field
// filter below before anything is written; verdicts, reason codes and keys are not rewritten.

import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { redactCredentials } from "../harness/adapter.ts";
import { ReportPathError } from "./local-files.ts";

export const PACK_FORMAT = "pdpp-evidence-pack-v2";

export interface EvidencePackIdentity {
  readonly capabilityAnswers?: object;
  /** Over the target configuration, pics.yaml and pixit.yaml, with secrets removed first. */
  readonly configurationSha256: string;
  /** A partial run of the tests named in `group`, as `legacy:<id>` or `family:<id>`. */
  readonly group?: readonly string[];
  readonly mode: "full-suite" | "rerun-failed" | "group";
  /** For a rerun pack: the manifest.json hash of the pack it was rerun from. */
  readonly parent?: { readonly manifestSha256: string };
  readonly run: { readonly startedAt: string; readonly finishedAt: string };
  readonly spec: { readonly sha256: string; readonly version: string };
  readonly suite: { readonly name: string; readonly version: string; readonly sha256: string };
  readonly target: { readonly id: string; readonly version: string; readonly roles: readonly string[] };
}

/**
 * Public reason and evidence text uses suite wording, HTTP statuses, suite-built URLs and paths,
 * shape-checked error codes, and bounded printable protocol header/metadata values. No bodies, raw
 * redirects, captured page wording, raw errors or logs. Signed maker statements are the exception.
 */
export interface EvidencePackViews {
  readonly assessment: object;
  readonly markdown: string;
  readonly report: object;
  readonly requirements: object;
}

/** What stays with the submitter. */
export interface EvidencePackPrivate {
  /** The assessment with its source citations, as the run printed it. */
  readonly assessment: object;
  /** For each Fail case, the request the suite sent and the answer it got. */
  readonly exchanges: object;
  /** Every case result the assessment is computed from, with receipts. A rerun reads this and nothing else. */
  readonly results: object;
}

const PUBLIC_FILES = ["report.json", "report.md", "assessment.json", "requirements.json"] as const;
const PRIVATE_FILES = ["results.json", "assessment.json", "exchanges.json"] as const;

/** Redact incidental credential fields without rewriting typed evidence codes, keys or verdicts. */
const CREDENTIAL_FIELD =
  /^(?:authorization|proxy[-_]?authorization|cookie|set[-_]?cookie|password|passwd|credential(?:s)?|secret|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|private[-_]?key|dpop)$/iu;

function coverText(value: string): string {
  // Pass a single JSON string to the reader; quoted fields or a JSON-looking label
  // in an output cannot change the shape of a report.
  return JSON.parse(redactCredentials(JSON.stringify(value))) as string;
}

// Public views may retain closed protocol codes, never arbitrary challenge parameters.
// Do not infer whether a bare token= assignment was prose. Unknown and malformed
// strings still go through the same credential scrubber as the private pack.
const PUBLIC_CREDENTIAL_FIELD = /^(?:authorization[-_]?code|client[-_]?assertion|signed[-_]?assertion)$/iu;
const PUBLIC_BEARER_CHALLENGE =
  /^(?:(WWW-Authenticate):[ \t]*)?Bearer[ \t]+error="(invalid_request|invalid_token|insufficient_scope)"(,[ \t]+error_description="[^"\\\r\n]*")?$/u;

function coverPublicText(value: string): string {
  const challenge = PUBLIC_BEARER_CHALLENGE.exec(value);
  if (challenge === null || challenge[0] !== value || challenge[2] === undefined) {
    return coverText(value);
  }
  const prefix = challenge[1] === undefined ? "" : "WWW-Authenticate: ";
  // Error descriptions come from another party and may echo a credential.
  const description = challenge[3] ? ', error_description="[redacted]"' : "";
  return `${prefix}Bearer error="${challenge[2]}"${description}`;
}

/**
 * The objects of every recorded wire copy under `value`. The recorder removed their credentials by name when it kept
 * them (wire-redaction.ts); the broad text scrub below would turn a grant's `authorization_details` or a `purpose_code`
 * inside a body into "[redacted]" and cut the JSON, so the private pack leaves their strings as recorded.
 */
function recordedWireHolders(value: unknown, found = new Set<object>()): Set<object> {
  if (value === null || typeof value !== "object") {
    return found;
  }
  for (const [key, member] of Object.entries(value)) {
    if (key === "wire") {
      addWireHolders(member, found);
    } else {
      recordedWireHolders(member, found);
    }
  }
  return found;
}

function addWireHolders(wire: unknown, found: Set<object>): void {
  for (const side of [(wire as WireSides | null)?.request, (wire as WireSides | null)?.response]) {
    if (side && typeof side === "object") {
      found.add(side);
      found.add(side.headers ?? {});
    }
  }
}

interface WireSides {
  readonly request?: { readonly headers?: object };
  readonly response?: { readonly headers?: object };
}

function safeJson(value: object, view: "public" | "private" = "private"): string {
  const cover = view === "public" ? coverPublicText : coverText;
  const recorded = view === "private" ? recordedWireHolders(value) : new Set<object>();
  return `${JSON.stringify(
    value,
    function (this: unknown, key, member: unknown) {
      if (CREDENTIAL_FIELD.test(key) || (view === "public" && PUBLIC_CREDENTIAL_FIELD.test(key))) {
        return "[redacted]";
      }
      if (typeof member !== "string") {
        return member;
      }
      return recorded.has(this as object) ? member : cover(member);
    },
    2
  )}\n`;
}

function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Sorted keys, so the same data always hashes the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => Number(a > b) - Number(a < b))
        .map(([key, member]) => [key, canonical(member)])
    );
  }
  return value;
}

/**
 * One hash over the configuration a run used. Secrets are removed first, so a rotated token does not change it and a
 * token never enters it: credential fields are blanked and credential-shaped text is redacted.
 */
export function configurationSha256(parts: {
  readonly target: unknown;
  readonly worksheets: Readonly<Record<string, unknown>>;
}): string {
  const cleaned = JSON.parse(safeJson(canonical(parts) as object)) as unknown;
  return sha256(JSON.stringify(canonical(cleaned)));
}

/** Write a new pack. Refuses an existing directory and never replaces a file. */
export function writeEvidencePack(
  directory: string,
  identity: EvidencePackIdentity,
  views: EvidencePackViews,
  privateParts: EvidencePackPrivate
): void {
  const files: readonly (readonly [string, string])[] = [
    ["public/report.json", safeJson(views.report, "public")],
    ["public/report.md", coverPublicText(views.markdown)],
    ["public/assessment.json", safeJson(views.assessment, "public")],
    ["public/requirements.json", safeJson(views.requirements, "public")],
    ["private/results.json", safeJson(privateParts.results)],
    ["private/assessment.json", safeJson(privateParts.assessment)],
    ["private/exchanges.json", safeJson(privateParts.exchanges)],
  ];
  const { mode, ...rest } = identity;
  const manifest = safeJson({
    format: PACK_FORMAT,
    disclosure:
      "Share only public/. The four views hold suite text, HTTP statuses, suite-built URLs and paths, shape-checked codes, and bounded printable protocol values. " +
      "They omit bodies, product prose, raw errors and redirects, and stdout/stderr. Signed maker statements are an explicit exception. " +
      "private/ holds the request and answer behind failures and the results a rerun reads.",
    commandMode: mode,
    ...rest,
    files: Object.fromEntries(files.map(([name, contents]) => [name, { sha256: sha256(contents) }])),
  });
  const output = resolve(directory);
  try {
    mkdirSync(output, { mode: 0o700 });
  } catch (cause) {
    throw new ReportPathError("Choose a new evidence-pack directory in an existing writable folder.", { cause });
  }

  const written: string[] = [];
  const made: string[] = [];
  try {
    for (const folder of ["public", "private"]) {
      mkdirSync(join(output, folder), { mode: 0o700 });
      made.push(join(output, folder));
    }
    // Publish the manifest last; its presence marks the pack as complete. Never replace a file.
    for (const [name, contents] of [...files, ["manifest.json", manifest] as const]) {
      const destination = join(output, name);
      const descriptor = openSync(destination, "wx", 0o600);
      written.push(destination);
      try {
        writeFileSync(descriptor, contents, { encoding: "utf8" });
      } finally {
        closeSync(descriptor);
      }
    }
  } catch (cause) {
    // Only remove paths created by this invocation. If anything else appeared, leave it alone.
    for (const path of written.reverse()) {
      try {
        unlinkSync(path);
      } catch {
        /* preserve the original failure */
      }
    }
    for (const folder of [...made.reverse(), output]) {
      try {
        rmdirSync(folder);
      } catch {
        /* may contain files we did not write */
      }
    }
    throw new ReportPathError("Could not finish the evidence pack. Choose a new writable directory.", { cause });
  }
}

/** `manifest.json` as written: the pack's identity, its configuration and parent, and a sha256 per file. */
export type PackManifest = Omit<EvidencePackIdentity, "mode"> & {
  readonly commandMode: EvidencePackIdentity["mode"];
  readonly files?: Readonly<Record<string, { readonly sha256: string }>>;
  readonly format: string;
};

export interface ReadEvidencePack {
  readonly manifest: PackManifest;
  /** sha256 of manifest.json exactly as stored: what a child pack names as its parent. */
  readonly manifestSha256: string;
  readonly results: unknown;
}

function readPackFile(directory: string, name: string): Buffer {
  try {
    return readFileSync(join(directory, name));
  } catch (cause) {
    throw new ReportPathError(`The evidence pack is missing ${name}. Use a pack the suite wrote.`, { cause });
  }
}

/** Read a pack and check every file against the manifest's sha256 before anything in it is trusted. */
export function readEvidencePack(directory: string): ReadEvidencePack {
  const root = resolve(directory);
  const manifestBytes = readPackFile(root, "manifest.json");
  let manifest: PackManifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8")) as PackManifest;
  } catch (cause) {
    throw new ReportPathError("The evidence pack manifest is not readable JSON.", { cause });
  }
  if (manifest.format !== PACK_FORMAT) {
    throw new ReportPathError(`This is not a ${PACK_FORMAT} pack. Run the whole suite again with --evidence-pack.`);
  }
  const listed: Readonly<Record<string, { readonly sha256: string } | undefined>> = manifest.files ?? {};
  const expected = [...PUBLIC_FILES.map((name) => `public/${name}`), ...PRIVATE_FILES.map((name) => `private/${name}`)];
  const contents = new Map<string, Buffer>();
  for (const name of expected) {
    const bytes = readPackFile(root, name);
    if (listed[name]?.sha256 !== sha256(bytes)) {
      throw new ReportPathError(
        `The pack file ${name} does not match its manifest hash. It was changed after the run.`
      );
    }
    contents.set(name, bytes);
  }
  try {
    return {
      manifest,
      manifestSha256: sha256(manifestBytes),
      results: JSON.parse((contents.get("private/results.json") as Buffer).toString("utf8")) as unknown,
    };
  } catch (cause) {
    throw new ReportPathError("The pack's private/results.json is not readable JSON.", { cause });
  }
}
