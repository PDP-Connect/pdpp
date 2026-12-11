// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { reason } from "../report/verdict.ts";
import { dataOf, decodedListReply, defineCase, grantOf, object, Observation } from "./resource-family-kit.ts";

export function judgeClampedList(
  normal: { readonly status: number; readonly json: unknown } | undefined,
  clamped: { readonly status: number; readonly json: unknown } | undefined
): "pass" | "fail" | "not-run" {
  if (!normal || !decodedListReply(normal) || !clamped) {
    return "not-run";
  }
  const page = object(clamped.json);
  const { data, has_more: more, next_cursor: cursor } = page;
  const warnings = object(page.meta).warnings;
  if (
    clamped.status !== normal.status ||
    !decodedListReply(clamped) ||
    !Array.isArray(data) ||
    data.length > 100 ||
    (more === true && (typeof cursor !== "string" || cursor.trim() === "")) ||
    !Array.isArray(warnings)
  ) {
    return "fail";
  }
  const entries = warnings.map(object);
  return entries.some(({ code }) => code === "limit_clamped") &&
    entries.every(({ code, message }) =>
      typeof code === "string" && !!code.trim() && typeof message === "string" && !!message.trim()
    )
    ? "pass"
    : "fail";
}

export const NOTEST_N2_05_CASES = [
  defineCase("clamp-warning-keeps-the-list-successful", ["8.L2232a"], async (family) => {
    const { first } = family.fixture.cast.instances;
    const { primary } = family.fixture.cast.streams;
    const { token } = await grantOf(family, [{ name: primary, fields: ["id", "title"], instanceIds: [first] }]);
    const path = `/streams/${encodeURIComponent(primary)}/records`;
    const seen = new Observation("Ordinary list and non-fatal page warning", true);
    const normal = await seen.get(family, path, { token, query: { limit: "100" } });
    if (!decodedListReply(normal) || dataOf(normal).length === 0) {
      return seen.unobservable(reason.fixture("working-granted-list-control", "A successful nonempty granted list."));
    }
    const clamped = await seen.get(family, path, { token, query: { limit: "101" } });
    seen.expect(decodedListReply(normal), "The ordinary list succeeded.", "The ordinary list did not succeed.", [normal]);
    seen.expectResponse(
      clamped,
      judgeClampedList(normal, clamped) === "pass",
      "The oversized list stayed successful and returned a bounded page with a typed warning.",
      "The oversized list failed, exceeded its bound, or lacked a complete warning or continuation.",
      "A decisive list response to its ordinary oversized limit"
    );
    return seen.outcome();
  }),
] as const;
