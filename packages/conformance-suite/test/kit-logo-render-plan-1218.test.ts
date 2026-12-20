// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-7: a logo treatment no registered client can stand for is not captured, and a snapshot is only assembled
// from what the review showed (name, monogram, the one logo image, the listener record when there is one).

import assert from "node:assert/strict";
import { test } from "node:test";

import { logoClientFor, logoSnapshot, renderedLogoImages } from "../src/harness/seed/logo-render-plan.ts";

const clients = [
  { clientId: "plain", sources: ["registration"] as const, trusted: false },
  { clientId: "proxied", logoUri: "https://logos.example/a.png", proxiedLogoOrigin: "https://product.example", sources: ["registration"] as const, trusted: false },
  { clientId: "trusted", logoUri: "https://logos.example/b.png", sources: ["binding"] as const, trusted: true },
];

test("each treatment picks only a client that can stand for it", () => {
  assert.equal(logoClientFor(clients, "unverified-unapproved"), undefined);
  assert.equal(logoClientFor(clients, "unverified-approved-proxied")?.clientId, "proxied");
  assert.equal(logoClientFor(clients, "verified")?.clientId, "trusted");
  assert.equal(logoClientFor(undefined, "verified"), undefined);
  assert.equal(logoClientFor(clients.slice(0, 1), "unverified-approved-proxied"), undefined);
});

test("rendered images mark the declared and proxied origins as the client's logo", () => {
  assert.deepEqual(renderedLogoImages(undefined, "https://logos.example", undefined), []);
  assert.deepEqual(renderedLogoImages("not a url", "https://logos.example", undefined), []);
  assert.deepEqual(renderedLogoImages("https://logos.example/a.png", "https://logos.example", undefined), [{ fromClientLogo: true, origin: "https://logos.example" }]);
  assert.deepEqual(renderedLogoImages("https://product.example/copy.png", "https://logos.example", "https://product.example"), [{ fromClientLogo: true, origin: "https://product.example" }]);
  assert.deepEqual(renderedLogoImages("https://other.example/x.png", "https://logos.example", undefined), [{ fromClientLogo: false, origin: "https://other.example" }]);
});

test("a snapshot needs a shown name and carries the listener record only whole", () => {
  assert.equal(logoSnapshot({ declaredLogoOrigin: "https://l.example", displayName: undefined, monogram: "S", renderedImages: [] }), null);
  const log = { artifact: "not written (no artifact directory)", controlAt: "2026-01-01T00:00:03Z", controlHits: 1, hitsInWindow: 0, listenerUrl: "https://127.0.0.1:9", logoUri: "https://127.0.0.1:9/client-logo.png", pageStart: "2026-01-01T00:00:01Z", pageStop: "2026-01-01T00:00:02Z", windowStart: "2026-01-01T00:00:00Z", windowStop: "2026-01-01T00:00:02Z" };
  assert.deepEqual(
    logoSnapshot({ declaredLogoOrigin: "https://127.0.0.1:9", displayName: "Synthetic logo client", logoHostLog: log, logoHostRequests: 0, monogram: undefined, renderedImages: [] }),
    { declaredLogoOrigin: "https://127.0.0.1:9", displayName: "Synthetic logo client", logoHostLog: log, logoHostRequests: 0, monogram: null, renderedImages: [] }
  );
  const proxied = logoSnapshot({ declaredLogoOrigin: "https://logos.example", displayName: "Proxied", monogram: null, proxiedOrigin: "https://product.example", renderedImages: [] });
  assert.deepEqual(proxied?.proxiedApproval, { origin: "https://product.example" });
  assert.equal(proxied?.logoHostLog, undefined);
});
