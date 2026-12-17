// Core 8.L2498c: the contracts a release serves, set against the owner's approved inventory of exactly what the code serves.
//
// The served side is read from the two discovery documents the running server publishes (pdpp_served_contracts). The
// kit recomputes each row's digest from the served descriptor itself (the server's digest is checked, not trusted). A
// contract here is a Core line (the version's major.minor: the access and recovery contracts at 0.1.0 and the resource
// server's 0.1 are the Core 0.1 line; 0.2.0 is the 0.2 line); its digest is the digest of the sorted digests of the
// descriptors that make it up. The approved side is the owner's packet of descriptors (conformance/expected), expanded
// for this deployment's issuer and Account origin and hashed the same way, so a changed, added or removed descriptor
// makes the two sides differ. No routing evidence is produced here: a request's original route needs the server's own
// record of that exact request, which this module does not have.

import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { ResourcesFamily } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
export type ContractReceipt = NonNullable<NonNullable<ResourcesFamily["reviewReceipts"]>["contractInventory"]>;
interface Line {
  readonly digest: string;
  readonly version: string;
  readonly compatibleWithCore01: boolean;
}
type Json = Record<string, unknown>;

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const record = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

/** RFC 8785 for the values descriptors hold: objects, arrays, strings, booleans and integers. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = record(value);
  if (object) {
    return `{${Object.keys(object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
      .join(",")}}`;
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new TypeError("Not canonical");
  return JSON.stringify(value);
}

const lineOf = (version: string) => version.split(".").slice(0, 2).join(".");
const isDigest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** Group verified descriptor digests by Core line; null when a row's digest does not match its descriptor or a line mixes compatibility. */
export function servedLines(rows: readonly unknown[], members?: Map<string, string>): Line[] | null {
  const groups = new Map<string, { compat: boolean; digests: string[] }>();
  for (const raw of rows) {
    const row = record(raw);
    const descriptor = record(row?.descriptor);
    if (!(row && descriptor) || typeof row.version !== "string" || typeof row.compatibleWithCore01 !== "boolean") return null;
    const own = sha(canonical(descriptor));
    if (row.digest !== own || descriptor.version !== row.version || descriptor.compatibleWithCore01 !== row.compatibleWithCore01) return null;
    const line = lineOf(row.version);
    const group = groups.get(line) ?? { compat: row.compatibleWithCore01, digests: [] };
    if (group.compat !== row.compatibleWithCore01 || group.digests.includes(own)) return null;
    group.digests.push(own);
    groups.set(line, group);
    members?.set(own, line);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([version, group]) => ({ digest: sha(canonical([...group.digests].sort())), version, compatibleWithCore01: group.compat }));
}

/**
 * One approved descriptor for this deployment. With an Account origin the packet's templates are used as written. Without
 * one, an authorization-server descriptor takes the packet's own `withoutAccount` form (the endpoints the server serves when
 * no Account origin is configured: its own authorize endpoint, and no pushed-request members). A template that still
 * names {account} with no origin to put there is not an approved descriptor for this deployment.
 */
function expandDescriptor(template: unknown, issuer: string, account: string | undefined, without: Json | undefined): Json | null {
  let descriptor = record(template);
  if (!descriptor) return null;
  if (account === undefined && descriptor.role === "authorization_server") {
    const remove = Array.isArray(without?.remove) ? (without.remove as unknown[]) : [];
    const own = record(without?.members) ?? {};
    descriptor = Object.fromEntries([...Object.entries(descriptor).filter(([key]) => !remove.includes(key)), ...Object.entries(own)]);
  }
  const text = JSON.stringify(descriptor).replaceAll("{issuer}", issuer);
  if (account === undefined && text.includes("{account}")) return null;
  return JSON.parse(account === undefined ? text : text.replaceAll("{account}", account)) as Json;
}

/** The owner's approved descriptors for this deployment's origins, as lines. Null unless the owner set status approved. */
export function approvedLines(
  packet: unknown,
  issuer: string,
  account: string | undefined
): { id: string; lines: Line[]; routes: { requestAlias: string; requestedVersion: string; originalContractDigest: string | null }[] } | null {
  const body = record(packet);
  if (body?.status !== "approved" || typeof body.approvalId !== "string" || !Array.isArray(body.lines)) return null;
  const rows: unknown[] = [];
  for (const raw of body.lines) {
    const line = record(raw);
    if (!(line && Array.isArray(line.descriptors))) return null;
    for (const template of line.descriptors) {
      const descriptor = expandDescriptor(template, issuer, account, record(body.withoutAccount));
      if (!descriptor) return null;
      rows.push({ version: descriptor.version, compatibleWithCore01: descriptor.compatibleWithCore01, descriptor, digest: sha(canonical(descriptor)) });
    }
  }
  const lines = servedLines(rows);
  if (!lines) return null;
  const routes: { requestAlias: string; requestedVersion: string; originalContractDigest: string | null }[] = [];
  for (const raw of Array.isArray(body.routes) ? body.routes : []) {
    const route = record(raw);
    if (typeof route?.requestAlias !== "string" || typeof route.requestedVersion !== "string") return null;
    const line = route.line === null ? undefined : lines.find((candidate) => candidate.version === route.line);
    if (route.line !== null && !line) return null;
    routes.push({ requestAlias: route.requestAlias, requestedVersion: route.requestedVersion, originalContractDigest: line?.digest ?? null });
  }
  return { id: body.approvalId, lines, routes };
}

