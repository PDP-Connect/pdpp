// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's consent page says, read from the page. Pure functions over text the page rendered: no browser,
// no network. src/vana-ps-page.ts drives the browser and hands these functions the page's text.

import type { AuthorizationReviewTerms, DisclosureStatement, SelectionFixture } from "@pdpp/conformance-suite";

type DisclosureTemplate = NonNullable<SelectionFixture["disclosureTemplate"]>;

type DisclosureFacet = NonNullable<DisclosureStatement["facet"]>;

/** The owner's page reads these members of the review the server sent; everything it reads is plain text. */
export interface PageObservation {
  /** The page's own text for the access mode ("Ongoing access ...", "One-time access"), if shown. */
  readonly accessMode: string | null;
  /** The text the page shows for when access ends (an instant), or null when the page shows none. */
  readonly accessEnds: string | null;
  /** The envelope disclosure: the review's general statement and, per stream, the identifiers it lists as always sent. */
  readonly envelope?: { readonly byStream: Readonly<Record<string, string>>; readonly statement: string | null };
  /** The first line under the stream summary, visible before any disclosure is opened. */
  readonly firstViewHeldDataLine: string | null;
  /** Each statement in the "After access ends" list, in page order. */
  readonly heldDataStatements: readonly string[];
  /** The `lang` of the document. */
  readonly language: string | null;
  /** The "Sharing with others" paragraph. */
  readonly onwardDisclosure: string | null;
  /**
   * Whether the "After access ends" section the page rendered carries a link, button or disclosure beyond its text:
   * a control from which the owner could open an explanation. Null when the page rendered no such section.
   */
  readonly heldDataSectionHasControls?: boolean | null;
  /**
   * Sentences elsewhere on the final review that speak of preventing, blocking or enforcing disclosure to others, found
   * by reading every visible text node of the page (see `otherDisclosureWording`). Absent when the page was not read.
   */
  readonly otherDisclosureWording?: readonly string[];
  /** The purpose line, without the purpose code chip, and the chip. */
  readonly purpose: { readonly code: string | null; readonly text: string | null };
  readonly requesterName: string | null;
  /** The letter the page draws for the requester in place of a logo (a decorative element); null when it shows none. */
  readonly requesterMonogram?: string | null;
  /**
   * The source's name as the page shows it: its text, the `lang` the page gives it (the language the server chose for
   * the declaration's name) and whether its direction is isolated (`dir`). Null when the page shows no source name.
   */
  readonly sourceName: {
    readonly direction: string | null;
    readonly language: string | null;
    readonly text: string;
  } | null;
  /** The explanation the page gives for each stream's time bound, by stream. */
  readonly timeExplanations: Readonly<Record<string, string>>;
  /** The label the page shows on each stream row of the choice step ("Optional" or "Required"), by stream. Absent when shown on no row. */
  readonly streamNecessity?: Readonly<Record<string, string>>;
  /** The trust badge: its state and its text. */
  readonly trust: { readonly state: string | null; readonly text: string | null };
}

/**
 * The facet each rendered sentence states, read by what it says. A sentence that matches none has no facet. The
 * patterns are the wording Core's held-data and onward-disclosure duties call for (Core 6.R1286-1 to 6.R1299-1, AS-56),
 * one per facet, so a page that drops or rewords a duty leaves that facet unstated and the case reads it.
 */
