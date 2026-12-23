// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** The ID for the second-connection witness, only when its exact written row was read back. */
export function confirmedConnectionExpansionId({
  expansion, targetStream, present, multiInstance,
}: {
  readonly expansion: { readonly otherInstance: string };
  readonly targetStream: unknown;
  readonly present: ReadonlySet<string>;
  readonly multiInstance: boolean;
}): string | undefined {
  const { otherInstance } = expansion;
  return multiInstance && typeof targetStream === "string" &&
    present.has(`second/${targetStream}/${otherInstance}`) ? otherInstance : undefined;
}