async function document(http: Fetch, url: string): Promise<Json | undefined> {
  const response = await http(url).catch(() => undefined);
  return response?.status === 200 ? record(await response.json().catch(() => undefined)) : undefined;
}

/** The receipt, or undefined when a document, a digest or the approved packet cannot be read exactly; the rule then stays Not run. */
export async function captureContractInventory(context: {
  readonly base: string;
  readonly http: Fetch;
  readonly packet: unknown;
}): Promise<ContractReceipt | undefined> {
  const as = await document(context.http, `${context.base}/.well-known/oauth-authorization-server/pdpp/v1`);
  const rs = await document(context.http, `${context.base}/.well-known/oauth-protected-resource`);
  const issuer = typeof as?.issuer === "string" ? as.issuer : undefined;
  const authorize = typeof as?.authorization_endpoint === "string" ? as.authorization_endpoint : undefined;
  if (!(issuer && authorize && Array.isArray(as?.pdpp_served_contracts) && Array.isArray(rs?.pdpp_served_contracts))) return undefined;
  // With an Account origin configured the authorize endpoint is the Account's; without one it is the server's own.
  const account = authorize.endsWith("/pdpp/authorize") ? authorize.slice(0, -"/pdpp/authorize".length) : undefined;
  if (account === undefined && authorize !== `${issuer}/authorize`) return undefined;
  const members = new Map<string, string>();
  const served = servedLines([...(as.pdpp_served_contracts as unknown[]), ...(rs.pdpp_served_contracts as unknown[])], members);
  const approved = approvedLines(context.packet, issuer, account);
  if (!(served && approved && served.every((line) => isDigest(line.digest)))) return undefined;
  const releaseDigest = sha(canonical(served.map((line) => line.digest).sort()));
  return {
    provenance: "independently-observed-release",
    releaseDigest,
    observationId: `observation-${randomUUID()}`,
    inventoryComplete: true,
    approved: {
      provenance: "release-owner-approved-inventory",
      releaseDigest,
      approvalId: approved.id,
      inventoryComplete: true,
      contracts: approved.lines,
      routes: approved.routes,
    },
    served,
    routing: [],
    [MEMBER_LINES]: members,
  } as ContractReceipt;
}

const MEMBER_LINES = Symbol("descriptor digest to Core line");

interface Listed {
  readonly responseRequestId: string | null;
  readonly requestedVersion: string | null;
  readonly contractAttempts: readonly string[] | null;
  readonly complete: boolean;
}

/**
 * The receipt with its routing rows. A row is one request the server's own trace shows selecting a contract, keyed by
 * the Request-Id its answer carried (the id the suite sees on that exchange): the version token sent, and the digest
 * of each contract the server tried, as the line it belongs to. Only requests whose token is one an approved route names are
 * given, and a trace the server did not complete is left out.
 */
export function withRouting(receipt: ContractReceipt | undefined, listed: readonly Listed[] | undefined): ContractReceipt | undefined {
  const members = (receipt as unknown as Record<symbol, Map<string, string> | undefined> | undefined)?.[MEMBER_LINES];
  if (!(receipt && listed && members)) return receipt;
  const routing: NonNullable<ContractReceipt["routing"]>[number][] = [];
  for (const entry of listed) {
    const route = receipt.approved.routes.find((candidate) => candidate.requestedVersion === entry.requestedVersion);
    if (!(route && entry.responseRequestId && entry.contractAttempts && entry.complete)) continue;
    const attempts: string[] = [];
    for (const attempt of entry.contractAttempts) {
      const line = members.get(attempt);
      const served = receipt.served.find((candidate) => candidate.version === line);
      if (!served) return receipt;
      attempts.push(served.digest);
    }
    routing.push({
      requestAlias: route.requestAlias,
      requestedVersion: route.requestedVersion,
      originalContractDigest: route.originalContractDigest,
      releaseDigest: receipt.releaseDigest,
      provenance: "independent-router-capture",
      requestId: entry.responseRequestId,
      observationId: `router-${entry.responseRequestId}`,
      attempts,
      complete: true,
    });
  }
  return { ...receipt, routing };
}

/** One synchronous read of the operator's list of contract selections, from a child process, or undefined. */
export function readListedSelections(base: string, operatorToken: string): Listed[] | undefined {
  const script =
    'const r=await fetch(process.argv[1]+"/pdpp/operator/lookup-trace",{headers:{authorization:"Bearer "+process.argv[2]}});' +
    'process.stdout.write(r.status===200?JSON.stringify(await r.json()):"")';
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script, base, operatorToken], { encoding: "utf8", timeout: 10_000 });
  if (run.status !== 0 || !run.stdout) return undefined;
  try {
    const parsed = record(JSON.parse(run.stdout) as unknown);
    return Array.isArray(parsed?.receipts) ? (parsed.receipts as Listed[]) : undefined;
  } catch {
    return undefined;
  }
}
