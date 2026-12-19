// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's consent page rendered for a value a client or a declaration authored. The kit says where the page
// shows each kind of value (a selector per place); the suite reads those places from the page's own DOM, finds every
// attribute that holds a value whole, and turns the read into the entries the display cases judge. The kit's word
// decides nothing: a place the page lacks yields no entry, and a display value the page did not show is left out.

import type { ConsentDisplayValue } from "./adapter.ts";
import type { RenderedField, SafeRenderField } from "./selection-fixture.ts";

/** One place the page shows authored text, as the kit names it. */
export interface RenderSinkConfig {
  /** Name of the sink in the read (the display cases' `html-text:<name>` context). */
  readonly name: string;
  /** Every match is a sink when true; only the first otherwise. */
  readonly each?: boolean;
  /** The sink's name is `<name>:<suffix>`, the suffix being this attribute's value without the prefix. */
  readonly suffixFrom?: { readonly attribute: string; readonly dropPrefix?: string };
  readonly selector: string;
  /** Members of the match that are other values: removed from a copy before the text is read. `wrapper` removes the member's parent too, unless that is the match itself. */
  readonly without?: readonly { readonly selector: string; readonly wrapper?: boolean }[];
}

export interface RenderReadConfig {
  readonly images: string;
  readonly monogram: string;
  readonly sinks: readonly RenderSinkConfig[];
}

/** One place the page shows an authored value: the element, as the browser parsed it. */
export interface RenderSink {
  readonly elements: readonly string[];
  readonly name: string;
  readonly raw: string;
  readonly structure: string;
  readonly visibleText: string;
}

/** What one rendered review page showed. Plain data read in the page. */
export interface PageRender {
  readonly attributes: readonly { readonly element: string; readonly name: string; readonly raw: string; readonly value: string }[];
  readonly images: readonly { readonly src: string; readonly testid: string | null }[];
  readonly language: string | null;
  readonly monogram: string | null;
  readonly sinks: readonly RenderSink[];
}

/** A self-contained expression that reads the page as configured; evaluate it in the page and take its value. */
export function renderReaderScript(config: RenderReadConfig): string {
  return `((config) => {
  const clean = (value) => (value ?? "").replace(/\\s+/gu, " ").trim();
  const serialize = (node) => {
    if (node.nodeType === 3) return clean(node.data);
    if (node.nodeType !== 1) return "";
    const attributes = [...node.attributes].map((a) => a.name + '="' + a.value + '"').sort();
    const open = attributes.length > 0 ? node.localName + " " + attributes.join(" ") : node.localName;
    return "<" + open + ">" + [...node.childNodes].map(serialize).join("") + "</" + node.localName + ">";
  };
  const sinks = [];
  for (const sink of config.sinks) {
    const matches = sink.each ? [...document.querySelectorAll(sink.selector)] : [document.querySelector(sink.selector)].filter(Boolean);
    for (const element of matches) {
      let shown = element;
      if (sink.without && sink.without.length > 0) {
        shown = element.cloneNode(true);
        for (const member of sink.without) {
          const found = shown.querySelector(member.selector);
          if (!found) continue;
          (member.wrapper && found.parentElement && found.parentElement !== shown ? found.parentElement : found).remove();
        }
      }
      let name = sink.name;
      if (sink.suffixFrom) {
        const value = element.getAttribute(sink.suffixFrom.attribute) ?? "";
        const drop = sink.suffixFrom.dropPrefix ?? "";
        name = sink.name + ":" + (value.startsWith(drop) ? value.slice(drop.length) : value);
      }
      sinks.push({
        name,
        raw: shown.outerHTML,
        elements: [shown.localName, ...[...shown.querySelectorAll("*")].map((c) => c.localName)],
        structure: serialize(shown),
        visibleText: clean(shown.textContent),
      });
    }
  }
  const attributes = [];
  for (const element of document.querySelectorAll("*")) {
    for (const attribute of element.attributes) {
      if (attribute.value.length > 0 && attribute.value.length <= 300) {
        attributes.push({
          element: element.getAttribute("data-testid") ?? element.localName,
          name: attribute.name,
          raw: element.cloneNode(false).outerHTML,
          value: attribute.value,
        });
      }
    }
  }
  const monogram = document.querySelector(config.monogram);
  return {
    attributes,
    images: [...document.querySelectorAll(config.images)].map((i) => ({ src: i.getAttribute("src") ?? "", testid: i.getAttribute("data-testid") })),
    language: document.documentElement.getAttribute("lang"),
    monogram: monogram ? clean(monogram.textContent) : null,
    sinks,
  };
})(${JSON.stringify(config)})`;
}

/** The sinks a field's value is shown in. A field the page shows nowhere yields no entry. */
const FIELD_SINKS: Readonly<Record<SafeRenderField, readonly string[]>> = {
  "client-claim": ["claim"],
  "client-display-name": ["requester-name"],
  "declaration-label": ["source-name"],
  "purpose-description": ["purpose"],
};

/** The markup with the submitted value replaced where the page wrote it, as it was typed or HTML-escaped. */
const withoutValue = (markup: string, value: string): string => {
  const escaped = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  return markup.replaceAll(value, "{value}").replaceAll(escaped, "{value}");
};

/** The entries one submitted value produced: one per sink that shows it, one per attribute whose whole value it is. */
export function renderedFieldsOf(field: SafeRenderField, value: string, render: PageRender): RenderedField[] {
  const sinkEntries = render.sinks
    .filter((sink) => FIELD_SINKS[field].includes(sink.name))
    .map(
      (sink): RenderedField => ({
        context: `html-text:${sink.name}`,
        elements: sink.elements,
        raw: sink.raw,
        structure: withoutValue(sink.structure, value),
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
        structure: withoutValue(attribute.raw, value),
        value,
        visibleText: attribute.value,
      })
    );
  return [...sinkEntries, ...attributeEntries];
}

type Json = Record<string, unknown>;

/** The display values the server chose for a review, from the review the page fetched for its own session. */
export function chosenDisplayValues(envelope: Json): readonly { id: string; language?: string; value: string }[] {
  const review = (envelope.review ?? envelope.recovery) as Json | undefined;
  const rows = review?.display_values;
  return Array.isArray(rows)
    ? rows.filter(
        (row): row is { id: string; language?: string; value: string } =>
          typeof row === "object" && row !== null && typeof (row as Json).id === "string" && typeof (row as Json).value === "string"
      )
    : [];
}

/** The suite names a stream's label `streams.items.display.label`; a server may name it `streams[<name>].display.label`. */
export function suiteDisplayMember(id: string): string {
  return id.replace(/^streams\[[^\]]*\]/u, "streams.items");
}

/** The chosen values whose exact text the page showed in the matching place, with the language the server chose. */
export function renderedDisplayValues(review: { readonly envelope: Json; readonly render: PageRender }): ConsentDisplayValue[] {
  const shownTexts = new Map(review.render.sinks.map((sink) => [sink.name === "source-name" ? "display.name" : sink.name, sink.visibleText] as const));
  return chosenDisplayValues(review.envelope).flatMap((row) => {
    const name = row.id === "display.name" ? "display.name" : /^streams\[(?<stream>[^\]]*)\]\.display\.label$/u.exec(row.id)?.groups?.stream;
    const shown = name === undefined ? undefined : shownTexts.get(row.id === "display.name" ? name : `stream-label:${name}`);
    return shown !== undefined && shown === row.value
      ? [{ member: suiteDisplayMember(row.id), text: shown, ...(row.language ? { language: row.language } : {}) }]
      : [];
  });
}
