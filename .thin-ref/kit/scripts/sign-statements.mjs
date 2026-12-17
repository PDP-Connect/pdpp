// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sign the operator's statements for one run, with a key that stays on this machine, and check them with the suite's own
// screening. Run it through conformance/sign-statements.sh. Needs Node 22.18 or later: it imports the suite's TypeScript.
//
//   conformance/sign-statements.sh --run RUNDIR [--run RUNDIR ...] [--dry-run] [--accept-all]
//       [--suite DIR] [--slots DIR] [--out DIR] [--config-dir DIR] [--key FILE] [--days N]
//       [--report FILE] [--party-id NAME --signer-name NAME --signer-title TITLE --signer-org ORG]
//
// A run writes RUNDIR/subject-pins.json (scripts/subject-pins.mjs): the SHA-256 of the Personal Server build, the Account
// build and the configuration it executed. This command signs for exactly those pins; nobody types a digest.
//
// Readings. A case that cannot decide a rule from a product reply keeps the exact words it captured with their digest
// (scripts/reading-slots.mjs). One statement is signed per text and question; it carries the digest, so other words void it.
//
// Who signs. The party of record is the deploying organisation (party.id, default "Vana Foundation"; you confirm or change
// it at signing). A named responsible person signs for it: the trust root lists the person as the signer
// ("Name, Title, Organisation") and maps that name to the organisation through its `principals` table, which is how the
// suite binds a signer to the assessed party. The signer is never the party itself.
//
// The subject's identity. The suite binds a statement to the assessed subject by one value: the report's subject.id (a SHA-256
// of the target label the run measured, the same in every shard and every run of this target). The signed subject.json must carry
// it as party.id, and the trust root must map the signer to it (`principals`), or the suite's admissions check covers no slot
// (admissions.ts screenedSlots). So the party id signed is read from the run's report (--report FILE, the joined report of the run:
// <run>.page.json.private.json, found beside the shard dirs when it exists; otherwise the shards' assessment.json) and never typed.
// The organisation's name ("Vana Foundation") is what you confirm and what is printed; it is not the signed id.
//
// Screening. The signed statements are screened with the suite against that joined report, so a slot whose real evidence is an
// observed pass plus a statement residue is accepted as the report will say. Without a report, the screening is the older plan of
// the named records, which refuses such slots.
//
// Key. An Ed25519 key is created on first use in the config directory (default ~/.config/pdpp-conformance), mode 0600, and
// reused after. The private half is never printed, logged, copied or written anywhere else, and the command refuses a key
// path inside a git work tree.
//
// Review. Each `ready` statement is shown one at a time: its Core sentence, its text and its evidence pointer. a accepts,
// s skips, q quits and signs nothing. After the last one you confirm once more. Only the accepted ones are signed.
//
// --accept-all skips the per-item prompts (and the "re-sign all / review each" prompt) for statements and declaration items: use it
// after reading the document that lists them. The signer details and the one final [y]/[n] stay. Running the same command again with
// --accept-all is the re-sign (for new pins, or to renew), and signs the same full set again.
//
// --run takes a run dir (RUNDIR/subject-pins.json), RUNDIR/run, or a top-level pair run dir PAIR (for example
// ~/.tmp/vana-lead-1209/pairwf-12111811): then it reads the shard runs PAIR-s0/run, PAIR-s1/run, ... (siblings of PAIR, not children),
// refuses if their subject pins disagree, and signs for the common pins.
//
// Outputs (DIR = --out, default <config-dir>/signed): statements.json, subject.json, trust-root.json, subject-pins.json,
// assessment.screened.json (the run's report screened with these statements). Pass DIR to the suite's run with statements.
// A statement closes its slot as attested. It never becomes a pass and never changes a measured result.
//
// Build changed. If DIR holds statements signed for other pins, the command says which signatures are void, which of the
// build, the Account or the configuration changed, and offers the same review again. The old statements are kept as
// statements.void-<digest>.json.
//
// Declaration items. A "not offered" PICS answer is signed the same way, in the same review, from the slots in
// statements/declarations/ (made by declaration-slots.mjs from the declaration table; --declarations DIR to change). A signed
// item says "Vana's Personal Server does not offer <feature> on this deployment" and lists the tests it closes as
// does-not-apply. Items go to DIR/declarations.json, next to statements.json, with their own payload: statement signing and
// verification are unchanged. A changed build, Account or configuration voids them like statements.
//
// A declaration item closes only tests the pinned suite ties to its feature (the suite's src/run/flip-decl-statements.ts) and none the run recorded
// a pass or fail for. One test that fails either check refuses the whole signing step: it lists each such test and signs nothing.
//
//   node conformance/scripts/sign-statements.mjs --verify-declarations SIGNEDDIR --run RUNDIR [--suite DIR]
//
// prints {"<test id>": "<feature>", ...} for every test closed by a validly signed item for that run's pins, and {} when
// nothing is (unsigned, void, expired, tampered). The reason for each refused item goes to stderr.
//
// --dry-run signs with a throwaway key that is deleted before the command ends, accepts every ready statement without
// asking, writes into RUNDIR/signing-dry-run, and touches no real key or identity. It shows what the run's report will say.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { readingSlots } from "./reading-slots.mjs";

const TIES_MODULE = "src/run/flip-decl-statements.ts";

/**
 * What ties a test to a feature, from the suite's own src/run/flip-decl-statements.ts (its FEATURE_TIES table, the records each
 * test cites and its tieRefusals); the kit keeps no copy. `refusals({ feature, testIds }, ties?)` is [{ test, reason }].
 */
export async function loadTestRecords(load) {
  const suite = await load(TIES_MODULE);
  const records = suite.loadTestRecords();
  return { records, suite, refusals: (input, ties) => suite.tieRefusals(input, records, ties) };
}

const DEFAULT_PARTY = "Vana Foundation";
const DRY_RUN_SIGNER = "DRY RUN throwaway key, not a signature";
const SHA256 = /^[a-f0-9]{64}$/u;

class UsageError extends Error {}