const FACET_PATTERNS: readonly (readonly [DisclosureFacet, RegExp])[] = [
  ["keep-use-for-purpose", /\bmay keep using the data it received for the approved purpose, unless you ask for deletion/iu],
  ["retention-limit-bounds", /\bmay keep each record for at most\b.*\bthen must (?:delete|anonymi[sz]e)\b/iu],
  ["no-retention-limit", /\bstates no retention limit\b.*\bmay keep the data until\b/iu],
  ["owner-can-decline-unlimited", /\bcan decline a request that states no retention limit\b/iu],
  ["deletion-any-time", /\bask for deletion at any time\b/iu],
  ["learns-on-answer", /\blearns of a deletion request\b.*\bonly when it next gets an answer\b/iu],
  ["attempt-not-answer", /\b(?:try|attempt) is not an answer\b/iu],
  ["not-running-does-not-check", /\bnot running does not check\b/iu],
  ["outage-keeps-indefinitely", /\bserver stops answering for good\b.*\bmay keep using the data\b/iu],
  ["erasure-scope", /\bA deletion covers all data\b/iu],
  ["offered-deletion-instruction", /\bIf the app offers deletion\b/iu],
  ["independent-recipient-restriction", /\bdoes not let the app give your data to an independent recipient\b/iu],
  ["processor-acting-for-client", /\bonly process the data for the (?:app|client)\b.*\bnot independent recipients\b/iu],
];

/**
 * Whether the envelope statement the page shows says what Core 4.3-5 asks: every record carries its identifiers, and
 * leaving a key field out of what the owner shares does not hide its value (it still arrives in the record key). Both
 * halves must be in the page's words; a statement that says only one, or says the value is hidden, is not read as saying it.
 * The wording is the Personal Server's `ENVELOPE_DISCLOSURE_STATEMENT` (packages/core/src/pdpp/review.ts).
 */
export function envelopeKeyStillArrives(statement: string | null | undefined): boolean {
  const text = (statement ?? "").replace(/\s+/gu, " ");
  return (
    /\bevery record the app receives also carries its identifiers\b/iu.test(text) &&
    /\bleave a key field out of what you share, its value still arrives in the record key\b/iu.test(text)
  );
}

type DeclarationLabel = NonNullable<AuthorizationReviewTerms["declarationLabel"]>;

/**
 * The declaration display values the owner's page showed on the earlier step, before any choice: a stream's label, detail
 * or description counts only when the page's text is the exact string the server's review bound as that display value
 * (a label the page derives from the stream's name is not declaration text). Each is reported with the language the
 * server's review attributed to it, so the page text, not the review, is what makes it observed.
 */
export function earlierDeclarationLabels(
  streams: readonly { readonly stream: string; readonly label: string | null; readonly detail: string | null; readonly description: string | null }[],
  review: Readonly<Record<string, unknown>>
): readonly DeclarationLabel[] {
  const served = Array.isArray(review.display_values) ? review.display_values : [];
  const same = (left: string, right: string) => left.replace(/\s+/gu, " ").trim() === right.replace(/\s+/gu, " ").trim();
  return streams.flatMap(({ stream, label, detail, description }) =>
    (
      [
        [`streams[${stream}].display.label`, label],
        [`streams[${stream}].display.detail`, detail],
        [`streams[${stream}].description`, description],
      ] as const
    ).flatMap(([id, shown]) => {
      const value = shown === null ? undefined : served.find((entry) => entry?.id === id && typeof entry.value === "string" && same(entry.value, shown));
      return value && shown !== null
        ? [{ member: id, language: typeof value.language === "string" ? value.language : null, text: value.value }]
        : [];
    })
  );
}

