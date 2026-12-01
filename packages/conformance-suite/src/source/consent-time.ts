// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export type ConsentTimeFormat = "date" | "date-time";

const fullDate = /^\d{4}-\d{2}-\d{2}$/u;
const dateTime =
  /^(?<date>\d{4}-\d{2}-\d{2})[Tt](?<time>(?:[01]\d|2[0-3]):[0-5]\d):(?<second>[0-5]\d|60)(?:\.\d+)?(?<zone>[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u;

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

export function isConsentTimeValue(value: unknown, format: ConsentTimeFormat): boolean {
  if (typeof value !== "string") {
    return false;
  }
  if (format === "date") {
    return value.length === 10 && fullDate.test(value) && validDate(value);
  }
  const match = dateTime.exec(value);
  if (!match?.groups || match[0] !== value) {
    return false;
  }
  const { date, time, second, zone } = match.groups;
  if (!(date && time && second && zone && validDate(date))) {
    return false;
  }
  if (second !== "60") {
    return true;
  }
  // Date cannot parse :60. Convert the preceding second to UTC to locate the leap day.
  const utc = new Date(`${date}T${time}:59${zone.toUpperCase()}`).toISOString();
  return utc.slice(11, 19) === "23:59:59" && leapSecondDays.has(utc.slice(0, 10));
}
