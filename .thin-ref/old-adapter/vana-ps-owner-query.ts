// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "@pdpp/conformance-suite";

type Json = Record<string, unknown>;
/** The suite's owner-query fixture; the package does not export the name. */
type OwnerQueryFixture = NonNullable<ResourcesFamily["fixture"]["ownerQuery"]>;

/** The one named view the resources source declares, and the primary stream field it names (the key is added by the server). */
export const VANA_OWNER_QUERY_VIEW = "title";
const VIEW_FIELDS: readonly string[] = ["title"];

/** The source-level view list the boot declaration carries. The server applies it to each stream that declares the field. */
export function vanaOwnerQueryViews(): { name: string; fields: string[] }[] {
  return [{ name: VANA_OWNER_QUERY_VIEW, fields: [...VIEW_FIELDS] }];
}

/** The fixture parts the owner-query cases read that come from the cast, not from the server. */
interface OwnerQueryCast {
  readonly records: readonly { stream: string; instance_id: string; id: string; data: Json }[];
  readonly primary: string;
  readonly keyOnly: string;
  readonly cursorField: unknown;
  readonly declaredCursorField: unknown;
}

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

/** Order by Unicode code point (Core "by code point"), not by UTF-16 code unit as string < does. */
function compareCodePoints(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const diff = (left[i]?.codePointAt(0) ?? 0) - (right[i]?.codePointAt(0) ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return left.length === right.length ? 0 : left.length < right.length ? -1 : 1;
}

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?([Zz]|([+-])(\d{2}):(\d{2}))$/u;
type Instant = { readonly second: number; readonly fraction: string };

function instant(value: unknown): Instant | "inexact" | undefined {
  const parts = typeof value === "string" ? RFC3339.exec(value) : null;
  if (!parts || parts[0] !== value) return undefined;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const hour = Number(parts[4]);
  const minute = Number(parts[5]);
  const second = Number(parts[6]);
  const offsetHour = Number(parts[10] ?? "0");
  const offsetMinute = Number(parts[11] ?? "0");
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    day < 1 || day > (days[month - 1] ?? 0) || hour > 23 || minute > 59 ||
    second > 60 || offsetHour > 23 || offsetMinute > 59
  ) return undefined;
  // The synthetic witness does not model the UTC leap-second table. Omit the entire order witness
  // rather than silently rounding or reclassifying a possibly valid leap second as an invalid timestamp.
  if (second === 60) return "inexact";
  // RFC 3339 4.3: -00:00 says the local offset is unknown, so the value names no exact instant the kit can order.
  if (parts[9] === "-" && offsetHour === 0 && offsetMinute === 0) return "inexact";
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(hour, minute, second, 0);
  const offset = (parts[9] === "-" ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  return { second: utc.getTime() / 1000 - offset * 60, fraction: (parts[7] ?? "").replace(/0+$/u, "") };
}

/** Owner list order from the written cast, only when the published cursor can support an exact witness (Core §8). */
export function vanaOwnerOrder(cast: OwnerQueryCast): NonNullable<OwnerQueryFixture["order"]> | undefined {
  const { cursorField } = cast;
  if (typeof cursorField !== "string" || !cursorField || cursorField !== cast.declaredCursorField) return undefined;
  const rows = cast.records
    .filter(({ stream }) => stream === cast.primary)
    .map((row) => ({ key: `${row.instance_id}/${row.id}`, instance: row.instance_id, id: row.id, at: instant(row.data[cursorField]) }));
  if (rows.some(({ at }) => at === "inexact")) return undefined;
  const byTie = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    compareCodePoints(a.instance, b.instance) || compareCodePoints(a.id, b.id);
  const valid = rows.flatMap((row) => row.at && row.at !== "inexact" ? [{ ...row, at: row.at }] : [])
    .sort((a, b) => a.at.second - b.at.second || compareCodePoints(a.at.fraction, b.at.fraction) || byTie(a, b));
  const invalid = rows.filter(({ at }) => at === undefined).sort(byTie);
  const keys = (list: typeof rows) => list.map(({ key }) => key);
  const keyOnly = cast.records
    .filter(({ stream }) => stream === cast.keyOnly)
    .map((row) => ({ instance: row.instance_id, id: row.id }))
    .sort((a, b) => compareCodePoints(b.instance, a.instance) || compareCodePoints(b.id, a.id))
    .map(({ instance, id }) => `${instance}/${id}`);
  return {
    stream: cast.primary,
    field: cursorField,
    ascending: [...keys(valid), ...keys(invalid)],
    descending: [...keys([...valid].reverse()), ...keys([...invalid].reverse())],
    keyOnly: { stream: cast.keyOnly, descending: keyOnly },
  };
}