const writeJson = (file, value, mode = 0o644) => {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
  renameSync(temporary, file);
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const oneLine = (text) => text.replace(/\s+/gu, " ").trim();

// ---------------------------------------------------------------- declaration items

/** Canonical JSON: object keys sorted at every level. The same form the suite signs statements in. */
const canonical = (value) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
/** Same digest as the suite's subjectSha256. A test holds the two equal. */
export const subjectDigest = ({ party, artifactSha256, configSha256 }) =>
  sha256(canonical({ party, artifactSha256: [...artifactSha256].sort(), configSha256 }));

const DECLARATION_FIELDS = ["kind", "feature", "answer", "evidence", "core", "testIds", "signer", "issuedAt", "expiresAt", "subjectSha256"];

/** The exact bytes signed for one declaration item. Signing and verifying both derive them from the fields. */
export function declarationPayload(item) {
  return canonical(Object.fromEntries(DECLARATION_FIELDS.map((key) => [key, key === "testIds" ? [...item.testIds].sort() : item[key]])));
}

// ---------------------------------------------------------------- re-signing what did not change

const REVIEWED_FILE = "reviewed.json";

/** What the signer was shown for a statement or a declaration item. Two items with the same shown content are the same item. */
const shownStatement = (slot) => ({
  requirementIds: [...slot.requirementIds].sort(),
  statement: slot.statement,
  evidence: slot.evidence,
  coreLines: slot.coreLines,
  ...(slot.readings && { readings: slot.readings, text: slot.text }),
});
const shownDeclaration = (item) => ({ feature: item.feature, whatItIs: item.whatItIs, answer: item.answer, evidence: item.evidence, core: item.core, testIds: [...item.testIds].sort() });
// A statement about words is one per text: the same records can be read against more than one text.
const statementKey = (slot) => [...slot.requirementIds].sort().join(",") + (slot.readings?.length ? `#${[...slot.readings].sort().join(",")}` : "");
const sameShown = (a, b) => a !== undefined && b !== undefined && canonical(a) === canonical(b);

/**
 * What was shown for each item signed earlier in `outDir`, kept only where it still matches the signed record: the signed
 * statement text, or the signed declaration fields, must equal what reviewed.json says was shown. A missing or stale record
 * makes an item "new", which is shown again: the safe direction.
 */
function earlierShown(outDir, previousStatements, previousDeclarations) {
  const statements = new Map();
  const declarations = new Map();
  const file = join(outDir, REVIEWED_FILE);
  if (!existsSync(file)) return { statements, declarations };
  let record;
  try {
    record = readJson(file);
  } catch {
    return { statements, declarations };
  }
  for (const signed of previousStatements) {
    const key = statementKey(signed);
    const shown = record.statements?.[key];
    if (shown && shown.statement === signed.statement) statements.set(key, shown);
  }
  for (const signed of previousDeclarations) {
    const shown = record.declarations?.[signed.feature];
    if (shown && shown.answer === signed.answer && shown.evidence === signed.evidence && shown.core === signed.core &&
      canonical([...(shown.testIds ?? [])].sort()) === canonical([...signed.testIds].sort())) declarations.set(signed.feature, shown);
  }
  return { statements, declarations };
}

/** The `ready` declaration slots. Anything else is counted as not ready. */
function readyDeclarations(declarationsDir) {
  const items = [];
  const notReady = {};
  if (!existsSync(declarationsDir)) return { items, notReady };
  for (const file of readdirSync(declarationsDir).filter((name) => name.endsWith(".json")).sort()) {
    const slot = readJson(join(declarationsDir, file));
    const usable =
      slot.status === "ready" && slot.evidenceMethod === "declaration" && typeof slot.feature === "string" && slot.feature !== "" &&
      typeof slot.answer === "string" && Array.isArray(slot.tests) && slot.tests.length > 0 && slot.tests.every((id) => typeof id === "string");
    if (!usable) {
      const status = slot.status ?? "no status";
      notReady[status === "ready" ? "malformed" : status] = (notReady[status === "ready" ? "malformed" : status] ?? 0) + 1;
      continue;
    }
    items.push({ feature: slot.feature, whatItIs: slot.whatItIs ?? "", answer: slot.answer, evidence: slot.evidence ?? "", core: slot.core ?? "", testIds: slot.tests });
  }
  return { items, notReady };
}

/**
 * Check a signed declarations.json against the pins of a run. Returns { closed: {test id: feature}, refused: [{feature, reason}] }.
 * An item closes its tests only when it is a declaration, its subject digest is the run's pins, the trust root lists its signer
 * for the party of record, its signature holds over every field, and it has not expired.
 */
/** Case ids a run recorded a pass or fail for, as `legacy:<id>` and `family:<id>` (the test ids a declaration lists). */
export function observedDeclarationCaseIds(report, assessment) {
  const seen = new Set();
  const decided = (row) => row?.outcome === "pass" || row?.outcome === "fail";
  const decision = (row) => decided(row) || Object.values(row?.byRecord ?? {}).some(decided);
  const add = (kind, id) => {
    if (typeof id === "string" && id.length > 0) seen.add(`${kind}:${id}`);
  };
  for (const row of [...(report?.clauseCases ?? []), ...(report?.requirements ?? []).flatMap((requirement) => requirement.cases ?? [])]) {
    if (decision(row)) add("legacy", row.caseId);
  }
  for (const row of [...(assessment?.required ?? []), ...(assessment?.should ?? []), ...(assessment?.may ?? [])]) {
    if (!decision(row)) continue;
    if (row.legacy?.caseId !== undefined) {
      add("legacy", row.legacy.caseId);
      continue;
    }
    // A family assertion over several records is `<case id>@<record id>`; the test id is the case id.
    const suffix = typeof row.requirement?.id === "string" ? `@${row.requirement.id}` : null;
    add("family", typeof row.caseId === "string" && suffix && row.caseId.endsWith(suffix) ? row.caseId.slice(0, -suffix.length) : row.caseId);
  }
  return seen;
}

/** The case ids any of these runs (shards) recorded a pass or fail for. */
function runObservedCases(runDirs) {
  const observed = new Set();
  for (const dir of runDirs) {
    const report = join(dir, "report.json");
    const assessment = join(dir, "assessment.json");
    const ids = observedDeclarationCaseIds(existsSync(report) ? readJson(report) : null, existsSync(assessment) ? readJson(assessment) : null);
    for (const id of ids) observed.add(id);
  }
  return observed;
}

/**
 * Why a declaration may not close some of its tests, as [{ test, reason }]. A signed row never replaces what a run recorded
 * (a pass or a fail stays), and closes only a test the pinned suite ties to the row's feature (its src/run/flip-decl-statements.ts).
 * `testRecords` is what `loadTestRecords` returns; without it nothing can be tied, so every test is refused.
 */
export function declarationRefusals(item, { observedCaseIds = new Set(), testRecords }) {
  const tests = [...new Set(item.testIds)].sort();
  const refusals = new Map();
  for (const test of tests) if (observedCaseIds.has(test)) refusals.set(test, `the run recorded a pass or fail for it; a declaration never replaces that`);
  const tied = testRecords
    ? testRecords.refusals({ feature: item.feature, testIds: tests })
    : tests.map((test) => ({ test, reason: "the suite was not loaded, so the test cannot be tied to the feature" }));
  for (const { test, reason } of tied) if (!refusals.has(test)) refusals.set(test, reason);
  return [...refusals].map(([test, reason]) => ({ test, reason }));
}

const refusalText = (refusals) => refusals.map(({ test, reason }) => `${test} (${reason})`).join("; ");

export function checkDeclarations({ items, subject, trustRoot, pins, now, observedCaseIds = new Set(), testRecords }) {
  const closed = {};
  const refused = [];
  const refuse = (feature, reason) => refused.push({ feature: String(feature), reason });
  const expected = subjectDigest({ party: subject?.party, artifactSha256: pins.artifactSha256, configSha256: pins.configSha256 });
  if (!subject?.party?.id || subjectDigest(subject) !== expected) {
    for (const item of items) refuse(item?.feature, "void: signed for another build, Account or configuration");
    return { closed, refused };
  }
  for (const item of items) {
    const feature = item?.feature;
    const fields = DECLARATION_FIELDS.every((key) => item?.[key] !== undefined) && Array.isArray(item.testIds) && item.testIds.length > 0;
    if (!fields || item.kind !== "declaration" || typeof item.signature !== "string") {
      refuse(feature, "malformed item");
      continue;
    }
    if (item.subjectSha256 !== expected) {
      refuse(feature, "void: signed for another build, Account or configuration");
      continue;
    }
    const issued = Date.parse(item.issuedAt);
    const expires = Date.parse(item.expiresAt);
    if (!(issued <= expires)) {
      refuse(feature, "malformed dates");
      continue;
    }
    if (expires <= now.getTime()) {
      refuse(feature, "expired");
      continue;
    }
    const pem = Object.hasOwn(trustRoot?.signers ?? {}, item.signer) ? trustRoot.signers[item.signer] : undefined;
    const principal = Object.hasOwn(trustRoot?.principals ?? {}, item.signer) ? trustRoot.principals[item.signer] : undefined;
    if (pem === undefined || principal !== subject.party.id || item.signer === subject.party.id) {
      refuse(feature, "signer is not trusted for the party of record");
      continue;
    }
    let valid = false;
    try {
      valid = edVerify(null, Buffer.from(declarationPayload(item)), createPublicKey(pem), Buffer.from(item.signature, "base64"));
    } catch {
      valid = false;
    }
    if (!valid) {
      refuse(feature, "bad signature (text, evidence, Core line or test list changed after signing)");
      continue;
    }
    const refusals = declarationRefusals(item, { observedCaseIds, testRecords });
    if (refusals.length > 0) {
      refuse(feature, `the row is refused because ${refusals.length} of its ${item.testIds.length} test(s) cannot be closed by it: ${refusalText(refusals)}`);
      continue;
    }
    for (const id of item.testIds) closed[id] ??= feature;
  }
  return { closed, refused };
}

/** The --verify-declarations command: JSON on stdout, reasons on stderr. Exit 0 always, so a tally reads only the JSON. */
async function verifyDeclarationsCommand({ options, env, out, err }) {
  const signedDir = resolve(options["verify-declarations"]);
  const runDirs = expandRunDirs((options.run ?? []).map((dir) => resolve(dir)));
  if (runDirs.length === 0) throw new UsageError("--verify-declarations needs --run RUNDIR.");
  const { pins } = readPins(runDirs);
  const file = join(signedDir, "declarations.json");
  // The suite that ties each test to its feature: --suite, PDPP_SUITE_DIR, or the one the run recorded. Without it nothing is tied.
  let testRecords;
  try {
    testRecords = await loadTestRecords(loadSuite(resolveSuite(options, env, runDirs)));
  } catch (error) {
    err.write(`tests cannot be tied to features, so no declaration closes anything: ${error.message}\n`);
  }
  let result = { closed: {}, refused: [] };
  if (existsSync(file) && existsSync(join(signedDir, "subject.json")) && existsSync(join(signedDir, "trust-root.json"))) {
    try {
      const items = readJson(file);
      if (!Array.isArray(items)) throw new Error("not a list");
      result = checkDeclarations({
        items,
        subject: readJson(join(signedDir, "subject.json")),
        trustRoot: readJson(join(signedDir, "trust-root.json")),
        pins,
        now: options.now ? new Date(options.now) : new Date(),
        observedCaseIds: runObservedCases(runDirs),
        testRecords,
      });
    } catch (error) {
      err.write(`declarations in ${signedDir} are unreadable: ${error.message}\n`);
    }
  } else {
    err.write(`no signed declarations in ${signedDir}\n`);
  }
  for (const { feature, reason } of result.refused) err.write(`declaration ${feature} closes nothing: ${reason}\n`);
  const sorted = Object.fromEntries(Object.entries(result.closed).sort(([a], [b]) => (a < b ? -1 : 1)));
  out.write(`${JSON.stringify(sorted, null, 2)}\n`);
  return 0;
}

// ---------------------------------------------------------------- input: keys and lines

/** Reads single keys and lines from a terminal (raw mode) or a pipe. End of input reads as `q`, never as consent. */
class Keyboard {
  constructor(stream, out) {
    this.stream = stream;
    this.out = out;
    this.queue = [];
    this.waiting = null;
    this.ended = false;
    stream.on("data", (chunk) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          this.close();
          out.write("\nInterrupted. Nothing was signed.\n");
          process.exit(130);
        }
        this.queue.push(char);
      }
      this.wake();
    });
    stream.on("end", () => {
      this.ended = true;
      this.wake();
    });
    if (stream.isTTY) stream.setRawMode(true);
    stream.resume();
  }

  wake() {
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.();
  }

  async next() {
    while (this.queue.length === 0) {
      if (this.ended) return null;
      await new Promise((resolveWait) => {
        this.waiting = resolveWait;
      });
    }
    return this.queue.shift();
  }

  /** One of `allowed` (lowercase). Anything else asks again. End of input answers `q`. */
  async key(prompt, allowed) {
    for (;;) {
      this.out.write(prompt);
      const char = await this.next();
      if (char === null) {
        this.out.write("q\n");
        return "q";
      }
      const lower = char.toLowerCase();
      if (allowed.includes(lower)) {
        this.out.write(`${lower}\n`);
        return lower;
      }
      if (lower === "\r" || lower === "\n") this.out.write("\n");
    }
  }

  /** A line, with `fallback` when empty. End of input ends the line. */
  async line(prompt, fallback) {
    this.out.write(`${prompt}${fallback ? ` [${fallback}]` : ""}: `);
    let text = "";
    for (;;) {
      const char = await this.next();
      if (char === null || char === "\n" || char === "\r") break;
      if (char === "\u007f" || char === "\b") text = text.slice(0, -1);
      else text += char;
    }
    this.out.write(this.stream.isTTY ? "\n" : `${text}\n`);
    return oneLine(text) || fallback || "";
  }

  close() {
    if (this.stream.isTTY) this.stream.setRawMode(false);
    this.stream.pause();
  }
}

