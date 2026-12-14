// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const HASH = /^[a-f0-9]{64}$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/u;
const SUITE_VERSION = /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)*$/u;
const GOVERNANCE = "review-and-registration-external" as const;
const PROTOCOL = "0.1.0" as const;
type Status = "pass" | "fail" | "not-tested";
const REASONS: Readonly<Record<string, string>> = {
  "declaration-digest-mismatch": "The published declaration bytes differ from the manifest pin.",
  "declaration-unavailable": "The runner could not read the declaration.",
  "declared-endpoint-inaccessible": "The runner could not confirm this endpoint’s reachability.",
  "declared-public-endpoint-missing": "The declared public endpoint returned 404 or 410.",
  "endpoint-inventory-incomplete": "The manifest does not attest a complete endpoint inventory.",
  "invalid-record-envelope": "A record did not match the Core envelope.",
  "invalid-record-primary-key": "A record’s identity differs from its declared primary key.",
  "invalid-record-consent-time": "A record has an invalid consent time.",
  "invalid-record-page": "The response did not contain a usable record page.",
  "invalid-pdpp-version": "The record page sent an invalid PDPP-Version header.",
  "mismatched-pdpp-version": "The record page used a different HTTP contract version.",
  "missing-pdpp-version": "The record page omitted PDPP-Version.",
  "no-served-records": "Seed at least one synthetic full record in this stream.",
  "owner-read-not-configured": "Provide the Source owner credential and query base.",
  "owner-read-unavailable": "The runner could not complete an owner read.",
  "public-endpoint-response-unverified": "A declared public endpoint answered 200 without a usable JSON object.",
  "repeated-record-identity-in-page": "One record page listed the same record twice.",
  "owner-record-scope-unconfirmed": "The read did not confirm full owner record scope.",
  "record-data-schema-mismatch": "The served record data differs from its declared schema.",
  "record-page-limit": "Use a smaller test account for a complete record walk.",
  "repeated-pagination-cursor": "The server repeated a page cursor.",
  "repeated-record-identity": "The record walk repeated an identity.",
  "unsupported-protocol-version": "The declaration uses a different protocol version.",
};

function malformed(): never {
  throw new Error("This file is not a valid Source report.");
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    malformed();
  }
  return value as Record<string, unknown>;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    malformed();
  }
  return value;
}

function label(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    malformed();
  }
  return value;
}

function hash(value: unknown): string {
  if (typeof value !== "string" || !HASH.test(value)) {
    malformed();
  }
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    malformed();
  }
  return value;
}

function check(row: Record<string, unknown>): { status: Status; httpStatus?: number; reason?: string } {
  const { status, http_status: httpStatus, code } = row;
  if (status !== "pass" && status !== "fail" && status !== "not-tested") {
    malformed();
  }
  if (code !== undefined && typeof code !== "string") {
    malformed();
  }
  if (
    httpStatus !== undefined &&
    (typeof httpStatus !== "number" || !Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)
  ) {
    malformed();
  }
  const reason = typeof code === "string" && Object.hasOwn(REASONS, code) ? REASONS[code] : undefined;
  return { status, ...(httpStatus === undefined ? {} : { httpStatus }), ...(reason ? { reason } : {}) };
}

function outcome(statuses: readonly Status[]): Status {
  if (statuses.includes("fail")) {
    return "fail";
  }
  return statuses.length > 0 && statuses.every((status) => status === "pass") ? "pass" : "not-tested";
}

function readDeclaration(report: Record<string, unknown>) {
  const declared = object(report.declaration);
  const declaration = check(declared);
  const evidence = array(report.declaration_evidence);
  for (const item of evidence) {
    object(item);
  }
  const issues = declared.issues === undefined ? [] : array(declared.issues);
  for (const item of issues) {
    object(item);
  }
  if (declaration.status === "pass") {
    label(declared.source_id);
    label(declared.declaration_version);
  }
  const { declaration_version: version } = declared;
  if (version !== undefined && typeof version !== "string") {
    malformed();
  }

  return {
    ...declaration,
    version: typeof version === "string" && VERSION.test(version) ? version : null,
    issueCount: issues.length,
    evidenceCount: evidence.length,
  };
}

