// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The JSON Schemas of the kit files (ADAPTER-CONTRACT.md section 2) and the check that applies them. A kit holds six
// categories of file and no code; the suite validates each file before a run. An invalid file stops the run before
// any case starts and names the file and the member at fault, so it is never an adapter error inside a case.
//
// The categories and their schemas:
//   answers.json                   ANSWERS_SCHEMA
//   target.json                    TARGET_SCHEMA
//   the launcher's stdout          LAUNCHER_OUTPUT_SCHEMAS (one per verb)
//   owner-review.browser.json      BROWSER_SCRIPT_SCHEMA (also app.browser.json)
//   statements/*.json              STATEMENT_SCHEMA
//   expected.json                  EXPECTED_SCHEMA
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import type { ErrorObject } from "ajv";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

export const LAUNCHER_VERBS = ["up", "down", "reset", "restart", "backup", "restore", "env"] as const;
export type LauncherVerb = (typeof LAUNCHER_VERBS)[number];

/** The route names a target.json may template (ADAPTER-CONTRACT.md 3.2). */
export const ROUTE_NAMES = [
  "ownerToken",
  "connections",
  "ingest",
  "completion",
  "declarationSubmit",
  "declarationRead",
  "ownerGrants",
  "grantsAffected",
  "grantEnd",
  "grantNarrow",
  "grantErase",
  "decommission",
  "history",
  "pendingActions",
  "clientRegister",
  "clientTrust",
  "eligibility",
] as const;

/** The named tasks of an on-screen script (ADAPTER-CONTRACT.md section 2). */
export const BROWSER_TASKS = [
  "show",
  "approve",
  "deny",
  "narrow",
  "set-expiry",
  "set-language",
  "elect-identifier",
  "end",
  "erase",
  "recover",
] as const;

export type KitFileKind = "answers" | "target" | "browser-script" | "statement" | "expected";

const ENV_NAME = "^[A-Za-z_][A-Za-z0-9_]*$";

/** A credential or URL that comes from the environment: the name only, never the value. */
const ENV_REF = {
  type: "object",
  properties: { env: { type: "string", pattern: ENV_NAME } },
  required: ["env"],
  additionalProperties: false,
} as const;

const URL_OR_ENV = {
  oneOf: [{ type: "string", pattern: "^https?://\\S+$" }, ENV_REF],
} as const;

export const ANSWERS_SCHEMA = {
  $id: "pdpp-conformance-kit/answers.json",
  type: "object",
  propertyNames: {
    pattern:
      "^(capability:.+|limit:.+|detected-restore-paths|security-ending|http-facts|installed-profiles|features-not-offered|lifetimes)$",
  },
  additionalProperties: { not: { type: "null" } },
  properties: {
    lifetimes: { type: "object", additionalProperties: { type: ["number", "string"] } },
    "installed-profiles": { type: "array", items: { type: "string" } },
    "features-not-offered": { type: "array", items: { type: "string" } },
    "detected-restore-paths": { type: "array", items: { type: "string" } },
  },
} as const;

export const TARGET_SCHEMA = {
  $id: "pdpp-conformance-kit/target.json",
  type: "object",
  properties: {
    _comment: {},
    id: { type: "string", minLength: 1 },
    version: { type: "string", minLength: 1 },
    discoveryUrl: {
      type: "object",
      properties: { authorizationServer: URL_OR_ENV, resourceServer: URL_OR_ENV },
      minProperties: 1,
      additionalProperties: false,
    },
    clients: {
      type: "array",
      items: {
        type: "object",
        properties: {
          clientId: { type: "string", minLength: 1 },
          redirectUri: { type: "string" },
          secret: ENV_REF,
        },
        required: ["clientId"],
        additionalProperties: true,
      },
    },
    credentials: { type: "object", additionalProperties: ENV_REF },
    routes: {
      type: "object",
      propertyNames: { enum: ROUTE_NAMES },
      additionalProperties: {
        type: "object",
        properties: {
          method: { enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
          path: { type: "string", pattern: "^/" },
          auth: ENV_REF,
          body: {},
          returns: { type: "object", additionalProperties: { type: "string", pattern: "^\\$" } },
        },
        required: ["method", "path"],
        additionalProperties: false,
      },
    },
    entry: URL_OR_ENV,
    /** Migration only: the legacy TypeScript adapter module the run loads until block B11 removes the last one. */
    adapterModule: { type: "string", minLength: 1 },
  },
  required: ["id", "version", "discoveryUrl"],
  additionalProperties: false,
} as const;

const BROWSER_COMMAND = {
  type: "array",
  prefixItems: [
    { enum: ["text", "click", "select", "wait"] },
    { enum: ["id", "name", "css", "xpath"] },
    { type: "string" },
    { type: "string" },
  ],
  minItems: 3,
  maxItems: 4,
} as const;

export const BROWSER_SCRIPT_SCHEMA = {
  $id: "pdpp-conformance-kit/browser-script.json",
  type: "array",
  items: {
    type: "object",
    properties: {
      match: { type: "string", minLength: 1 },
      tasks: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            task: { enum: BROWSER_TASKS },
            commands: { type: "array", items: BROWSER_COMMAND },
          },
          required: ["task", "commands"],
          additionalProperties: false,
        },
      },
    },
    required: ["match", "tasks"],
    additionalProperties: false,
  },
} as const;

const ISO_DATE_TIME = { type: "string", format: "date-time" } as const;

