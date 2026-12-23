// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** One observed product revision per exact suite snapshot; a publish or restore supplies a new snapshot identity. */
export const observedDeclarationRevisions = new WeakMap<object, string>();

/**
 * The revision the first passing grant stated for a snapshot when no independent revision was known. It is only a
 * consistency anchor: a later grant from the same snapshot must state the same revision. It never outranks a boot
 * or captured revision, and it never vouches for the revision being the declaration's.
 */
export const grantStatedRevisions = new WeakMap<object, string>();

/** Preserve one snapshot identity when a run wraps an adapter in short-lived guard proxies. */
export const guardedFamilySource = new WeakMap<object, object>();

/**
 * The declaration revision a run knows from outside the grant: the boot revision, or else the one revision
 * every qualified review capture showed. A grant never vouches for its own revision, so with neither this
 * is undefined and nothing may be learned from the grant.
 */
export function independentRevision(boot: string | undefined, captured: ReadonlySet<string>): string | undefined {
  if (boot !== undefined) return boot;
  return captured.size === 1 ? [...captured][0] : undefined;
}
