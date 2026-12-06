// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The logic behind /apps ("Is your app on PDPP?").
//
// Read-only view over three lists PDPP already publishes: the signed connector
// catalogue (committed as a snapshot), the Supporters register and the
// conformance register. Nothing here collects data or sends it anywhere.
//
// WORDING RULE: a connector is open-source code anyone can run. It says
// nothing about the company. A company's own status comes only from the
// Supporters and conformance registers, and the first line of a row never says
// the company is on PDPP, supports it, or takes part.

import type { RequiredChecksSummary } from "./connector-evidence.ts";
import type { PublicSupporter } from "./public-supporters.ts";

export type ConnectorTier = "supported" | "preview" | "development";

/** The committed catalogue snapshot (src/data/connector-catalog.json). */
export interface ConnectorSnapshot {
  connectors: readonly {
    display_name: string;
    key: string;
    labels: readonly string[];
    release?: { version: string; digest: string; collection_profile_version: string };
    /** Folder in PDP-Connect/data-connectors, e.g. "connectors/spotify"; null when no manifest was found. */
    source_path?: string | null;
    tier: ConnectorTier;
  }[];
  generated_at: string;
  layer_digest: string;
  manifest_digest: string;
  source: string;
  source_commit: string;
}

export interface ConnectorTestEvidence {
  artifact_digest: string;
  collection_profile_version: string;
  connector_key: string;
  environment: "fixture" | "provider-live";
  report_sha256: string;
  run_date: string;
  summary?: RequiredChecksSummary;
}

/** One row of the conformance register (public/register/index.json). */
export interface RegisterEntry {
  organisation: string;
  role: string;
  since: string;
  specVersion: string;
  state: string;
  status: string;
}

// Supported is the normal case and carries no label; only the caveats do.
export const TIER_LABELS: Record<ConnectorTier, string | null> = {
  development: "In development",
  preview: "Preview",
  supported: null,
};

const MAX_LABELS = 4;
const CONNECTORS_REPO = "https://github.com/PDP-Connect/data-connectors";
const ENDED_STATE = /lapsed|withdrawn|revoked|expired/iu;
const TRAILING_PARENTHETICAL = /\s*\(([^)]*)\)\s*$/u;
const NON_ALPHANUMERIC = /[^\p{L}\p{N}]+/gu;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/u;

/** "2026-09-05" or "2026-11-04T02:08:53Z" to "5 Sep 2026" (UTC, no locale). */
export function formatDate(value: string): string {
  const match = ISO_DATE.exec(value);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!(match && month)) {
    return value;
  }
  return `${Number(match[3])} ${month} ${match[1]}`;
}

function normalise(name: string): string {
  return name.toLocaleLowerCase("en").replace(NON_ALPHANUMERIC, " ").trim();
}

/** "Oura (Browser Sign-In)" to "Oura". The row title keeps the full name. */
export function appName(displayName: string): string {
  return displayName.replace(TRAILING_PARENTHETICAL, "").trim() || displayName;
}

// Names a company could be listed under for this connector: the app name, and
// the bracketed part ("Claude (Anthropic)" is Anthropic's). Matching is by
// whole name, never substring, so "Meta" is not "Metaculus".
function companyNames(displayName: string): string[] {
  const names = [normalise(appName(displayName))];
  const bracketed = TRAILING_PARENTHETICAL.exec(displayName)?.[1];
  if (bracketed) {
    names.push(normalise(bracketed));
  }
  return names;
}

/** What the registers say about one company. */
export interface CompanyStatus {
  /** Registered or Verified statuses on the conformance register that have not ended. */
  registrations: readonly { since: string; status: string }[];
  /** Date the company signed the Principles, when it did. */
  signedOn: string | null;
}

export interface DirectoryEntry {
  /** A company's own standing, for a company with no connector. Empty on connector rows. */
  headline: string;
  id: string;
  kind: "connector" | "company";
  labels: string;
  /** Lower-cased names a search can match: the app and the company. */
  matchNames: readonly string[];
  name: string;
  /** The connector's source on GitHub, pinned to the catalogue's commit. Null for a company row or an unknown folder. */
  sourceUrl: string | null;
  /** Muted line. On a connector row, the company's status only when a register names it; else empty. */
  status: string;
  testEvidence?: { run: string; url: string; summary?: RequiredChecksSummary };
  tier: ConnectorTier | null;
  tierLabel: string | null;
}

export interface Directory {
  catalogueUpdated: string;
  entries: readonly DirectoryEntry[];
}

function isOrganisation(supporter: PublicSupporter): boolean {
  return supporter.type.trim().toLowerCase() !== "individual";
}

function holdsVerified(status: CompanyStatus): boolean {
  return status.registrations.some((registration) => registration.status.startsWith("Verified"));
}

/** The muted status line. Pure wording, tested for every combination. */
/**
 * The company's own standing, from the registers. `subject` is the company's
 * name when a register names it, or "The company" when only a connector exists:
 * an app name such as "Apple Health" is a product, not the company that signs.
 */