export const STATEMENT_SCHEMA = {
  $id: "pdpp-conformance-kit/statement.json",
  type: "object",
  properties: {
    requirementIds: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    signer: { type: "string", minLength: 1 },
    statement: { type: "string", minLength: 1 },
    signature: { type: "string", minLength: 1 },
    kind: { enum: ["self-signed", "reviewed"] },
    reviewer: { type: "string", minLength: 1 },
    reviewSignature: { type: "string", minLength: 1 },
    issuedAt: ISO_DATE_TIME,
    expiresAt: ISO_DATE_TIME,
    subjectSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
  },
  required: ["requirementIds", "signer", "statement", "signature", "kind", "issuedAt", "expiresAt", "subjectSha256"],
  if: { properties: { kind: { const: "reviewed" } } },
  then: { required: ["reviewer"] },
  additionalProperties: false,
} as const;

export const EXPECTED_SCHEMA = {
  $id: "pdpp-conformance-kit/expected.json",
  type: "object",
  additionalProperties: {
    type: "object",
    properties: {
      verdict: { enum: ["pass", "warning", "fail", "inconclusive", "not-run", "error", "not-applicable"] },
      reason: { type: "string", minLength: 1 },
    },
    required: ["verdict"],
    additionalProperties: false,
  },
} as const;

const STATE = { type: "object", properties: { state: { type: "string" } }, required: ["state"] } as const;
const ENV_MAP = { type: "object", additionalProperties: { type: "string" } } as const;

/** What each verb prints on stdout: one JSON object (ADAPTER-CONTRACT.md 3.1). */
export const LAUNCHER_OUTPUT_SCHEMAS: Readonly<Record<LauncherVerb, object>> = {
  up: {
    type: "object",
    properties: { env: ENV_MAP, servingInstance: {} },
    required: ["env"],
  },
  env: {
    type: "object",
    properties: { env: ENV_MAP },
    required: ["env"],
  },
  down: { ...STATE, properties: { state: { enum: ["stopped"] } } },
  reset: { ...STATE, properties: { state: { enum: ["reset"] } } },
  restart: STATE,
  backup: { type: "object", properties: { backup: { type: "string", minLength: 1 } }, required: ["backup"] },
  restore: {
    type: "object",
    properties: { restored: { type: "string", minLength: 1 }, path: { type: "string", minLength: 1 } },
    required: ["restored", "path"],
  },
};

const SCHEMAS: Readonly<Record<KitFileKind, object>> = {
  answers: ANSWERS_SCHEMA,
  target: TARGET_SCHEMA,
  "browser-script": BROWSER_SCRIPT_SCHEMA,
  statement: STATEMENT_SCHEMA,
  expected: EXPECTED_SCHEMA,
};

/** The six schemas by file name, for publication with a suite version (ADAPTER-CONTRACT.md section 7). */
export function publishedKitSchemas(): Readonly<Record<string, object>> {
  return {
    "answers.schema.json": ANSWERS_SCHEMA,
    "target.schema.json": TARGET_SCHEMA,
    "launcher-output.schema.json": {
      $id: "pdpp-conformance-kit/launcher-output.json",
      oneOf: Object.values(LAUNCHER_OUTPUT_SCHEMAS),
    },
    "browser-script.schema.json": BROWSER_SCRIPT_SCHEMA,
    "statement.schema.json": STATEMENT_SCHEMA,
    "expected.schema.json": EXPECTED_SCHEMA,
  };
}

/** A kit file that does not match its schema. The message names the file and every member at fault. */
export class KitFileError extends Error {
  readonly file: string;
  constructor(file: string, problems: readonly string[]) {
    super(`${file} is not a valid kit file: ${problems.join("; ")}.`);
    this.name = "KitFileError";
    this.file = file;
  }
}

const ajv = new Ajv({ allErrors: true, strict: false, strictNumbers: false });
(addFormats as unknown as (instance: Ajv) => void)(ajv);

const compiled = new Map<object, ReturnType<Ajv["compile"]>>();
function validatorFor(schema: object) {
  let validate = compiled.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    compiled.set(schema, validate);
  }
  return validate;
}

function describe(error: ErrorObject): string {
  const where = error.instancePath === "" ? "the file" : error.instancePath.slice(1).replaceAll("/", ".");
  switch (error.keyword) {
    case "required":
      return `${where} lacks "${String(error.params.missingProperty)}"`;
    case "additionalProperties":
      return `${where} has an unknown member "${String(error.params.additionalProperty)}"`;
    case "propertyNames":
      return `${where} has a name the suite does not read`;
    case "enum":
      return `${where} must be one of ${(error.params.allowedValues as readonly unknown[]).join(", ")}`;
    default:
      return `${where} ${error.message ?? "is invalid"}`;
  }
}

function validateAgainst(file: string, schema: object, value: unknown): void {
  const validate = validatorFor(schema);
  if (validate(value)) {
    return;
  }
  // `propertyNames` and `then`/`if` repeat the parent keyword; keep each distinct message once.
  const problems = [...new Set((validate.errors ?? []).filter((e) => e.keyword !== "if").map(describe))];
  throw new KitFileError(file, problems);
}

/** Check a parsed kit file against its category's schema; throws `KitFileError` naming `file`. */
export function validateKitFile(kind: KitFileKind, file: string, value: unknown): void {
  validateAgainst(file, SCHEMAS[kind], value);
}

/** Check what a launcher verb printed; throws `KitFileError` naming the launcher and the verb. */
export function validateLauncherOutput(verb: LauncherVerb, launcher: string, value: unknown): void {
  validateAgainst(`${launcher} ${verb} output`, LAUNCHER_OUTPUT_SCHEMAS[verb], value);
}
