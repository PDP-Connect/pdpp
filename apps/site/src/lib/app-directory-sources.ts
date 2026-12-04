// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Server-side readers for /apps: the connector catalogue (live, with a copy in
// the repo as the fallback) and the conformance register (in the repo). Neither
// holds personal data. The Supporters register has its own reader in
// public-supporters.ts.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { unstable_cache } from "next/cache";
import { z } from "zod";
import type { ConnectorSnapshot, ConnectorTestEvidence, RegisterEntry } from "./app-directory.ts";
import { CONNECTOR_ARTIFACT_DIGEST, loadConnectorSnapshot, readConnectorRelease } from "./connector-catalog.mjs";
import { readConnectorReport, requiredChecksSummary } from "./connector-evidence.ts";

const SNAPSHOT_PATH = ["src", "data", "connector-catalog.json"] as const;
const EVIDENCE_PATH = ["public", "conformance", "connector-evidence", "index.json"] as const;
const REGISTER_PATH = ["public", "register", "index.json"] as const;
// The catalogue changes when a connector is published, a few times a week at
// most. An hour keeps the page close to it at about 60 requests an hour.
const CATALOGUE_REVALIDATE_SECONDS = 3600;

const snapshotSchema = z.object({
  connectors: z.array(
    z
      .object({
        display_name: z.string(),
        key: z.string(),
        labels: z.array(z.string()),
        release: z.unknown().optional(),
        source_path: z.string().nullable(),
        tier: z.enum(["supported", "preview", "development"]),
      })
      .transform(({ release, ...connector }) => {
        const identity = readConnectorRelease(release);
        return identity ? { ...connector, release: identity } : connector;
      })
  ),
  generated_at: z.string(),
  layer_digest: z.string(),
  manifest_digest: z.string(),
  source: z.string(),
  source_commit: z.string(),
});

const connectorEvidenceSchema = z.object({
  artifact_digest: z.string().regex(CONNECTOR_ARTIFACT_DIGEST),
  collection_profile_version: z.string().min(1),
  connector_key: z.string().min(1),
  environment: z.enum(["fixture", "provider-live"]),
  report_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  run_date: z.iso.date(),
});

const registerSchema = z.array(
  z.object({
    organisation: z.string(),
    role: z.string(),
    since: z.string(),
    specVersion: z.string(),
    state: z.string(),
    status: z.string(),
  })
);

interface ReadConnectorSnapshotOptions {
  loadLive?: () => Promise<unknown>;
  pinnedRevision?: string;
  readBundled?: () => Promise<ConnectorSnapshot>;
}

/** The copy in the repo, refreshed by scripts/sync-connector-catalog.mjs. */
// `siteRoot` defaults to the working directory, which is apps/site when Next
// builds or serves the site. Tests pass it because they may run from elsewhere.
export async function readBundledConnectorSnapshot(siteRoot = process.cwd()): Promise<ConnectorSnapshot> {
  const file = path.join(siteRoot, ...SNAPSHOT_PATH);
  return snapshotSchema.parse(JSON.parse(await readFile(file, "utf8")));
}

// One cache entry for the whole load. Caching each request on its own would
// key the registry requests by their short-lived token and miss every time.
const loadLiveCached = unstable_cache(() => loadConnectorSnapshot(), ["connector-catalog"], {
  revalidate: CATALOGUE_REVALIDATE_SECONDS,
});

// Reads the live catalogue, so a newly published connector shows within the
// hour without a deploy. Any failure, or an empty catalogue, falls back to the
// copy in the repo: the page always renders.
export async function readConnectorSnapshot(options: ReadConnectorSnapshotOptions = {}): Promise<ConnectorSnapshot> {
  const readBundled = options.readBundled ?? readBundledConnectorSnapshot;
  if (options.pinnedRevision !== undefined) {
    const pinned = await readBundled();
    if (pinned.source_commit !== options.pinnedRevision) {
      throw new Error("Pinned connector catalogue revision does not match the bundled snapshot.");
    }
    return pinned;
  }
  try {
    const live = snapshotSchema.parse(await (options.loadLive ?? loadLiveCached)());
    if (live.connectors.length === 0) {
      throw new Error("The live connector catalogue is empty");
    }
    return live;
  } catch {
    // Same rule as the Supporters reader: no payloads or messages in the log.
    console.warn("Unable to load the live connector catalogue; using the copy in the repo.");
    return await readBundled();
  }
}

/** Optional index generated with the published, digest-named reports. */
export async function readConnectorEvidence(siteRoot = process.cwd()): Promise<readonly ConnectorTestEvidence[]> {
  try {
    const file = await readFile(path.join(siteRoot, ...EVIDENCE_PATH), "utf8");
    const rows = z.array(z.unknown()).parse(JSON.parse(file));
    const evidence = await Promise.all(
      rows.map(async (row) => {
        const parsed = connectorEvidenceSchema.safeParse(row);
        if (!parsed.success) {
          return null;
        }
        const entry = parsed.data;
        const report = await readConnectorReport(entry.report_sha256, siteRoot);
        if (
          !report ||
          report.connector_key !== entry.connector_key ||
          report.artifact_digest !== entry.artifact_digest ||
          report.collection_profile_version !== entry.collection_profile_version ||
          report.run_date !== entry.run_date ||
          report.environment !== entry.environment
        ) {
          return null;
        }
        const summary = requiredChecksSummary(report);
        return summary ? { ...entry, summary } : entry;
      })
    );
    return evidence.filter((entry) => entry !== null);
  } catch {
    return [];
  }
}

/** The conformance register. Empty until Registered and Verified open. */
export async function readRegisterEntries(siteRoot = process.cwd()): Promise<readonly RegisterEntry[]> {
  const file = path.join(siteRoot, ...REGISTER_PATH);
  return registerSchema.parse(JSON.parse(await readFile(file, "utf8")));
}
