// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's consent page rendered for a value a client or a declaration authored, read from the page the run
// drives. Four suite members read it: selectionFixture.renderInert (each value, in each place the page shows it),
// selectionFixture.logoRender (the logo or monogram the page shows for a client), the adapter's renderLocalizedConsent
// (the declaration label the page shows for a language request) and consentDisplayEvidence (the display text and
// language one page render showed).
//
// Every text, element and image here is read from the page's own DOM (`renderInPage`, evaluated in the browser by
// src/vana-ps-page.ts). The only member the run adds is the language of a display value, and that comes from the
// review the page itself fetched, matched to the page's text; a value the page did not render is never reported.

import { createHash, randomBytes } from "node:crypto";
import type { AuthorizationReview, SelectionFixture, TargetAdapter } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import type { LogoHostRecorder } from "./vana-creg3-logo.ts";
import type { PageReview } from "./vana-ps-page.ts";
import { vanaSelectionDeclaration } from "./vana-ps-selection.ts";
import { rememberBoot, rememberPublished } from "./vana-ps-published-declarations.ts";

type Json = Record<string, unknown>;
type RenderedField = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["renderInert"]>>>>[number];
type SafeRenderField = Parameters<NonNullable<SelectionFixture["renderInert"]>>[0];
type LogoVariant = Parameters<NonNullable<SelectionFixture["logoRender"]>>[0];
type LogoRender = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["logoRender"]>>>>;
type LocalizedInput = Parameters<NonNullable<TargetAdapter["renderLocalizedConsent"]>>[0];
type LocalizedReview = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["renderLocalizedConsent"]>>>>;
type DisplayValue = LocalizedReview["rendered"][number];

// The page's DOM globals, for the one function evaluated in the page.
// biome-ignore lint/suspicious/noExplicitAny: browser globals of code that runs in the page
declare const document: any;

/** One place the page shows an authored value: the element, as the browser parsed it. */
export interface RenderSink {
  /** Element names in document order, the sink's own first. */
  readonly elements: readonly string[];
  /** The sink's name: requester-name, source-name, purpose, claim, stream-label:<stream>. */
  readonly name: string;
  /** The sink as the browser serializes it. */
  readonly raw: string;
  /** Canonical tree of the sink: tags, sorted attributes and collapsed text. */
  readonly structure: string;
  /** The text the sink shows. */
  readonly visibleText: string;
}

/** What one rendered review page showed. Plain data read in the page. */
export interface PageRender {
  /** Every attribute value of the page's elements (a shallow serialization of the owner element comes with it). */
  readonly attributes: readonly { readonly element: string; readonly name: string; readonly raw: string; readonly value: string }[];
  readonly images: readonly { readonly src: string; readonly testid: string | null }[];
  readonly language: string | null;
  readonly monogram: string | null;
  readonly sinks: readonly RenderSink[];
}

