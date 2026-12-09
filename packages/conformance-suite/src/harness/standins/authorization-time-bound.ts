// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export type FixtureBoundFormat = "iso" | "english";

const written = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Change only the stand-in's written day; never change the request, grant, or bound semantics. */
export function fixtureReviewBound(
  side: "since" | "until",
  value: string,
  format: FixtureBoundFormat,
  fault?: "AS-28a"
): string {
  const wrongDay = fault === "AS-28a";
  let rendered = value;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value) && (wrongDay || format === "english")) {
    const day = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(day.getTime())) {
      if (wrongDay) {
        day.setUTCDate(day.getUTCDate() + 1);
      }
      rendered = format === "english" ? written.format(day) : day.toISOString().slice(0, 10);
    }
  }
  return side === "since" ? `Since ${rendered} (inclusive).` : `Until ${rendered} (exclusive).`;
}
