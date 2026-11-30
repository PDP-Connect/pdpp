// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export interface CanonicalTerminalFactInput {
  readonly coverage_statuses: readonly string[];
  readonly scoped?: boolean;
  readonly stream: string;
}

export interface TerminalRunCommitEnvelopeInput {
  readonly collection_boundary: string;
  readonly commit_id: string;
  readonly connector_id: string;
  readonly connector_instance_id: string;
  readonly device_id: string;
  readonly run_id: string;
  readonly source_instance_id: string;
  readonly state_delta: Readonly<Record<string, unknown>>;
  readonly terminal_facts: readonly CanonicalTerminalFactInput[];
  readonly version: 1 | 2;
}

/**
 * The one hash-authority projection shared by collector and reference server.
 * Version 1 preserves host-locale collation for existing commits. Version 2 uses
 * UTF-16 code-unit order, independent of locale and ICU data. Status sets and
 * object keys already use code-unit order in both versions. Never change the
 * version of a persisted commit when retrying it.
 *
 * Callers MUST pass the connector id exactly as it appears on the wire, NOT a
 * canonicalized form. The collector hashes the envelope it sends and compares
 * that digest against the one the server returns, so both sides have to hash
 * the same bytes. The collector does not canonicalize (it forwards
 * `PDPP_COLLECTOR_CONNECTOR` verbatim), which means the server must not either:
 * rewriting `claude_code` to `claude-code` here yields a digest the collector
 * can never reproduce, and the commit dead-letters on the first attempt with no
 * retry. Canonicalize for storage and identity, never for the hash input.
 */
export function canonicalTerminalRunCommitEnvelope(input: TerminalRunCommitEnvelopeInput): unknown {
  if (input.version !== 1 && input.version !== 2) {
    throw new Error(`unsupported terminal run commit version: ${String(input.version)}`);
  }
  return canonicalValue({
    collection_boundary: input.collection_boundary,
    commit_id: input.commit_id,
    connector_id: input.connector_id,
    connector_instance_id: input.connector_instance_id,
    device_id: input.device_id,
    run_id: input.run_id,
    source_instance_id: input.source_instance_id,
    state_delta: input.state_delta,
    terminal_facts: input.terminal_facts
      .map((fact) => ({
        coverage_statuses: [...new Set(fact.coverage_statuses)].sort(),
        ...(typeof fact.scoped === "boolean" ? { scoped: fact.scoped } : {}),
        stream: fact.stream,
      }))
      .sort((left, right) => {
        if (input.version === 1) {
          return left.stream.localeCompare(right.stream);
        }
        if (left.stream < right.stream) {
          return -1;
        }
        return left.stream > right.stream ? 1 : 0;
      }),
    version: input.version,
  });
}

export function canonicalTerminalRunCommitJson(input: TerminalRunCommitEnvelopeInput): string {
  return JSON.stringify(canonicalTerminalRunCommitEnvelope(input));
}

function canonicalValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  const canonical: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort(compareCodeUnits)) {
    const item = (value as Record<string, unknown>)[key];
    if (item !== undefined) {
      canonical[key] = canonicalValue(item);
    }
  }
  return canonical;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}
