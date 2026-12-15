// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1806 (AS item 47, 7.22-6): "Before approval it MUST show the client, source, purpose, and issue date of each
// grant."
//
// When the owner reads the review on a page, the case judges that the page shows those four facts for each grant being
// recovered. It does not look for any sentence. The adapter reads three things from marked elements on the page and the
// case compares them with what the protocol already gave it for each grant:
//   - `requester`: the text of the element that names the requesting app. It must show the app's name (the name the
//     server's review gives the client, else its id; an id that is a URL may be shown as its host).
//   - `rows`: one entry per grant the page lists, with the row's visible `text` and the machine-readable `date` of its
//     date element (an RFC 3339 instant or a calendar day, as the element states it).
//   - the server's own record of each source's name (GET /pdpp/v1/owner/sources). No name comes from the page's own
//     catalogue or from this suite.
// For each grant there must be a row whose text contains the source's recorded name and the purpose (the server's
// description, or a purpose code shown as its last path segment in words) and whose date falls on the grant's issue day.
// Zone rule: Core fixes no finer unit than the issue date, so both dates are compared as calendar days in UTC. A row that
// belongs to no grant of the request is a failure: the page must not offer an access the request did not name.

export interface RecoveryPageRow {
  /** The row's machine-readable date, as the page's date element states it. */
  readonly date: string;
  /** The row's visible text. */
  readonly text: string;
}

export interface RecoveryPageReading {
  readonly requester: string;
  readonly rows: readonly RecoveryPageRow[];
}

/** The reading an adapter put in the page capture's body, or undefined when the body is not one. */
export function recoveryPageReadingOf(body: unknown): RecoveryPageReading | undefined {
  const own = body as { requester?: unknown; rows?: unknown } | null | undefined;
  if (typeof own?.requester !== "string" || !Array.isArray(own.rows)) {
    return undefined;
  }
  const rows: RecoveryPageRow[] = [];
  for (const row of own.rows as readonly ({ date?: unknown; text?: unknown } | null)[]) {
    if (typeof row?.text !== "string" || typeof row.date !== "string") {
      return undefined;
    }
    rows.push({ date: row.date, text: row.text });
  }
  return { requester: own.requester, rows };
}

const words = (value: string): string => value.replace(/[_-]+/gu, " ").replace(/\s+/gu, " ").trim().toLowerCase();

/** The calendar day (YYYY-MM-DD, UTC) of an instant or day; undefined when it is neither. */
export function utcDayOf(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  // The element's `datetime` is an ISO 8601 / RFC 3339 day or instant; any other text is not a machine-readable date.
  if (!/^\d{4}-\d{2}-\d{2}(?:[Tt ]|$)/u.test(value.trim())) {
    return undefined;
  }
  const instant = new Date(value.trim());
  return Number.isNaN(instant.getTime()) ? undefined : instant.toISOString().slice(0, 10);
}

/** True when the row's text shows the purpose as the server states it, or a purpose code as its last segment in words. */
export function purposeShown(purpose: unknown, rowText: string): boolean {
  if (typeof purpose !== "string" || purpose === "") {
    return false;
  }
  if (rowText.includes(purpose)) {
    return true;
  }
  const last = purpose.split("/").filter(Boolean).pop();
  return /^[a-z]+:\/\//iu.test(purpose) && last !== undefined && words(rowText).includes(words(last));
}

/** The name the server's own record gives for a source id; undefined when it gives none. */
export function recordedSourceName(sources: unknown, sourceId: unknown): string | undefined {
  const list = (sources as { sources?: unknown } | null | undefined)?.sources;
  if (!Array.isArray(list)) {
    return undefined;
  }
  const entry = list.find((candidate) => (candidate as { source_id?: unknown } | null)?.source_id === sourceId) as
    | { display_name?: unknown }
    | undefined;
  return typeof entry?.display_name === "string" && entry.display_name !== "" ? entry.display_name : undefined;
}

/** True when the requester's text shows the app: by its name, or an id that is a URL by its host. */
function appShown(requester: string, shown: string): boolean {
  if (shown !== "" && requester.includes(shown)) {
    return true;
  }
  try {
    const host = new URL(shown).hostname.replace(/^www\./iu, "");
    return host !== "" && requester.trim() === host;
  } catch {
    return false;
  }
}

export interface ExpectedGrantFacts {
  readonly grantId: string;
  readonly issuedAt: unknown;
  readonly purpose: unknown;
  readonly sourceId: unknown;
}

export interface RecoveryPageJudgement {
  /** Named facts of the page the grant lacks: "source", "purpose", "issue date" or "row" (shown fewer times than asked). */
  readonly missing: readonly string[][];
  /** Rows of the page that no grant of the request accounts for. */
  readonly extra: readonly string[];
  /** True when the server's record gives a requested source no name, so what the page calls it cannot be checked. */
  readonly unrecorded: boolean;
  /** "client" when the page does not show the app's name. */
  readonly client: boolean;
}

/**
 * What the page lacks. `client` is true when the app's name is not on the page. `missing[i]` names the facts of grant i
 * that no row shows together; `extra` lists the text of each row no grant accounts for.
 */
export function judgeRecoveryPage(
  page: RecoveryPageReading,
  sources: unknown,
  clientShown: string,
  grants: readonly ExpectedGrantFacts[]
): RecoveryPageJudgement {
  const names = grants.map((grant) => recordedSourceName(sources, grant.sourceId));
  if (names.some((name) => name === undefined)) {
    return { client: false, extra: [], missing: grants.map(() => []), unrecorded: true };
  }
  const claimed = new Set<number>();
  const missing = grants.map((grant, index) => {
    const name = names[index] ?? "";
    const day = utcDayOf(grant.issuedAt);
    const matches = (row: RecoveryPageRow) =>
      row.text.includes(name) && purposeShown(grant.purpose, row.text) && day !== undefined && utcDayOf(row.date) === day;
    const whole = page.rows.findIndex((row, at) => !claimed.has(at) && matches(row));
    if (whole >= 0) {
      claimed.add(whole);
      return [];
    }
    // What is left of the page, when no row shows this grant whole: the fact its nearest row lacks.
    const left = page.rows.filter((_row, at) => !claimed.has(at));
    const named = left.filter((row) => row.text.includes(name));
    if (named.length === 0) {
      return page.rows.some((row) => row.text.includes(name)) ? ["row"] : ["source"];
    }
    const purposed = named.filter((row) => purposeShown(grant.purpose, row.text));
    if (purposed.length === 0) {
      return ["purpose"];
    }
    return ["issue date"];
  });
  // A row that is the near miss of a grant already reported (it names that grant's source) is not reported twice.
  const explained = (row: RecoveryPageRow) => grants.some((_grant, index) => missing[index]?.length && row.text.includes(names[index] ?? ""));
  return {
    client: !appShown(page.requester, clientShown),
    extra: page.rows.filter((row, at) => !(claimed.has(at) || explained(row))).map((row) => row.text),
    missing,
    unrecorded: false,
  };
}