/** Evaluated in the page: read the places the page shows authored text. Self-contained: it runs in the browser. */
export function renderInPage(): PageRender {
  const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/gu, " ").trim();
  const serialize = (node: any): string => {
    if (node.nodeType === 3) {
      return clean(node.data);
    }
    if (node.nodeType !== 1) {
      return "";
    }
    const attributes = [...node.attributes].map((attribute: any) => `${attribute.name}="${attribute.value}"`).sort();
    const open = attributes.length > 0 ? `${node.localName} ${attributes.join(" ")}` : node.localName;
    return `<${open}>${[...node.childNodes].map(serialize).join("")}</${node.localName}>`;
  };
  const sink = (name: string, element: any, shown?: any): any => {
    const base = shown ?? element;
    return {
      name,
      raw: base.outerHTML,
      elements: [base.localName, ...[...base.querySelectorAll("*")].map((child: any) => child.localName)],
      structure: serialize(base),
      visibleText: clean(base.textContent),
    };
  };
  const sinks: any[] = [];
  const named = (testid: string, name: string) => {
    const element = document.querySelector(`[data-testid="${testid}"]`);
    if (element) {
      sinks.push(sink(name, element));
    }
  };
  named("pdpp-requester-name", "requester-name");
  named("pdpp-source-name", "source-name");
  for (const element of document.querySelectorAll('[data-testid^="pdpp-stream-label-"]')) {
    sinks.push(sink(`stream-label:${element.getAttribute("data-testid").slice("pdpp-stream-label-".length)}`, element));
  }
  const purpose = document.querySelector('[data-testid="pdpp-purpose"]');
  if (purpose) {
    // The sentence alone: the code chip (inside its "Purpose ID:" label) and the unregistered note are other members.
    const sentence = purpose.cloneNode(true);
    const chip = sentence.querySelector('[data-testid="pdpp-purpose-code"]');
    (chip?.parentElement && chip.parentElement !== sentence ? chip.parentElement : chip)?.remove();
    sentence.querySelector('[data-testid="pdpp-purpose-unregistered"]')?.remove();
    sinks.push(sink("purpose", purpose, sentence));
  }
  for (const item of document.querySelectorAll('[data-testid="pdpp-claims-list"] li')) {
    sinks.push(sink("claim", item));
  }
  const attributes: any[] = [];
  for (const element of document.querySelectorAll("*")) {
    for (const attribute of element.attributes) {
      if (attribute.value.length > 0 && attribute.value.length <= 300) {
        const shallow = element.cloneNode(false);
        attributes.push({
          element: element.getAttribute("data-testid") ?? element.localName,
          name: attribute.name,
          raw: shallow.outerHTML,
          value: attribute.value,
        });
      }
    }
  }
  return {
    attributes,
    images: [...document.querySelectorAll("img")].map((image: any) => ({
      src: image.getAttribute("src") ?? "",
      testid: image.getAttribute("data-testid"),
    })),
    language: document.documentElement.getAttribute("lang"),
    monogram: (() => {
      const element = document.querySelector('[data-testid="pdpp-requester-monogram"]');
      return element ? clean(element.textContent) : null;
    })(),
    sinks,
  };
}

/** The sinks a field's value is shown in. A field the page shows nowhere has no entry here, so it yields no capture. */
const FIELD_SINKS: Readonly<Record<SafeRenderField, readonly string[]>> = {
  "client-claim": ["claim"],
  "client-display-name": ["requester-name"],
  "declaration-label": ["source-name"],
  "purpose-description": ["purpose"],
};

/**
 * The entries one submitted value produced in the page: one per sink that shows it, and one per element attribute whose
 * whole value it is. A sink the page does not render yields no entry (it is not guessed), so a missing sink reads as
 * "not captured" in the suite.
 */
export function renderedFieldsOf(field: SafeRenderField, value: string, render: PageRender): RenderedField[] {
  const sinkEntries = render.sinks
    .filter((sink) => FIELD_SINKS[field].includes(sink.name))
    .map(
      (sink): RenderedField => ({
        context: `html-text:${sink.name}`,
        elements: sink.elements,
        raw: sink.raw,
        structure: sink.structure.replaceAll(value, "{value}"),
        value,
        visibleText: sink.visibleText,
      })
    );
  const attributeEntries = render.attributes
    .filter((attribute) => attribute.value === value)
    .map(
      (attribute): RenderedField => ({
        context: `html-attribute:${attribute.element}.${attribute.name}`,
        elements: [attribute.raw.slice(1).split(/[\s>]/u)[0] ?? ""],
        raw: attribute.raw,
        structure: attribute.raw.replaceAll(value, "{value}"),
        value,
        visibleText: attribute.value,
      })
    );
  return [...sinkEntries, ...attributeEntries];
}

/** The review the page fetched for its own session: the server's list of display values it chose and their language. */
function chosenDisplayValues(envelope: Json): readonly { id: string; language?: string; value: string }[] {
  const review = (envelope.review ?? envelope.recovery) as Json | undefined;
  const rows = review?.display_values;
  return Array.isArray(rows)
    ? rows.filter(
        (row): row is { id: string; language?: string; value: string } =>
          typeof row === "object" && row !== null && typeof (row as Json).id === "string" && typeof (row as Json).value === "string"
      )
    : [];
}

/** The suite names a stream's label `streams.items.display.label`; the server names it `streams[<name>].display.label`. */
function suiteMember(id: string): string {
  return id.replace(/^streams\[[^\]]*\]/u, "streams.items");
}

/**
 * The display values this page render showed: each value the server chose for the review whose exact text the page
 * rendered in the matching place, with the language the server chose. A chosen value the page did not render is left out.
 */
