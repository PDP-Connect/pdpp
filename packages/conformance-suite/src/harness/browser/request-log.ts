// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The addresses a page requested, taken from the browser's own network events. The browser's resource timing keeps only its
// first 250 entries, and a development page loads hundreds of script chunks before it reads its review; the events are not
// bounded that way. The record starts again at each main-frame navigation, as the resource timing does. Static assets of the
// page's framework are left out: no kit route names one.

const STATIC = /^\/(?:_next|__nextjs)\//u;
const LIMIT = 2000;

export class RequestLog {
  #addresses: string[] = [];

  /** Feed one protocol event; events other than `Network.requestWillBeSent` and a main-frame `Page.frameNavigated` are ignored. */
  handle(method: string, params: Record<string, unknown>): void {
    if (method === "Page.frameNavigated") {
      const frame = params.frame as { parentId?: string } | undefined;
      if (frame && frame.parentId === undefined) this.#addresses = [];
      return;
    }
    if (method !== "Network.requestWillBeSent") return;
    const url = (params.request as { url?: unknown } | undefined)?.url;
    if (typeof url !== "string" || !URL.canParse(url)) return;
    const { pathname } = new URL(url);
    if (STATIC.test(pathname)) return;
    this.#addresses.push(url);
    if (this.#addresses.length > LIMIT) this.#addresses.shift();
  }

  /** The addresses requested since the page last loaded, oldest first. */
  addresses(): readonly string[] {
    return [...this.#addresses];
  }
}