export function statusLine(subject: string, status: CompanyStatus): string {
  const registered = status.registrations.map((registration) => `a ${registration.status}`);
  const partner = holdsVerified(status) ? " It is a PDPP Partner." : "";
  if (status.signedOn && registered.length > 0) {
    return `${subject} signed the PDPP Principles on ${formatDate(status.signedOn)} and is ${joinList(registered)}.${partner}`;
  }
  if (status.signedOn) {
    return `${subject} signed the PDPP Principles on ${formatDate(status.signedOn)}. It has not registered with PDPP.`;
  }
  if (registered.length > 0) {
    return `${subject} has not signed the Principles. It is ${joinList(registered)}.${partner}`;
  }
  return `${subject} has not signed the Principles or registered with PDPP.`;
}

function joinList(items: readonly string[]): string {
  if (items.length <= 2) {
    return items.join(" and ");
  }
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** "A, B, C, D + 3 more" */
export function labelsLine(labels: readonly string[]): string {
  if (labels.length <= MAX_LABELS) {
    return labels.join(", ");
  }
  return `${labels.slice(0, MAX_LABELS).join(", ")} + ${labels.length - MAX_LABELS} more`;
}

interface Company {
  name: string;
  registrations: { since: string; status: string }[];
  signedOn: string | null;
}

function collectCompanies(
  supporters: readonly PublicSupporter[],
  register: readonly RegisterEntry[]
): Map<string, Company> {
  const companies = new Map<string, Company>();
  const ensure = (name: string): Company => {
    const key = normalise(name);
    const existing = companies.get(key);
    if (existing) {
      return existing;
    }
    const created: Company = { name, registrations: [], signedOn: null };
    companies.set(key, created);
    return created;
  };
  for (const supporter of supporters) {
    // Individuals are people, not apps. They never reach this page.
    if (isOrganisation(supporter)) {
      const company = ensure(supporter.publicName);
      if (!company.signedOn || supporter.signedOn < company.signedOn) {
        company.signedOn = supporter.signedOn;
      }
    }
  }
  for (const entry of register) {
    if (!ENDED_STATE.test(entry.state)) {
      ensure(entry.organisation).registrations.push({ since: entry.since, status: entry.status });
    }
  }
  return companies;
}

/** Joins the published inputs into the rows the page shows. */
export function buildDirectory({
  evidence = [],
  register,
  snapshot,
  supporters,
}: {
  evidence?: readonly ConnectorTestEvidence[];
  register: readonly RegisterEntry[];
  snapshot: ConnectorSnapshot;
  supporters: readonly PublicSupporter[];
}): Directory {
  const companies = collectCompanies(supporters, register);
  const linked = new Set<string>();
  const entries: DirectoryEntry[] = [];

  for (const connector of snapshot.connectors) {
    const name = appName(connector.display_name);
    const report = evidence.find(
      (item) =>
        item.connector_key === connector.key &&
        item.artifact_digest === connector.release?.digest &&
        item.collection_profile_version === connector.release.collection_profile_version
    );
    const match = companyNames(connector.display_name).find((candidate) => companies.has(candidate));
    const company = match ? companies.get(match) : undefined;
    if (match) {
      linked.add(match);
    }
    entries.push({
      headline: "",
      id: `connector:${connector.key}`,
      kind: "connector",
      labels: connector.labels.length > 0 ? labelsLine(connector.labels) : `Your ${name} data`,
      matchNames: [connector.display_name, company?.name].filter((n): n is string => Boolean(n)).map(lower),
      name: connector.display_name,
      sourceUrl: connector.source_path
        ? `${CONNECTORS_REPO}/tree/${snapshot.source_commit}/${connector.source_path}`
        : null,
      ...(report && {
        testEvidence: {
          run: `${report.environment === "fixture" ? "Fixture run" : "Live-provider run"} · ${formatDate(report.run_date)}`,
          url: `/apps/evidence/${report.report_sha256}`,
          ...(report.summary && { summary: report.summary }),
        },
      }),
      // The page says once, above the list, that companies have not signed
      // unless a row says so; repeating it on every row is noise.
      status: company ? statusLine(company.name, company) : "",
      tier: connector.tier,
      tierLabel: TIER_LABELS[connector.tier],
    });
  }

  const companyEntries: DirectoryEntry[] = [];
  for (const [key, company] of companies) {
    if (!linked.has(key)) {
      companyEntries.push({
        // Lead with what is true and positive: the company's own standing.
        headline: statusLine(company.name, company),
        id: `company:${key}`,
        kind: "company",
        labels: "",
        matchNames: [lower(company.name)],
        name: company.name,
        sourceUrl: null,
        status: `There is no PDPP connector for ${company.name} yet.`,
        tier: null,
        tierLabel: null,
      });
    }
  }
  companyEntries.sort((a, b) => a.name.localeCompare(b.name, "en"));

  return { catalogueUpdated: formatDate(snapshot.generated_at), entries: [...entries, ...companyEntries] };
}

function lower(value: string): string {
  return value.toLocaleLowerCase("en");
}

/**
 * Case-insensitive substring match on the app name and the company name.
 * With no query, every connector is shown; a company with no connector shows
 * only when the search matches it.
 */
export function searchDirectory(entries: readonly DirectoryEntry[], query: string): DirectoryEntry[] {
  const needle = lower(query.trim());
  if (!needle) {
    return entries.filter((entry) => entry.kind === "connector");
  }
  return entries.filter((entry) => entry.matchNames.some((name) => name.includes(needle)));
}