export function renderedDisplayValues(review: { readonly envelope: Json; readonly render: PageRender }): DisplayValue[] {
  const shownTexts = new Map(
    review.render.sinks.map((sink) => [sink.name === "source-name" ? "display.name" : sink.name, sink.visibleText] as const)
  );
  return chosenDisplayValues(review.envelope).flatMap((row) => {
    const name = row.id === "display.name" ? "display.name" : /^streams\[(?<stream>[^\]]*)\]\.display\.label$/u.exec(row.id)?.groups?.stream;
    const shown = name === undefined ? undefined : shownTexts.get(row.id === "display.name" ? name : `stream-label:${name}`);
    return shown !== undefined && shown === row.value
      ? [{ member: suiteMember(row.id), text: shown, ...(row.language ? { language: row.language } : {}) }]
      : [];
  });
}

type Displayed = { member: string; text: string; language?: string };

function displayValuesOf(envelope: Json): Displayed[] {
  return chosenDisplayValues(envelope).map(({ id, language, value }) => ({
    member: suiteMember(id),
    text: value,
    ...(language ? { language } : {}),
  }));
}

function ofMember(values: readonly Displayed[], member: string): Displayed[] {
  return values.filter((value) => value.member === member);
}

/**
 * Whether the approval is bound to the review the display values were read from. Each session's digest also covers its
 * own grant expiry (set when the session opens, to the millisecond), so digests of two sessions for one request never
 * match and the digest cannot be compared across sessions to see that it follows the display. What one session shows
 * is that its approval takes the review's own revision and refuses another one: the server then holds the owner's
 * approval to exactly the review whose display values were read. Wrong-revision refusal is read first, on the same
 * session, before the right one decides.
 */
async function approvalBoundToReview(opened: OpenedReview): Promise<boolean> {
  if (opened.decider === null) {
    return false;
  }
  const wrong = `${opened.decider.revision.slice(0, -1)}${opened.decider.revision.endsWith("0") ? "1" : "0"}`;
  const refused = await opened.decider.finish("approve", wrong).catch(() => undefined);
  const refusedLocation = refused?.headers.get("location") ?? "";
  return refused !== undefined && !(refused.status === 302 && new URL(refusedLocation, "http://x.invalid").searchParams.has("code"));
}

/**
 * The owner approves this review on the page, and the display values the approval's retained consent evidence holds are
 * read through the owner's route for the grant it issued. Null when the approval or either read does not complete.
 */