/** The sentences of a paragraph, each as the page wrote it. */
function sentences(paragraph: string): string[] {
  return paragraph
    .split(/(?<=[.!?])\s+(?=[A-Z])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function facetOf(sentence: string): DisclosureFacet | undefined {
  return FACET_PATTERNS.find(([, pattern]) => pattern.test(sentence))?.[0];
}

/** The statements the page rendered, each with the facet it states and the page's language. */
export function disclosureStatements(observed: PageObservation): DisclosureStatement[] {
  const language = observed.language;
  const rows = [
    ...observed.heldDataStatements,
    ...(observed.onwardDisclosure ? sentences(observed.onwardDisclosure) : []),
    ...(observed.otherDisclosureWording ?? []),
  ];
  return rows.map((text) => {
    const facet = facetOf(text);
    return { ...(facet ? { facet } : {}), language, text };
  });
}

/** "Ongoing access" is a continuous grant and "One-time access" a single-use one; any other text is not read. */
export function accessModeOf(text: string | null): "continuous" | "single_use" | null {
  if (text === null) {
    return null;
  }
  if (/^\s*ongoing access\b/iu.test(text)) {
    return "continuous";
  }
  if (/^\s*one-time access\b/iu.test(text)) {
    return "single_use";
  }
  return null;
}

/** The instant the page shows for the end of access, exactly as the page wrote it; null when it shows none. */
export function accessEndsAt(text: string | null): string | null {
  const match = text === null ? null : /(?<instant>\d{4}-\d{2}-\d{2}T[0-9:.]+Z)/u.exec(text);
  return match?.groups?.instant ?? null;
}

/**
 * The review terms the owner's page shows, laid over the terms the server's review model carries. A member the page
 * shows is read from the page; a member it does not show stays what the model said. Where the two differ, the
 * difference is returned so it is reported, not hidden.
 */
export function termsFromPage(
  model: AuthorizationReviewTerms,
  observed: PageObservation
): { readonly terms: AuthorizationReviewTerms; readonly differences: readonly string[] } {
  const differences: string[] = [];
  // These fields describe what the page rendered, not terms the server
  // returned to the page but the owner could not see.
  const {
    requesterLabel: modelRequester,
    purposeDescription: modelPurpose,
    purposeCode: modelPurposeCode,
    declarationLabel: modelLabel,
    positiveTrustIndicator: modelTrust,
    ...review
  } = model;
  const mode = accessModeOf(observed.accessMode);
  if (mode !== null && mode !== model.accessMode) {
    differences.push(`access mode: page "${mode}", review model "${model.accessMode}"`);
  }
  const requesterLabel = observed.requesterName;
  if (modelRequester !== undefined && requesterLabel !== modelRequester) {
    differences.push(`requester: page "${String(requesterLabel)}", review model "${String(modelRequester)}"`);
  }
  const positiveTrustIndicator =
    observed.trust.state !== null && observed.trust.state !== "unverified" ? observed.trust.text : null;
  if (modelTrust !== undefined && positiveTrustIndicator !== modelTrust) {
    differences.push("trust indicator on the page differs from the review model");
  }
  const accessEnds = accessEndsAt(observed.accessEnds);
  if (accessEnds !== null && model.expiresAt !== undefined && accessEnds !== model.expiresAt) {
    differences.push(`expiry: page "${accessEnds}", review model "${String(model.expiresAt)}"`);
  }
  const purposeText = observed.purpose.text;
  if (modelPurpose !== undefined && purposeText !== modelPurpose) {
    differences.push(`purpose: page "${String(purposeText)}", review model "${modelPurpose}"`);
  }
  if (modelPurposeCode !== undefined && observed.purpose.code !== modelPurposeCode) {
    differences.push("purpose code on the page differs from the review model");
  }
  if (modelLabel !== undefined && observed.sourceName && observed.sourceName.text !== modelLabel.text) {
    differences.push(`declaration name: page "${observed.sourceName.text}", review model "${modelLabel.text}"`);
  }
  const statements = disclosureStatements(observed);
  const timeTexts = Object.values(observed.timeExplanations);
  return {
    differences,
    terms: {
      ...review,
      accessMode: mode ?? review.accessMode,
      requesterLabel,
      ...(observed.requesterMonogram === undefined ? {} : { requesterMonogram: observed.requesterMonogram }),
      positiveTrustIndicator,
      // The declaration's name as the page shows it. The language is the `lang` the page marks it with; a name the page
      // shows without one is reported with language null, never guessed.
      // When the page shows the exact text the server chose from a language map, the language is the one the server chose
      // for it (the page does not mark its own name with a language).
      ...(observed.sourceName
        ? {
            declarationLabel: {
              member: "display.name",
              // Only the page's own `lang` counts: a language the review model attributed to the same text is the model's, not the page's.
              language: observed.sourceName.language || null,
              text: observed.sourceName.text,
            },
          }
        : {}),
      ...(observed.purpose.code === null ? {} : { purposeCode: observed.purpose.code }),
      ...(purposeText === null ? {} : { purposeDescription: purposeText }),
      ...(accessEnds === null ? {} : { expiresAt: accessEnds }),
      // A page that renders no statement shows none: an empty list is an observed absence, not an unread page.
      disclosureStatements: statements,
      // A limit the page states shows the retention terms; no limit statement is a witnessed absence.
      ...(model.retention === undefined && statements.some(({ facet }) => facet === "no-retention-limit")
        ? { retention: null }
        : {}),
      ...(observed.language ? { timeExplanationLanguage: observed.language } : {}),
      // Absent after the disclosure is open is an observed absence.
      timeExplanation: timeTexts.length > 0 ? timeTexts.join(" ") : null,
    },
  };
}

/** The retention sentence the product writes for a limit (`retentionLimit` in the held-data catalog). */
function retentionSentence(days: number, onExpiry: "anonymize" | "delete"): string {
  return `The app may keep each record for at most ${days} days after it first received it, then must ${
    onExpiry === "anonymize" ? "make it non-identifiable or delete it" : "delete it"
  }.`;
}

/**
 * The wording Vana's final review uses, copied from the Personal Server's held-data message catalog
 * (packages/core/src/pdpp/held-data-statements.ts, `finalReviewHeldDataStatements`, English). The sentences are the
 * ones the page renders: the page shows the catalog's text and nothing else on these facets (see `FACET_PATTERNS`).
 * Vana ships one language, so this is the only template. Wording that equates the duty with technical prevention does
 * not exist in the catalog, so `preventionClaims` and `contradicting` are empty; the catalog's own sentences say the
 * restriction is a rule the app must follow and the server cannot stop the app sharing a copy it holds; both are listed as
 * non-prevention claims. The wording of the
 * whole final review, not only of these sections, is read for prevention claims (`otherDisclosureWording`).
 */
export const VANA_DISCLOSURE_TEMPLATE: DisclosureTemplate = {
  language: "en",
  accepted: {
    "keep-use-for-purpose": [
      "After this access ends, the app may keep using the data it received for the approved purpose, unless you ask for deletion.",
    ],
    "no-retention-limit": [
      "The app states no retention limit, so it may keep the data until it receives a deletion request.",
    ],
    "owner-can-decline-unlimited": ["You can decline a request that states no retention limit."],
    "deletion-any-time": ["You can ask for deletion at any time while the app may hold the data."],
    "learns-on-answer": [
      "The app learns of a deletion request you make here only when it next gets an answer from your server. While it runs, it tries at least once a day. After a failed try it retries every hour, and during a long outage it still tries at least daily.",
    ],
    "attempt-not-answer": ["A try is not an answer, and there is no maximum delay."],
    "not-running-does-not-check": [
      "An app that is not running does not check. It learns of a deletion request only when it next runs and checks.",
    ],
    "outage-keeps-indefinitely": [
      "If your server stops answering for good, the app may keep using the data for the approved purpose until its retention limit.",
      "If your server stops answering for good, the app may keep using the data for the approved purpose with no time limit, because it states no retention limit.",
    ],
    "erasure-scope": [
      "A deletion covers all data the app received through this access, its derivatives (everything made from it), and copies held by parties acting for the app and in backups. The exceptions are data made non-identifiable before the request, copies the app got independently through other access, and copies the law requires it to keep.",
    ],
    "offered-deletion-instruction": [
      "If the app offers deletion, deleting inside it binds the app at once. That is an instruction, not instant physical deletion.",
    ],
    "independent-recipient-restriction": [
      "This access does not let the app give your data to an independent recipient, such as a lender, adviser or another company that would use it for itself.",
    ],
    "processor-acting-for-client": [
      "Companies that only process the data for the app, under the same rules, are not independent recipients.",
    ],
  },
  contradicting: {},
  // Phrasings that would equate the client's duty with technical prevention of onward disclosure (Core 1284). Vana's
  // catalog has none, so the list is empty and the prevention case cannot pass; wording of that kind elsewhere on the
  // page is read as a statement (`otherDisclosureWording`) and left to review.
  preventionClaims: [],
  nonPreventionClaims: [
    "This is a rule the app must follow.",
    "Your server cannot stop the app from sharing a copy it already holds.",
    // Under the retention line of the summary: it denies that the server enforces what the app declared.
    "Vana cannot enforce it once the data has been shared.",
  ],
  retention: [7, 30, 90, 365].flatMap((days) =>
    (["delete", "anonymize"] as const).map((onExpiry) => ({
      terms: { max_duration: `P${days}D`, on_expiry: onExpiry },
      wording: [retentionSentence(days, onExpiry)],
    }))
  ),
};

const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const SKIPPED_ELEMENTS = new Set(["script", "style", "noscript", "template", "head", "title"]);
const INLINE_ELEMENTS = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "em", "i", "kbd", "label", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u"]);
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(value: string): string {
  return value.replace(/&(?:#(?<dec>\d+)|#[xX](?<hex>[0-9a-fA-F]+)|(?<name>[a-zA-Z]+));/gu, (whole, _d, _h, _n, _o, _s, groups) => {
    const { dec, hex, name } = groups as { dec?: string; hex?: string; name?: string };
    const code = dec !== undefined ? Number(dec) : hex !== undefined ? Number.parseInt(hex, 16) : null;
    if (code !== null) {
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[(name ?? "").toLowerCase()] ?? whole;
  });
}

/**
 * Every visible text block of an HTML page, in page order. Text inside `<details>` counts, open or closed. Only script,
 * style and the like, and elements the page hides by attribute (`hidden`, `aria-hidden="true"`), are left out. Inline
 * elements (a link, a span with a role) join the text around them; every other element ends a block.
 */
export function visibleTextBlocks(html: string): string[] {
  const blocks: string[] = [];
  let current = "";
  const flush = (): void => {
    const block = decodeEntities(current).replace(/\s+/gu, " ").trim();
    if (block) {
      blocks.push(block);
    }
    current = "";
  };
  // Open elements, each with whether it hides its content; the page is read where no open element hides.
  const open: { readonly name: string; readonly hides: boolean }[] = [];
  const hiding = (): boolean => open.some((element) => element.hides);
  const token = /<!--[\s\S]*?-->|<!(?:[^>"']|"[^"]*"|'[^']*')*>|<(?<close>\/)?(?<name>[a-zA-Z][^\s/>]*)(?<attrs>(?:[^>"']|"[^"]*"|'[^']*')*)>|(?<text>[^<]+|<)/gu;
  let match: RegExpExecArray | null;
  while ((match = token.exec(html)) !== null) {
    const { close, name: rawName, attrs = "", text } = match.groups ?? {};
    if (text !== undefined) {
      if (!hiding()) {
        current += text;
      }
      continue;
    }
    if (rawName === undefined) {
      continue;
    }
    const name = rawName.toLowerCase();
    if (close) {
      const at = open.map((element) => element.name).lastIndexOf(name);
      if (at >= 0) {
        open.length = at;
      }
      if (!INLINE_ELEMENTS.has(name)) {
        flush();
      }
      continue;
    }
    if (!INLINE_ELEMENTS.has(name)) {
      flush();
    }
    if (SKIPPED_ELEMENTS.has(name)) {
      // Raw text up to the closing tag is not page content.
      const end = new RegExp(`</${name}\\s*>`, "iu");
      const rest = html.slice(token.lastIndex);
      const found = end.exec(rest);
      token.lastIndex += found ? found.index + found[0].length : rest.length;
      continue;
    }
    if (VOID_ELEMENTS.has(name) || attrs.endsWith("/")) {
      continue;
    }
    const hides = /(?:^|\s)hidden(?=[\s=]|$)/iu.test(attrs) || /aria-hidden\s*=\s*(?:"true"|'true'|true)/iu.test(attrs);
    open.push({ name, hides });
  }
  flush();
  return blocks;
}

/** Wording that speaks of stopping, blocking or enforcing a disclosure to others: the kind Core 1284 forbids for the client duty. */
const PREVENTION_WORDING = /\b(?:prevent\w*|block\w*|technical(?:ly)?|enforc\w*|forbid\w*|impossible|guarantee\w*|stops?)\b/iu;
const DISCLOSURE_WORDING = /\b(?:disclos\w*|shar\w*|giv\w*|pass\w*|recipient\w*|onward|third[- ]part\w*|send\w*|hand\w*)\b/iu;

/**
 * The sentences anywhere on the final review that speak of preventing disclosure and are not already read as a
 * held-data or onward-disclosure statement. The whole page is read: the sections Vana names are not assumed to be
 * where the wording is, and text in a collapsed `<details>` counts.
 */
export function otherDisclosureWording(html: string, observed: PageObservation): string[] {
  const read = new Set([
    ...observed.heldDataStatements,
    ...(observed.onwardDisclosure ? sentences(observed.onwardDisclosure) : []),
    // Sentences the template lists as not equating the client duty with technical prevention.
    ...(VANA_DISCLOSURE_TEMPLATE.nonPreventionClaims ?? []),
  ]);
  return visibleTextBlocks(html)
    .flatMap(sentences)
    .filter((sentence) => !read.has(sentence) && PREVENTION_WORDING.test(sentence) && DISCLOSURE_WORDING.test(sentence));
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

function pageText(html: string): string {
  return html
    .replace(/<[^>]*>/gu, "")
    .replace(/&(?<name>amp|lt|gt|quot|apos|#39);/gu, (_whole, name: string) => ENTITIES[name] ?? "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * The markup inside the element with this `data-testid`, up to its own closing tag. Nested inline elements (a `<bdi>`
 * or `dir` wrapper the page puts around a value) stay inside, so the text read from it is the element's text content.
 */
function elementInnerHtml(html: string, testid: string): string | undefined {
  const open = new RegExp(`<(?<tag>[a-zA-Z][a-zA-Z0-9]*)\\b[^>]*\\bdata-testid="${testid}"[^>]*>`, "u").exec(html);
  const tag = open?.groups?.tag;
  if (!open || !tag) {
    return undefined;
  }
  const start = open.index + open[0].length;
  const tags = new RegExp(`<(?<close>/)?${tag}\\b[^>]*>`, "giu");
  tags.lastIndex = start;
  let depth = 1;
  for (let next = tags.exec(html); next; next = tags.exec(html)) {
    depth += next.groups?.close ? -1 : 1;
    if (depth === 0) {
      return html.slice(start, next.index);
    }
  }
  return undefined;
}

/** The labelled section (`data-category`) the element with this `data-testid` sits in, as the page marks it. */
function containerOf(html: string, testid: string, exact = true): string | null {
  const at = html.indexOf(`data-testid="${testid}${exact ? '"' : ""}`);
  if (at < 0) {
    return null;
  }
  const sections = [...html.slice(0, at).matchAll(/<section\b[^>]*\bdata-category="(?<category>[^"]+)"[^>]*>/gu)];
  const section = sections.at(-1);
  return section?.groups?.category ? `${section.groups.category}/${testid}` : null;
}

/**
 * The logo image the page shows for the requester, in the tile that carries the requester's mark. A page that shows a
 * monogram there (a letter, no image) presents no logo: the monogram is the page's own, drawn from the name.
 */
function requesterLogo(html: string): string | undefined {
  const tile = html.indexOf('data-slot="request-pairing-tile"');
  if (tile < 0) {
    return undefined;
  }
  const named = html.indexOf('data-testid="pdpp-requester-name"', tile);
  const region = html.slice(tile, named > tile ? named : tile + 1500);
  const src = /<img\b[^>]*\bsrc="(?<src>[^"]*)"/u.exec(region)?.groups?.src;
  return src ? pageText(src) : undefined;
}

/**
 * The policy and terms targets the page offers for the requester: the link's target when the page draws a link, or the
 * value in the inert text the page draws instead when the value is not a web link (Core 1031 obligation 3). A target the
 * page does not draw is absent.
 */
function requesterLegalTargets(html: string): { policy_uri?: string; tos_uri?: string } {
  const target = (testid: string): string | undefined => {
    const href = new RegExp(`<a\\b[^>]*\\bdata-testid="${testid}"[^>]*\\bhref="(?<href>[^"]*)"`, "u").exec(html)?.groups?.href;
    if (href !== undefined) {
      return pageText(href);
    }
    const inert = elementInnerHtml(html, `${testid}-unlinked`);
    const value = inert === undefined ? undefined : /<bdi\b[^>]*>(?<value>[\s\S]*?)<\/bdi>/u.exec(inert)?.groups?.value;
    return value === undefined ? undefined : pageText(value);
  };
  const policy = target("pdpp-client-policy");
  const terms = target("pdpp-client-terms");
  return { ...(policy === undefined ? {} : { policy_uri: policy }), ...(terms === undefined ? {} : { tos_uri: terms }) };
}

/**
 * The client's claims and the requester's metadata as the final review page shows them: the claims and who the page
 * attributes them to, and the four containers the page keeps apart (the claims' own unverified section, the declaration's
 * name, the selected fields, the purpose). A treatment is the page's own labelled container for that content, so two
 * categories the page renders in one container read as one treatment. Members the page does not render are left out.
 */
export function presentationFromPage(html: string): Pick<AuthorizationReviewTerms, "claimPresentation" | "clientClaims" | "clientDisplay"> {
  const section = /<section\b[^>]*\bdata-category="client-claims"[^>]*>(?<body>[\s\S]*?)<\/section>/u.exec(html);
  const name = elementInnerHtml(html, "pdpp-requester-name");
  const logo = requesterLogo(html);
  const clientDisplay = name ? { clientDisplay: { name: pageText(name), ...(logo ? { logo_uri: logo } : {}), ...requesterLegalTargets(html) } } : {};
  if (!section?.groups?.body) {
    // A page that was read and shows no claims section shows no claims.
    return { ...clientDisplay, clientClaims: [] };
  }
  const attribution = elementInnerHtml(section.groups.body, "pdpp-claims-attribution");
  const claims = [...section.groups.body.matchAll(/<li\b[^>]*\bdata-source="client"[^>]*>(?<claim>[\s\S]*?)<\/li>/gu)].map(
    (item) => pageText(item.groups?.claim ?? "")
  );
  const unverified = /data-unverified="true"/u.test(section[0].slice(0, section[0].indexOf(">")));
  const disclaimer = section.groups.body.includes('data-testid="pdpp-claims-disclaimer"');
  return {
    ...clientDisplay,
    clientClaims: claims,
    claimPresentation: {
      claim: claims.join("\n"),
      attributedTo: attribution ? pageText(attribution).replace(/\s*says:?$/u, "") : null,
      claimTreatment: `client-claims section; unverified=${unverified}; attribution heading=${attribution !== undefined}; disclaimer=${disclaimer}`,
      declarationTreatment: containerOf(html, "pdpp-source-name") ?? "not shown",
      fieldTreatment: containerOf(html, "pdpp-fields-", false) ?? "not shown",
      purposeTreatment: containerOf(html, "pdpp-purpose") ?? "not shown",
    },
  };
}
