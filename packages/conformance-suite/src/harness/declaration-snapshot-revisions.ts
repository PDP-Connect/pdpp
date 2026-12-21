// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** One observed product revision per exact suite snapshot; a publish or restore supplies a new snapshot identity. */
export const observedDeclarationRevisions = new WeakMap<object, string>();

/** Preserve one snapshot identity when a run wraps an adapter in short-lived guard proxies. */
export const guardedFamilySource = new WeakMap<object, object>();