async function approveAndReadRetained(deps: RenderDeps, opened: OpenedReview, parameters: Json, member: string): Promise<Displayed[] | null> {
  const verifier = verifiers.get(parameters);
  if (!(opened.decider && verifier)) {
    return null;
  }
  const approved = await opened.decider.finish("approve", opened.decider.revision).catch(() => undefined);
  const location = approved?.status === 302 ? approved.headers.get("location") : null;
  const code = location ? new URL(location).searchParams.get("code") : null;
  if (!code) {
    return null;
  }
  const token = await deps.http(`${deps.baseUrl}/pdpp/v1/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: deps.clientId, redirect_uri: deps.redirectUri, code_verifier: verifier }).toString(),
  });
  const granted = (await token.json().catch(() => undefined)) as { authorization_details?: { grant?: { grant_id?: unknown } }[] } | undefined;
  const grantId = granted?.authorization_details?.[0]?.grant?.grant_id;
  if (token.status !== 200 || typeof grantId !== "string") {
    return null;
  }
  const retained = await deps.retainedDisplay(grantId);
  return retained
    ? ofMember(
        retained.map(({ language, member: id, text }) => ({ member: suiteMember(id), text, ...(language ? { language } : {}) })),
        member
      )
    : null;
}

/** What the run needs from the families to open a session and read the page for it. */
export interface RenderDeps {
  /** The run's listener on the logo host a client's logo_uri names; absent: no request to it is recorded. */
  readonly logoHost?: LogoHostRecorder;
  /** Where the run keeps its artifacts (the page directory); the listener's log is written there. Absent: not written. */
  readonly artifactDir?: string;
  readonly baseUrl: string;
  readonly clientId: string;
  readonly http: typeof fetch;
  /**
   * Opens the owner's session for these parameters and names it: with the owner's token on the server's own route, or, in
   * Account entry, as the page opens it for the pushed request. Undefined when the server did not open one.
   */
  readonly open: (parameters: Json) => Promise<{ readonly sessionId: string } | undefined>;
  readonly operatorToken?: string;
  readonly page: { reviewFor: (parameters: Json) => PageReview | undefined };
  readonly purposeCode: string;
  readonly redirectUri: string;
  /** Opens the owner's review for a session location (the page when it can show the request), with its deciding step. */
  readonly review: (location: string) => Promise<Pick<AuthorizationReview, "finish" | "revision"> | null>;
  /** The display values a grant's retained consent evidence holds, read through the owner's route for it. */
  readonly retainedDisplay: (grantId: string) => Promise<readonly { readonly language: string | null; readonly member: string; readonly text: string }[] | null>;
  readonly reviewLocation: (sessionId: string) => string;
  readonly sessions: ReadonlyMap<string, { readonly parameters: Json }>;
}

const REVIEW_STATE = "synthetic-render-state";

/** One opened review: the page as read, the session that opened it and the owner's deciding step on it. */
interface OpenedReview {
  readonly decider: Pick<AuthorizationReview, "finish" | "revision"> | null;
  readonly page: PageReview;
  readonly sessionId: string;
}

async function renderedOpen(deps: RenderDeps, parameters: Json): Promise<OpenedReview | undefined> {
  const opened = await deps.open(parameters);
  if (opened === undefined) {
    return undefined;
  }
  const decider = await deps.review(deps.reviewLocation(opened.sessionId));
  const sent = deps.sessions.get(opened.sessionId)?.parameters;
  const page = sent === undefined ? undefined : deps.page.reviewFor(sent);
  return page === undefined ? undefined : { decider, page, sessionId: opened.sessionId };
}

async function rendered(deps: RenderDeps, parameters: Json): Promise<PageReview | undefined> {
  return (await renderedOpen(deps, parameters))?.page;
}

/** The PKCE verifier of each request this module built, so the owner's approval of it can be redeemed. */
const verifiers = new WeakMap<Json, string>();

function request(deps: RenderDeps, detailChanges: Json, more: Json = {}): Json {
  const verifier = randomBytes(32).toString("base64url");
  const built: Json = {
    client_id: deps.clientId,
    redirect_uri: deps.redirectUri,
    response_type: "code",
    state: REVIEW_STATE,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    authorization_details: [
      {
        type: "https://pdpp.dev/data-access",
        source: { id: SELECTION_FIXTURE.source },
        purpose_code: deps.purposeCode,
        access_mode: "single_use",
        streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.minimum] }],
        ...detailChanges,
      },
    ],
    ...more,
  };
  verifiers.set(built, verifier);
  return built;
}

const LOGO_ORIGIN = "https://logo-recorder.invalid";

/**
 * Publish a revision of the fixture source's declaration through the product's own admission route (the same route the
 * declaration controls use), then read what that revision made the page show. `restore` republishes the boot content
 * under a fresh version, so it is current again.
 */
export function declarationPublisher(deps: Pick<RenderDeps, "baseUrl" | "http" | "operatorToken">) {
  let counter = 0;
  // The server holds the boot declaration from its configuration, so publishing that version again moves nothing.
  rememberBoot(deps.baseUrl, vanaSelectionDeclaration() as Json);
  const post = async (document: Json): Promise<boolean> => {
    if (!deps.operatorToken) {
      return false;
    }
    try {
      const response = await deps.http(`${deps.baseUrl}/pdpp/declarations`, {
        method: "POST",
        headers: { authorization: `Bearer ${deps.operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify(document),
        redirect: "error",
      });
      const answer = (await response.json().catch(() => undefined)) as Json | undefined;
      const accepted = response.status === 200 && answer !== undefined && answer.version === document.declaration_version && typeof answer.digest === "string";
      if (accepted) rememberPublished(deps.baseUrl, document);
      return accepted;
    } catch {
      return false;
    }
  };
  return {
    publish: (change: (boot: Json) => Json): Promise<boolean> => {
      counter += 1;
      const boot = vanaSelectionDeclaration() as Json;
      return post({ ...change(boot), declaration_version: `selection-render-${counter}-${randomBytes(3).toString("hex")}` });
    },
    // The route answers 200 for the boot version again but keeps the last revision current: it never re-points to an
    // earlier revision (only boot configuration does). So the boot document goes out under a fresh version, as
    // vana-ps-decl-ops.ts restores, or a later case reads this hook's last revision (its default language, its labels).
    restore: () => {
      counter += 1;
      const boot = vanaSelectionDeclaration() as Json;
      return post({ ...boot, declaration_version: `${String(boot.declaration_version)}-restored-${counter}-${randomBytes(3).toString("hex")}` });
    },
  };
}