// What the inventory row says besides its status: nothing, or why it is not a pass.
const INVENTORY_CODES = [
  undefined,
  "declared-public-endpoint-missing",
  "endpoint-inventory-incomplete",
  "public-endpoint-response-unverified",
] as const;

function readInventory(value: unknown) {
  const endpointRow = object(value);
  const endpointInventory = check(endpointRow);
  const { code } = endpointRow;
  if (!INVENTORY_CODES.includes(code as (typeof INVENTORY_CODES)[number])) {
    malformed();
  }
  const probes = array(endpointRow.probes).map((probe, index) => {
    const row = object(probe);
    if (row.index !== index) {
      malformed();
    }
    return { index, ...check(row) };
  });
  // The suite fails the inventory only for a declared public endpoint that is missing, and passes it only with a
  // complete inventory whose public endpoints answered. The report does not say which probes were public, so a pass
  // may still list a probe that did not answer; a failed probe always fails the inventory.
  const probeFailed = probes.some((probe) => probe.status === "fail");
  const consistent =
    probeFailed || endpointInventory.status === "fail"
      ? endpointInventory.status === "fail" && code === "declared-public-endpoint-missing" && probeFailed
      : (endpointInventory.status === "pass") === (code === undefined);
  if (!consistent) {
    malformed();
  }

  return { ...endpointInventory, inventoryComplete: code !== "endpoint-inventory-incomplete", probes };
}

function readRecords(value: unknown, declarationStatus: Status) {
  const recordRow = object(value);
  const records = check(recordRow);
  const seen = new Set<string>();
  const streams = array(recordRow.streams).map((streamResult, index) => {
    const row = object(streamResult);
    const stream = label(row.stream);
    if (seen.has(stream)) {
      malformed();
    }
    seen.add(stream);
    const observed = check(row);
    const pagesChecked = count(row.pages_checked);
    const recordsChecked = count(row.records_checked);
    if (observed.status === "pass" && (pagesChecked === 0 || recordsChecked === 0)) {
      malformed();
    }
    return { index, ...observed, pagesChecked, recordsChecked };
  });
  if (
    declarationStatus === "pass"
      ? records.status !== outcome(streams.map((stream) => stream.status))
      : records.status !== "not-tested" || streams.length !== 0
  ) {
    malformed();
  }

  return { ...records, streams };
}

/** Select only display-safe Source evidence. Never hand back the input envelope or raw diagnostics. */
export function parseSourceReport(value: unknown, suiteSha: string, specSha: string) {
  const report = object(value);
  if (report.suite !== "source" || report.protocol_version !== PROTOCOL || report.governance !== GOVERNANCE) {
    throw new Error("Choose a supported PDPP Source report, not a Core report.");
  }
  const suiteVersion = label(report.suite_version);
  if (suiteVersion.length > 64 || !SUITE_VERSION.test(suiteVersion)) {
    malformed();
  }
  const pins = {
    suiteSha256: hash(report.suite_sha256),
    specSha256: hash(report.spec_sha256),
    declarationSha256: hash(report.declaration_sha256),
    targetSha256: hash(report.target_sha256),
  };
  if (pins.suiteSha256 !== suiteSha || pins.specSha256 !== specSha) {
    throw new Error("This Source report uses a different suite or Core revision.");
  }
  label(report.deployment_revision);
  label(report.data);

  const declaration = readDeclaration(report);
  const endpointInventory = readInventory(report.endpoint_inventory);
  const records = readRecords(report.records, declaration.status);
  const { status } = check(report);
  if (status !== outcome([declaration.status, endpointInventory.status, records.status])) {
    malformed();
  }
  return {
    kind: "source" as const,
    protocolVersion: PROTOCOL,
    suiteVersion,
    pins,
    status,
    declaration,
    endpointInventory,
    records,
    governance: GOVERNANCE,
  };
}
