// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export type ConsentTimeFormat = "date" | "date-time";

const fullDate = /^\d{4}-\d{2}-\d{2}$/u;
const dateTime =
  /^(?<date>\d{4}-\d{2}-\d{2})[Tt](?<time>(?:[01]\d|2[0-3]):[0-5]\d):(?<second>[0-5]\d|60)(?:\.(?<fraction>\d+))?(?<zone>[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u;

// UTC days with an actual positive leap second. IERS Bulletin C 72 announces none for December 2026.
// https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat
const leapSecondDays = new Set([
  "1972-06-30",
  "1972-12-31",
  "1973-12-31",
  "1974-12-31",
  "1975-12-31",
  "1976-12-31",
  "1977-12-31",
  "1978-12-31",
  "1979-12-31",
  "1981-06-30",
  "1982-06-30",
  "1983-06-30",
  "1985-06-30",
  "1987-12-31",
  "1989-12-31",
  "1990-12-31",
  "1992-06-30",
  "1993-06-30",
  "1994-06-30",
  "1995-12-31",
  "1997-06-30",
  "1998-12-31",
  "2005-12-31",
  "2008-12-31",
  "2012-06-30",
  "2015-06-30",
  "2016-12-31",
]);

function validDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseRfc3339Instant(value: string) {
  const match = dateTime.exec(value);
  if (!match?.groups || match[0] !== value) {
    return;
  }
  const { date, time, second, zone, fraction = "" } = match.groups;
  if (!(date && time && second && zone && validDate(date))) {
    return;
  }
  const leap = second === "60";
  // Date cannot parse :60. Its preceding second supplies the UTC day and order key.
  const utc = new Date(`${date}T${time}:${leap ? "59" : second}${zone.toUpperCase()}`);
  if (leap) {
    const iso = utc.toISOString();
    if (iso.slice(11, 19) !== "23:59:59" || !leapSecondDays.has(iso.slice(0, 10))) {
      return;
    }
  }
  return { unixMillis: utc.getTime(), leap, fraction };
}

export function isConsentTimeValue(value: unknown, format: ConsentTimeFormat): value is string {
  return (
    typeof value === "string" &&
    (format === "date"
      ? value.length === 10 && fullDate.test(value) && validDate(value)
      : parseRfc3339Instant(value) !== undefined)
  );
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

export function compareConsentTimes(left: unknown, right: unknown, format: ConsentTimeFormat): number | undefined {
  if (!(typeof left === "string" && typeof right === "string")) {
    return;
  }
  if (format === "date") {
    if (!(isConsentTimeValue(left, format) && isConsentTimeValue(right, format))) {
      return;
    }
    return compareText(left, right);
  }
  const first = parseRfc3339Instant(left);
  const second = parseRfc3339Instant(right);
  if (!(first && second)) {
    return;
  }
  const order = first.unixMillis - second.unixMillis || Number(first.leap) - Number(second.leap);
  if (order !== 0) {
    return order;
  }
  const width = Math.max(first.fraction.length, second.fraction.length);
  const a = first.fraction.padEnd(width, "0");
  const b = second.fraction.padEnd(width, "0");
  return compareText(a, b);
}