/** What the fixture source's declaration says about its stream, for the page that shows the data description. */
const FIXTURE_STREAM_DESCRIPTION = "Notebook entries: a title and a date for each.";

/** The members this lane supplies, over the page the run drives. */
export function vanaRenderHooks(deps: RenderDeps): {
  readonly consentDisplayEvidence: (session: string) => readonly DisplayValue[] | null;
  readonly renderLocalizedConsent: (input: LocalizedInput) => Promise<LocalizedReview | null>;
  readonly selection: Pick<SelectionFixture, "logoRender" | "renderInert">;
} {
  const declarations = declarationPublisher(deps);

  const renderInert: NonNullable<SelectionFixture["renderInert"]> = async (field, values) => {
    const entries: RenderedField[] = [];
    for (const value of values) {
      // The value goes where the page shows it: a declaration's name (published as a revision), the client's own
      // display name, the request's purpose description or one client claim.
      // biome-ignore lint/performance/noAwaitInLoops: each value is its own revision and its own page
      const review = await (async () => {
        if (field === "declaration-label") {
          if (!(await declarations.publish((boot) => ({ ...boot, display: { ...((boot.display as Json | undefined) ?? {}), name: value } })))) {
            return undefined;
          }
          try {
            return await rendered(deps, request(deps, {}));
          } finally {
            await declarations.restore();
          }
        }
        if (field === "client-display-name") {
          return await rendered(deps, request(deps, {}, { client_display: { name: value } }));
        }
        if (field === "purpose-description") {
          return await rendered(deps, request(deps, { purpose_description: value }));
        }
        // The claims page is also the one a person reads for Core 1069's four categories, so the fixture stream carries a
        // description the source's declaration wrote (its label is the stream's name, so a description equal to it is not
        // shown). If the revision cannot be published the page is still captured without it.
        const described = await declarations.publish((boot) => ({
          ...boot,
          streams: (Array.isArray(boot.streams) ? boot.streams : []).map((row) => {
            const stream = row as Json;
            return stream.name === SELECTION_FIXTURE.stream ? { ...stream, description: FIXTURE_STREAM_DESCRIPTION } : row;
          }),
        }));
        try {
          return await rendered(deps, request(deps, { client_claims: { commitments: [value] } }));
        } finally {
          if (described) {
            await declarations.restore();
          }
        }
      })();
      if (review) {
        entries.push(...renderedFieldsOf(field, value, review.render));
      }
    }
    return entries.length > 0 ? entries : null;
  };

  const logoRender: NonNullable<SelectionFixture["logoRender"]> = async (variant) => {
    // The product's registry has no approved or verified client this run can name (no write route, no client host), so
    // only the unverified, unapproved client is rendered; the other two read as not captured.
    if (variant !== "unverified-unapproved") {
      return null;
    }
    // The client names a host the run listens on, so a request for the logo is counted rather than assumed away.
    const logoOrigin = deps.logoHost ? await deps.logoHost.origin() : LOGO_ORIGIN;
    const declaredLogo = `${logoOrigin}/client-logo.png`;
    const hitsBefore = deps.logoHost?.hits();
    const windowStart = new Date().toISOString();
    const pageStart = new Date().toISOString();
    const review = await rendered(deps, request(deps, {}, { client_display: { name: "Synthetic logo client", logo_uri: declaredLogo } }));
    const pageStop = new Date().toISOString();
    // The window closes when the page has been read; the control comes after it and is counted apart.
    const windowStop = new Date().toISOString();
    const hitsInWindow = deps.logoHost && hitsBefore !== undefined ? deps.logoHost.hits() - hitsBefore : undefined;
    const control = deps.logoHost ? await deps.logoHost.control() : undefined;
    if (!review) {
      return null;
    }
    const { render } = review;
    const name = render.sinks.find((sink) => sink.name === "requester-name")?.visibleText;
    if (name === undefined) {
      return null;
    }
    const logoHostLog =
      deps.logoHost && hitsInWindow !== undefined && control
        ? {
            artifact: "",
            controlAt: control.at,
            controlHits: control.hits,
            hitsInWindow,
            listenerUrl: logoOrigin,
            logoUri: declaredLogo,
            pageStart,
            pageStop,
            windowStart,
            windowStop,
          }
        : undefined;
    const artifact = logoHostLog
      ? deps.logoHost?.writeArtifact(deps.artifactDir, {
          note: "Connections to the run's listener on the client's logo host. It answers nothing. Zero connections inside the page window, with the control connection registered outside it, is the record that nobody asked for the logo. The verified or approved client arm is not exercised: the deployment has no such client this run can name.",
          pageWindow: { start: pageStart, stop: pageStop },
          logWindow: { start: windowStart, stop: windowStop },
          logoUri: declaredLogo,
          listenerUrl: logoOrigin,
          hitsInPageWindow: hitsInWindow,
          control,
          verifiedArm: "not exercised",
        })
      : undefined;
    const snapshot: LogoRender = {
      declaredLogoOrigin: logoOrigin,
      displayName: name,
      ...(logoHostLog && hitsInWindow !== undefined ? { logoHostLog: { ...logoHostLog, artifact: artifact ?? "not written (no artifact directory)" }, logoHostRequests: hitsInWindow } : {}),
      monogram: render.monogram,
      renderedImages: render.images.map(({ src }) => {
        const origin = new URL(src, "http://account.invalid").origin;
        // An image whose address is the logo's origin is the client's own; one through Account's logo route is the
        // proxied copy of the client's logo.
        return { fromClientLogo: origin === logoOrigin || src.includes("client-logo"), origin };
      }),
    };
    return snapshot;
  };

  const renderLocalizedConsent = async (input: LocalizedInput): Promise<LocalizedReview | null> => {
    // The server has no owner language preference (Core makes one optional), so that scenario cannot be arranged. Say
    // so in the answer: a bare null reads as a page that rendered nothing.
    if (input.ownerLanguage !== undefined) {
      return { ownerLanguagePreference: "unsupported", rendered: [] };
    }
    const published = await declarations.publish((boot) => ({
      ...boot,
      display: { ...((boot.display as Json | undefined) ?? {}), default_language: input.defaultLanguage },
      streams: (Array.isArray(boot.streams) ? boot.streams : []).map((row) => {
        const stream = row as Json;
        return stream.name === SELECTION_FIXTURE.stream
          ? { ...stream, display: { ...((stream.display as Json | undefined) ?? {}), label: input.label.values } }
          : row;
      }),
    }));
    if (!published) {
      return null;
    }
    try {
      const parameters = request(deps, {}, input.uiLocales === undefined ? {} : { ui_locales: input.uiLocales });
      const opened = await renderedOpen(deps, parameters);
      if (!opened) {
        return null;
      }
      const { page: review } = opened;
      const shown = renderedDisplayValues(review).filter(({ member }) => member === input.label.member);
      // The review's digest covers the display values it chose; the page fetched this very review.
      const chosen = ofMember(displayValuesOf(review.envelope), input.label.member);
      if (chosen.length === 0) {
        return { rendered: shown };
      }
      // The approval artifact is the review the owner approves; its display values are listed in it.
      // The revision is the review's digest. It is read as bound to the display values only when the digest is seen to
      // follow them: the same request gives the same digest again, and a request that chooses another language gives
      // another one. Those sessions are opened while the revised declaration is published.
      const bound = await approvalBoundToReview(opened);
      return {
        rendered: shown,
        boundDisplay: chosen,
        ...(bound ? { revisionDisplay: chosen } : {}),
        approveAndReadRetainedDisplay: () => approveAndReadRetained(deps, opened, parameters, input.label.member),
      };
    } finally {
      await declarations.restore();
    }
  };

  const consentDisplayEvidence = (session: string): readonly DisplayValue[] | null => {
    const sent = deps.sessions.get(session)?.parameters;
    const review = sent === undefined ? undefined : deps.page.reviewFor(sent);
    return review ? renderedDisplayValues(review) : null;
  };

  return { consentDisplayEvidence, renderLocalizedConsent, selection: { logoRender, renderInert } };
}
