// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The second eligible expansion parent a page-cursor case arranges. Its record must carry only members the
// expansion stream declares: a stream whose schema closes additional properties drops a record naming a
// field it lacks, and the owner read-back then answers 404 (fixture:write-not-applied). The signed adapter's
// parent stream declares `label`; the suite's own cast expands from its primary stream, which declares
// `title` instead. Pick the descriptive member the stream actually declares, never both.

export function expansionParentData(
  fields: readonly string[] | undefined,
  id = "cursor-parent-control"
): Record<string, unknown> {
  const declared = new Set(fields ?? []);
  const data: Record<string, unknown> = { id };
  // Prefer the cast primary's title; fall back to a label-only parent stream. With no field list known,
  // send the id alone rather than guessing a member the schema may refuse.
  if (declared.has("title")) data.title = "Second expansion parent";
  else if (declared.has("label")) data.label = "Second expansion parent";
  return data;
}