// ---------------------------------------------------------------- key and identity

function insideGitWorkTree(path) {
  for (let dir = resolve(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return true;
    if (dirname(dir) === dir) return false;
  }
}

/** Create the signing key on first use (mode 0600) or reuse it. Never prints or returns the private half as text. */
function ensureKey(keyPath) {
  if (insideGitWorkTree(dirname(keyPath))) {
    throw new UsageError(`The key path ${keyPath} is inside a git work tree. Keep the key outside any repository.`);
  }
  if (existsSync(keyPath)) {
    if (statSync(keyPath).mode & 0o077) {
      throw new UsageError(`The key ${keyPath} is readable by others. Run: chmod 600 ${keyPath}`);
    }
    return { privateKey: createPrivateKey(readFileSync(keyPath)), created: false };
  }
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  writeFileSync(`${keyPath}.pub`, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
  return { privateKey, created: true };
}

async function resolveIdentity({ options, configDir, keyboard, out, dryRun }) {
  if (dryRun) {
    return { partyId: options["party-id"] ?? DEFAULT_PARTY, signer: DRY_RUN_SIGNER };
  }
  const file = join(configDir, "signer.json");
  const saved = existsSync(file) ? readJson(file) : {};
  const flagged = {
    partyId: options["party-id"],
    name: options["signer-name"],
    title: options["signer-title"],
    organisation: options["signer-org"],
  };
  let identity = { ...saved };
  for (const [key, value] of Object.entries(flagged)) if (value !== undefined) identity[key] = value;
  const complete = ["partyId", "name", "title", "organisation"].every((key) => identity[key]);
  const given = Object.values(flagged).every((value) => value !== undefined);
  if (!given) {
    if (complete) {
      out.write(`\nParty of record: ${identity.partyId}\nSigner: ${identity.name}, ${identity.title}, ${identity.organisation}\n`);
      if ((await keyboard.key("Confirm [Enter or c = keep, e = change]: ", ["c", "e", "\r", "\n"])) === "e") {
        identity = {};
      }
    }
    if (!identity.partyId) {
      identity.partyId = await keyboard.line("Party of record (the deploying organisation)", saved.partyId ?? DEFAULT_PARTY);
      identity.name = await keyboard.line("Responsible person who signs for it: name", saved.name);
      identity.title = await keyboard.line("Their title", saved.title);
      identity.organisation = await keyboard.line("Their organisation", saved.organisation ?? identity.partyId);
    }
  }
  for (const key of ["partyId", "name", "title", "organisation"]) {
    if (!identity[key] || /[\u0000-\u001f\u007f]/u.test(identity[key])) {
      throw new UsageError(`The signing identity needs a one-line ${key}.`);
    }
  }
  const signer = `${identity.name}, ${identity.title}, ${identity.organisation}`;
  if (signer === identity.partyId || identity.name === identity.partyId) {
    throw new UsageError("The signer must be a named person, not the party itself.");
  }
  return { partyId: identity.partyId, signer, saved: { ...identity } };
}

// ---------------------------------------------------------------- suite

function resolveSuite(options, env, runDirs) {
  const explicit = options.suite ?? env.PDPP_SUITE_DIR;
  if (explicit) return resolve(explicit);
  const provenance = join(runDirs[0], "provenance.json");
  const commit = existsSync(provenance) ? readJson(provenance).suite?.commit : undefined;
  const cache = env.PDPP_SUITE_CACHE ?? join(env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "pdpp-conformance");
  const candidate = commit ? join(cache, commit, "packages", "conformance-suite") : undefined;
  if (candidate && existsSync(candidate)) return candidate;
  throw new UsageError(
    "Cannot find the suite this run used. Pass --suite DIR (the packages/conformance-suite of the checkout that ran it).",
  );
}

const loadSuite = (suiteDir) => (rel) => import(pathToFileURL(join(suiteDir, rel)).href);

// ---------------------------------------------------------------- slots

/** The `ready` slots with a statement, merged when they share one text and one statementGroup. */
function readySlots(slotsDir) {
  const merged = new Map();
  const notReady = {};
  for (const file of readdirSync(slotsDir).filter((name) => name.endsWith(".json")).sort()) {
    const slot = readJson(join(slotsDir, file));
    const status = slot._slot?.status ?? "no _slot";
    if (status !== "ready" || typeof slot.statement !== "string" || slot.statement.trim() === "") {
      notReady[status] = (notReady[status] ?? 0) + 1;
      continue;
    }
    const group = slot._slot.statementGroup;
    const key = group ? `${JSON.stringify([...group].sort())}\u0000${slot.statement}` : file;
    const held = merged.get(key);
    const entry = {
      requirementId: slot.requirementIds.join(","),
      requirementIds: slot.requirementIds,
      statement: slot.statement,
      coreLines: [{ id: slot.requirementIds.join(","), line: slot._slot.coreLine, text: slot._slot.coreText }],
      evidence: slot._slot.reviewState ?? "",
    };
    if (held) {
      held.requirementIds = [...held.requirementIds, ...entry.requirementIds];
      held.coreLines.push(...entry.coreLines);
    } else {
      merged.set(key, entry);
    }
  }
  return { slots: [...merged.values()], notReady };
}

/**
 * One --run value as the run dirs it means. A run dir (has subject-pins.json) is itself; DIR/run is that run's dir; and a top-level
 * pair run dir DIR (for example .../pairwf-12111811) means its shard runs, the sibling dirs DIR-s0/run, DIR-s1/run, ... A shard dir
 * is a sibling of DIR, not a child. Anything else is returned unchanged, so readPins names the missing file.
 */
function expandRunDir(dir) {
  if (existsSync(join(dir, "subject-pins.json"))) return [dir];
  if (existsSync(join(dir, "run", "subject-pins.json"))) return [join(dir, "run")];
  const parent = dirname(dir);
  const prefix = `${basename(dir)}-s`;
  const shards = existsSync(parent)
    ? readdirSync(parent)
        .filter((name) => name.startsWith(prefix) && /^\d+$/u.test(name.slice(prefix.length)) && existsSync(join(parent, name, "run")))
        .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
    : [];
  return shards.length === 0 ? [dir] : shards.map((name) => join(parent, name, "run"));
}

const expandRunDirs = (dirs) => dirs.flatMap(expandRunDir);

/** The pins every run wrote; several runs (shards) must agree. */
function readPins(runDirs) {
  const allPins = runDirs.map((dir) => {
    const file = join(dir, "subject-pins.json");
    if (!existsSync(file)) {
      throw new UsageError(`${dir} has no subject-pins.json. Only a run made by the earlier kit run.sh wrote one.`);
    }
    return { dir, pins: readJson(file) };
  });
  const [{ pins }] = allPins;
  for (const entry of allPins) {
    const digests = [...entry.pins.artifactSha256, entry.pins.configSha256];
    if (!digests.every((digest) => SHA256.test(digest))) throw new UsageError(`${entry.dir}/subject-pins.json is malformed.`);
    if (JSON.stringify([...entry.pins.artifactSha256].sort()) !== JSON.stringify([...pins.artifactSha256].sort()) ||
      entry.pins.configSha256 !== pins.configSha256) {
      throw new UsageError(`${entry.dir} ran a different build or configuration than ${runDirs[0]}. Sign for one build at a time.`);
    }
  }
  return { pins };
}

/**
 * The joined report of the run and the subject id it records. `--report FILE`, else RUNS/NAME.page.json.private.json beside shard dirs
 * `NAME-s<N>/run` when that file exists. The subject id is the report's; without a report, the shards' assessment.json (all agree).
 */
function readRunSubject(runDirs, options) {
  let reportFile = options.report === undefined ? undefined : resolve(options.report);
  if (reportFile === undefined) {
    const names = new Set(runDirs.map((dir) => /^(.*)-s\d+$/u.exec(basename(dirname(dir)))?.[1] ?? null));
    const [name] = [...names];
    if (names.size === 1 && name !== null) {
      const candidate = join(dirname(dirname(runDirs[0])), `${name}.page.json.private.json`);
      if (existsSync(candidate)) reportFile = candidate;
    }
  } else if (!existsSync(reportFile)) {
    throw new UsageError(`No report at ${reportFile}.`);
  }
  const report = reportFile === undefined ? undefined : readJson(reportFile);
  const ids = new Set();
  for (const dir of runDirs) {
    const file = join(dir, "assessment.json");
    const id = existsSync(file) ? readJson(file).subject?.id : undefined;
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  if (ids.size > 1) throw new UsageError(`The runs record different subject ids (${[...ids].join(", ")}). Sign for one subject at a time.`);
  const subjectId = report?.subject?.id ?? [...ids][0];
  if (report && ids.size === 1 && report.subject?.id !== [...ids][0]) {
    throw new UsageError(`The report ${reportFile} names subject ${report.subject?.id}, the run's assessment.json names ${[...ids][0]}.`);
  }
  return { reportFile, report, subjectId: typeof subjectId === "string" && subjectId.length > 0 ? subjectId : undefined };
}

function describeChange(oldPins, newPins) {
  if (!oldPins) return "the pins it was signed for are not on file";
  const names = { personalServer: "the Personal Server build", account: "the Account build", config: "the configuration" };
  const changed = Object.entries(names).filter(
    ([key]) => oldPins.components?.[key]?.sha256 !== newPins.components?.[key]?.sha256,
  );
  return changed.length === 0 ? "the pins differ" : `changed: ${changed.map(([, text]) => text).join(", ")}`;
}

// ---------------------------------------------------------------- main

export async function main(argv, io = {}) {
  const env = io.env ?? process.env;
  const out = io.stdout ?? process.stdout;
  const err = io.stderr ?? process.stderr;
  const { values: options } = parseArgs({
    args: argv,
    options: {
      run: { type: "string", multiple: true },
      suite: { type: "string" },
      slots: { type: "string" },
      declarations: { type: "string" },
      "verify-declarations": { type: "string" },
      out: { type: "string" },
      "config-dir": { type: "string" },
      key: { type: "string" },
      days: { type: "string" },
      now: { type: "string" },
      "dry-run": { type: "boolean" },
      "accept-all": { type: "boolean" },
      report: { type: "string" },
      "party-id": { type: "string" },
      "signer-name": { type: "string" },
      "signer-title": { type: "string" },
      "signer-org": { type: "string" },
    },
  });
  const dryRun = options["dry-run"] === true;
  const acceptAll = options["accept-all"] === true;
  const runDirs = expandRunDirs((options.run ?? []).map((dir) => resolve(dir)));
  if (runDirs.length === 0) throw new UsageError("Need --run RUNDIR (a run folder).");
  const days = Number(options.days ?? "90");
  if (!(days > 0 && days <= 365)) throw new UsageError("--days must be above 0 and at most 365.");

  if (options["verify-declarations"] !== undefined) return await verifyDeclarationsCommand({ options, env, out, err });

  // 1. The pins the run wrote. Several runs (shards) must agree.
  const { pins } = readPins(runDirs);
  const runSubject = readRunSubject(runDirs, options);

  const suiteDir = resolveSuite(options, env, runDirs);
  const load = loadSuite(suiteDir);
  const attestation = await load("src/report/attestation.ts");
  const publish = await load("src/report/publish.ts");

  const configDir = resolve(options["config-dir"] ?? join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "pdpp-conformance"));
  const outDir = resolve(options.out ?? (dryRun ? join(runDirs[0], "signing-dry-run") : join(configDir, "signed")));
  const slotsDir = resolve(options.slots ?? join(dirname(new URL(import.meta.url).pathname), "..", "statements", "slots"));
  if (!existsSync(slotsDir)) throw new UsageError(`No statement slots at ${slotsDir}. Pass --slots DIR.`);

  const { slots: staticSlots, notReady } = readySlots(slotsDir);
  // Statements about the exact words the product served in this run: one per text and question, from the run's joined report.
  const words = readingSlots(runSubject.report);
  const slots = [...staticSlots, ...words.slots];
  const declarationsDir = resolve(options.declarations ?? join(dirname(new URL(import.meta.url).pathname), "..", "statements", "declarations"));
  const { items: declarations, notReady: declarationsNotReady } = readyDeclarations(declarationsDir);
  const notReadyText = (counts) => Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(", ") || "none";
  // A declaration is signed only if every test it lists is one the pinned suite ties to its feature and no run recorded a pass
  // or fail for it. One refused test refuses the signing step: nothing is shown, signed or written.
  const observedCaseIds = runObservedCases(runDirs);
  const testRecords = await loadTestRecords(load);
  const refusedDeclarations = declarations.map((item) => ({ item, refusals: declarationRefusals(item, { observedCaseIds, testRecords }) })).filter(({ refusals }) => refusals.length > 0);
  if (refusedDeclarations.length > 0) {
    out.write(`Not signing: ${refusedDeclarations.length} of ${declarations.length} declaration item(s) list a test they may not close.\n`);
    for (const { item, refusals } of refusedDeclarations) {
      out.write(`NOT SIGNED declaration ${item.feature}: ${refusals.length} of ${item.testIds.length} test(s) refused\n${refusals.map(({ test, reason }) => `  ${test}: ${reason}\n`).join("")}`);
    }
    out.write("Fix the declaration rows (or the suite pin), then run this again. Nothing was signed and nothing was written.\n");
    return 1;
  }
  out.write(
    `Run ${runDirs.join(", ")}\nPins: Personal Server ${pins.artifactSha256[0].slice(0, 12)}, Account ${pins.artifactSha256[1].slice(0, 12)}, configuration ${pins.configSha256.slice(0, 12)}\n` +
      `${slots.length} statement(s) ready to review (${words.slots.length} about the product's own words). Not ready: ${notReadyText(notReady)}.\n` +
      (words.refused.length > 0 ? `Not offered, the captured text does not match its digest: ${words.refused.map(({ requirementId }) => requirementId).join(", ")}.\n` : "") +
      (runSubject.report === undefined ? "No joined report of the run: statements about the product's own words need one (--report FILE), so none is offered.\n" : "") +
      `${declarations.length} declaration item(s) ready to review (closing ${new Set(declarations.flatMap(({ testIds }) => testIds)).size} tests as does-not-apply). Not ready: ${notReadyText(declarationsNotReady)}.\n` +
      `${dryRun ? "DRY RUN: a throwaway key, every ready item accepted, nothing real signed.\n" : ""}`,
  );

  // 2. Signatures made for other pins are void.
  let signedBefore = new Set();
  let declaredBefore = new Set();
  let voided; // set when earlier signatures are void because the pins changed; renamed aside only when new ones are written
  let earlier = { statements: new Map(), declarations: new Map() };
  const previousSubject = join(outDir, "subject.json");
  const previousFiles = { statements: join(outDir, "statements.json"), declarations: join(outDir, "declarations.json") };
  if (existsSync(previousSubject) && (existsSync(previousFiles.statements) || existsSync(previousFiles.declarations))) {
    const previous = readJson(previousSubject);
    const previousStatements = existsSync(previousFiles.statements) ? readJson(previousFiles.statements) : [];
    const previousDeclarations = existsSync(previousFiles.declarations) ? readJson(previousFiles.declarations) : [];
    const oldSubjectSha = attestation.subjectSha256(previous);
    const newSubjectSha = attestation.subjectSha256({ ...previous, artifactSha256: pins.artifactSha256, configSha256: pins.configSha256 });
    if (oldSubjectSha !== newSubjectSha) {
      const oldPins = existsSync(join(outDir, "subject-pins.json")) ? readJson(join(outDir, "subject-pins.json")) : undefined;
      out.write(
        `\nVOID: ${previousStatements.length} statement signature(s) and ${previousDeclarations.length} declaration signature(s) in ${outDir} were made for another build or configuration (${describeChange(oldPins, pins)}).\n` +
          `Void statements: ${previousStatements.flatMap(({ requirementIds }) => requirementIds).join(", ") || "none"}\n` +
          `Void declarations: ${previousDeclarations.map(({ feature }) => feature).join(", ") || "none"}\n` +
          "The same review follows. Accept again what still holds.\n",
      );
      voided = { oldSubjectSha, partyId: previous.party?.id };
      earlier = earlierShown(outDir, previousStatements, previousDeclarations);
    } else {
      signedBefore = new Set(previousStatements.flatMap(({ requirementIds }) => requirementIds));
      declaredBefore = new Set(previousDeclarations.map(({ feature }) => feature));
    }
  }

  if (slots.length === 0 && declarations.length === 0) {
    out.write("Nothing to sign: no statement slot and no declaration item is ready.\n");
    return 0;
  }

  const keyboard = dryRun ? undefined : new Keyboard(io.stdin ?? process.stdin, out);
  try {
    // 3. Who signs.
    const identity = await resolveIdentity({ options, configDir, keyboard, out, dryRun });

    // 4. Review. Items signed before for other pins whose shown text and evidence are byte-identical are offered for one
    // confirmation; everything else (changed or new) is shown one at a time.
    const subjectPartyId = runSubject.subjectId ?? identity.partyId;
    const carry = voided?.partyId === subjectPartyId;
    const unchanged = carry ? slots.filter((slot) => sameShown(earlier.statements.get(statementKey(slot)), shownStatement(slot))) : [];
    const unchangedDeclarations = carry ? declarations.filter((item) => sameShown(earlier.declarations.get(item.feature), shownDeclaration(item))) : [];
    const accepted = [];
    const acceptedDeclarations = [];
    let resigned = 0;
    if (unchanged.length + unchangedDeclarations.length > 0) {
      out.write(
        `\n${unchanged.length + unchangedDeclarations.length} item(s) were signed before for other pins and their text and evidence are byte-identical to what was signed:\n` +
          `${unchanged.map((slot) => `  statement ${slot.requirementIds.join(", ")}\n`).join("")}${unchangedDeclarations.map((item) => `  declaration ${item.feature}\n`).join("")}`,
      );
    }
    let toReview = slots;
    let declarationsToReview = declarations;
    if (dryRun || acceptAll) {
      accepted.push(...slots);
      acceptedDeclarations.push(...declarations);
      resigned = unchanged.length + unchangedDeclarations.length;
      if (!dryRun) {
        out.write(
          `\n--accept-all: ${slots.length} statement(s) and ${declarations.length} declaration item(s) are accepted without a per-item prompt.\n` +
            `${accepted.length} statement(s) accepted: ${accepted.flatMap(({ requirementIds }) => requirementIds).join(", ") || "none"}\n` +
            `${acceptedDeclarations.length} declaration item(s) accepted: ${acceptedDeclarations.map(({ feature }) => feature).join(", ") || "none"}\n` +
            `${resigned > 0 ? `${resigned} of them are unchanged items re-signed for the new pins.\n` : ""}` +
            `You sign as ${identity.signer} for ${identity.partyId} (subject ${subjectPartyId}), for these pins, ${days} days.\n`,
        );
        if ((await keyboard.key("Sign them? [y] yes  [n] no: ", ["y", "n"])) !== "y") {
          out.write("Nothing was signed.\n");
          return 0;
        }
      }
    } else {
      if (unchanged.length + unchangedDeclarations.length > 0) {
        const choice = await keyboard.key("  [a] re-sign all of these  [r] review each one  [q] quit and sign nothing: ", ["a", "r", "q"]);
        if (choice === "q") {
          out.write("Quit. Nothing was signed and nothing was written.\n");
          return 0;
        }
        if (choice === "a") {
          accepted.push(...unchanged);
          acceptedDeclarations.push(...unchangedDeclarations);
          resigned = unchanged.length + unchangedDeclarations.length;
          toReview = slots.filter((slot) => !unchanged.includes(slot));
          declarationsToReview = declarations.filter((item) => !unchangedDeclarations.includes(item));
          out.write("The rest are changed or new and follow one at a time.\n");
        }
      }
      for (const [index, slot] of toReview.entries()) {
        out.write(`\n[${index + 1}/${toReview.length}] ${slot.requirementIds.join(", ")}${slot.requirementIds.some((id) => signedBefore.has(id)) ? "  (already signed for this build)" : ""}\n`);
        for (const { id, line, text } of slot.coreLines) out.write(`  Core ${line}${slot.coreLines.length > 1 ? ` (${id})` : ""}: ${oneLine(text)}\n`);
        if (slot.text !== undefined) out.write(`  The words (${slot.kind}, sha256 ${slot.readings[0]}):\n${slot.text.split("\n").map((line) => `    | ${line}`).join("\n")}\n  The question: ${oneLine(slot.asks)}\n`);
        out.write(`  Statement: ${oneLine(slot.statement)}\n  Evidence: ${slot.evidence || "none recorded"}\n`);
        const answer = await keyboard.key("  [a] accept  [s] skip  [q] quit and sign nothing: ", ["a", "s", "q"]);
        if (answer === "q") {
          out.write("Quit. Nothing was signed and nothing was written.\n");
          return 0;
        }
        if (answer === "a") accepted.push(slot);
      }
      for (const [index, item] of declarationsToReview.entries()) {
        out.write(`\n[declaration ${index + 1}/${declarationsToReview.length}] ${item.feature}${declaredBefore.has(item.feature) ? "  (already signed for this build)" : ""}\n`);
        if (item.whatItIs) out.write(`  What it is: ${oneLine(item.whatItIs)}\n`);
        out.write(`  Answer: ${oneLine(item.answer)}\n`);
        out.write(`  Closes ${item.testIds.length} test(s) as does-not-apply:\n${item.testIds.map((id) => `    ${id}\n`).join("")}`);
        out.write(`  Evidence: ${oneLine(item.evidence) || "none recorded"}\n  Core: ${oneLine(item.core) || "none recorded"}\n`);
        const answer = await keyboard.key("  [a] accept  [s] skip  [q] quit and sign nothing: ", ["a", "s", "q"]);
        if (answer === "q") {
          out.write("Quit. Nothing was signed and nothing was written.\n");
          return 0;
        }
        if (answer === "a") acceptedDeclarations.push(item);
      }
      if (accepted.length === 0 && acceptedDeclarations.length === 0) {
        out.write("\nNothing accepted. Nothing was signed.\n");
        return 0;
      }
      out.write(`\n${accepted.length} statement(s) accepted: ${accepted.flatMap(({ requirementIds }) => requirementIds).join(", ") || "none"}\n`);
      out.write(`${acceptedDeclarations.length} declaration item(s) accepted: ${acceptedDeclarations.map(({ feature }) => feature).join(", ") || "none"}\n`);
      if (resigned > 0) out.write(`${resigned} of them are unchanged items re-signed for the new pins.\n`);
      out.write(`You sign as ${identity.signer} for ${identity.partyId} (subject ${subjectPartyId}), for these pins, ${days} days.\n`);
      if ((await keyboard.key("Sign them? [y] yes  [n] no: ", ["y", "n"])) !== "y") {
        out.write("Nothing was signed.\n");
        return 0;
      }
    }

    // 5. Key: created now, not before, so a quit leaves nothing behind. A dry run's key lives and dies in a temporary directory.
    let throwawayDir;
    try {
      let privateKey;
      if (dryRun) {
        throwawayDir = mkdtempSync(join(tmpdir(), "pdpp-sign-dry-"));
        const onSignal = () => {
          rmSync(throwawayDir, { recursive: true, force: true });
          process.exit(130);
        };
        process.once("SIGINT", onSignal);
        process.once("SIGTERM", onSignal);
        ({ privateKey } = ensureKey(join(throwawayDir, "dry-run-key.pem")));
      } else {
        const keyPath = resolve(options.key ?? join(configDir, "signing-key.pem"));
        let created;
        ({ privateKey, created } = ensureKey(keyPath));
        out.write(created ? `Created a new signing key at ${keyPath} (mode 0600). Back it up; it is the only copy.\n` : `Using the signing key at ${keyPath}.\n`);
      }

      const subject = { party: { id: subjectPartyId }, artifactSha256: pins.artifactSha256, configSha256: pins.configSha256 };
      const subjectSha = attestation.subjectSha256(subject);
      const issued = options.now ? new Date(options.now) : new Date();
      issued.setUTCMilliseconds(0);
      const stamp = (date) => date.toISOString().replace(".000Z", "Z");
      const statements = accepted.map((slot) => {
        const fields = {
          kind: "self-signed",
          requirementIds: slot.requirementIds,
          signer: identity.signer,
          statement: slot.statement,
          ...(slot.readings && { readings: slot.readings }),
          issuedAt: stamp(issued),
          expiresAt: stamp(new Date(issued.getTime() + days * 86_400_000)),
          subjectSha256: subjectSha,
        };
        const signature = edSign(null, Buffer.from(attestation.statementPayload(fields)), privateKey).toString("base64");
        return { ...fields, signature };
      });
      const declared = acceptedDeclarations.map((item) => {
        const fields = {
          kind: "declaration",
          feature: item.feature,
          answer: item.answer,
          evidence: item.evidence,
          core: item.core,
          testIds: [...item.testIds].sort(),
          signer: identity.signer,
          issuedAt: stamp(issued),
          expiresAt: stamp(new Date(issued.getTime() + days * 86_400_000)),
          subjectSha256: subjectSha,
        };
        return { ...fields, signature: edSign(null, Buffer.from(declarationPayload(fields)), privateKey).toString("base64") };
      });
      const trustRoot = {
        signers: { [identity.signer]: createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString() },
        principals: { [identity.signer]: subjectPartyId },
      };

      mkdirSync(outDir, { recursive: true });
      if (voided) {
        for (const [name, file] of Object.entries(previousFiles)) {
          if (existsSync(file)) renameSync(file, join(outDir, `${name}.void-${voided.oldSubjectSha.slice(0, 12)}.json`));
        }
      }
      writeJson(join(outDir, REVIEWED_FILE), {
        version: 1,
        subjectSha256: subjectSha,
        statements: Object.fromEntries(accepted.map((slot) => [statementKey(slot), shownStatement(slot)])),
        declarations: Object.fromEntries(acceptedDeclarations.map((item) => [item.feature, shownDeclaration(item)])),
      });
      writeJson(join(outDir, "statements.json"), statements);
      writeJson(join(outDir, "declarations.json"), declared);
      writeJson(join(outDir, "subject.json"), subject);
      writeJson(join(outDir, "trust-root.json"), trustRoot);
      writeJson(join(outDir, "subject-pins.json"), pins);
      if (!dryRun && identity.saved) {
        mkdirSync(configDir, { recursive: true, mode: 0o700 });
        writeJson(join(configDir, "signer.json"), identity.saved);
      }

      // 6. The suite's own screening, on the run's report when there is one.
      return await verify({ out, report: runSubject.report, reportFile: runSubject.reportFile, suiteLoad: load, publish, attestation, runDirs, outDir, statements, declared, pins, subject, trustRoot, now: options.now ? new Date(options.now) : new Date(), dryRun, testRecords });
    } finally {
      if (throwawayDir) rmSync(throwawayDir, { recursive: true, force: true });
    }
  } finally {
    keyboard?.close();
  }
}

async function verify({ out, report: realReport, reportFile, suiteLoad, publish, attestation, runDirs, outDir, statements, declared, pins, subject, trustRoot, now, dryRun, testRecords }) {
  const context = publish.buildAttestationContext({ now, subject, trustRoot });
  const parsed = publish.readStatements(statements);
  const ids = [...new Set(parsed.flatMap(({ requirementIds }) => requirementIds))];
  const assessmentFile = join(runDirs[0], "assessment.json");
  let report;
  let source;
  // The suite screens a statement only against a report that records the pins of its run. A run made without
  // --statements-dir records none, so it is screened as a plan; the suite's run with statements screens the real report afterwards.
  const recorded = existsSync(assessmentFile) ? readJson(assessmentFile) : undefined;
  if (realReport) {
    // The run's joined report. Its subject id is the signed party id (checked below); the pins it records are the shards' and
    // the shards' pins are the ones just signed for (readPins), so a joined report without a pin digest takes the signed one.
    if (realReport.subject?.id !== subject.party.id) {
      out.write(`WARNING: the report names subject ${realReport.subject?.id} but the signed party is ${subject.party.id}; admissions would cover no slot.\n`);
    }
    report = { ...realReport, subjectPinDigest: realReport.subjectPinDigest ?? attestation.subjectSha256(subject) };
    source = `the run's joined report ${reportFile}`;
  } else if (recorded?.subjectPinDigest) {
    report = recorded;
    source = "the run's assessment.json";
  } else {
    const { buildAssessmentReport } = await suiteLoad("src/report/result.ts");
    const { reason } = await suiteLoad("src/report/verdict.ts");
    const { CORE_RECORDS } = await suiteLoad("src/requirements/records/index.ts");
    const plan = ids.map((id) => ({ caseId: `statement-slot/${id}`, requirement: CORE_RECORDS.find((record) => record.id === id) }));
    // The suite screens statements only against a report that records its run's pins, so a plan records the pins signed for.
    report = {
      ...buildAssessmentReport({
        subject: { id: subject.party.id, version: "1", limits: [] },
        plan,
        results: plan.map(({ caseId }) => ({ caseId, outcome: "not-run", reason: reason.fixture("signed-statement", "Signed statement") })),
      }),
      subjectPinDigest: attestation.subjectSha256(subject),
    };
    source = recorded
      ? "a plan of the named records (the run's assessment.json records no subject pins: it was made without --statements-dir)"
      : "a plan of the named records (the run left no assessment.json)";
  }
  const screened = publish.screenAssessment(report, parsed, context);
  const closed = new Set((screened.slots ?? []).map(({ requirementId }) => requirementId));
  const refused = screened.refused ?? [];
  for (const { statement, refusals } of refused) {
    out.write(`NOT CLOSED ${statement.requirementIds.join(",")}: ${refusals.map(({ reason }) => reason).join(", ")}\n`);
  }
  if (recorded?.subjectPinDigest) writeJson(join(outDir, "assessment.screened.json"), screened);
  const labels = [...new Set((screened.slots ?? []).map(({ label }) => label))].join(", ");
  out.write(
    `\nVerified with the suite's own screening against ${source}:\n  ${closed.size} of ${ids.length} slot(s) closed${labels ? ` as "${labels}"` : ""}. A statement is attested, never a pass, and changes no measured result.\n` +
      `Wrote ${outDir}\n` +
      (dryRun
        ? "Dry run: the throwaway key is deleted. These statements are not a signature of anyone.\n"
        : `Next: the suite's run with statements, from ${outDir}\n`),
  );
  const open = ids.filter((id) => !closed.has(id));
  if (open.length > 0) out.write(`Not closed: ${open.join(", ")}\n`);
  const declarationCheck = checkDeclarations({ items: declared, subject, trustRoot, pins, now, observedCaseIds: runObservedCases(runDirs), testRecords });
  out.write(
    `\nDeclaration items checked the way the tally checks them: ${declared.length - declarationCheck.refused.length} of ${declared.length} valid, closing ${Object.keys(declarationCheck.closed).length} test(s) as does-not-apply. A declaration is never a pass and changes no measured result.\n`,
  );
  for (const { feature, reason } of declarationCheck.refused) out.write(`NOT CLOSED declaration ${feature}: ${reason}\n`);
  return open.length > 0 || refused.length > 0 || declarationCheck.refused.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`${error instanceof UsageError ? error.message : `sign-statements failed: ${error?.message ?? error}`}\n`);
      process.exit(error instanceof UsageError ? 64 : 70);
    },
  );
}
