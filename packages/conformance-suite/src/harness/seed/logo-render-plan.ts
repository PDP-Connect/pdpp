// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-7 planning, kept apart from the pushed-selection wiring so it can be unit tested: which registered client (if
// any) stands for each logo treatment, and how the terms read off the owner's review become the render snapshot the
// case judges. A treatment no client can stand for is null (not captured), never a fabricated snapshot.

import type { KitIdentityClient } from "../kit/kit-config.ts";
import type { ConsentLogoRender, ConsentLogoVariant, ConsentRenderedImage, LogoHostLog } from "../selection-fixture.ts";

/** The registered client for a treatment that needs one the product already holds; the unapproved arm submits its own. */
export function logoClientFor(clients: readonly KitIdentityClient[] | undefined, variant: ConsentLogoVariant): KitIdentityClient | undefined {
  if (variant === "unverified-approved-proxied") return clients?.find((c) => c.proxiedLogoOrigin !== undefined && c.logoUri !== undefined);
  if (variant === "verified") return clients?.find((c) => c.trusted && c.logoUri !== undefined);
  return undefined;
}

/** The one image the review terms name for the requester, if any: from the client's logo when its origin is the
 * declared logo origin or the approved local copy's origin. */
export function renderedLogoImages(src: string | undefined, declaredLogoOrigin: string, proxiedOrigin: string | undefined): readonly ConsentRenderedImage[] {
  if (!src) return [];
  let origin: string;
  try { origin = new URL(src).origin; } catch { return []; }
  return [{ fromClientLogo: origin === declaredLogoOrigin || (proxiedOrigin !== undefined && origin === proxiedOrigin), origin }];
}

export interface LogoSnapshotInput {
  readonly declaredLogoOrigin: string;
  readonly displayName: string | undefined;
  readonly logoHostLog?: LogoHostLog;
  readonly logoHostRequests?: number;
  readonly monogram: string | null | undefined;
  readonly proxiedOrigin?: string;
  readonly renderedImages: readonly ConsentRenderedImage[];
}

/** Null when the page showed no requester name: there is no snapshot to judge. */
export function logoSnapshot(input: LogoSnapshotInput): ConsentLogoRender | null {
  if (!input.displayName) return null;
  return {
    declaredLogoOrigin: input.declaredLogoOrigin,
    displayName: input.displayName,
    ...(input.logoHostLog !== undefined && input.logoHostRequests !== undefined && { logoHostLog: input.logoHostLog, logoHostRequests: input.logoHostRequests }),
    monogram: input.monogram ?? null,
    ...(input.proxiedOrigin !== undefined && { proxiedApproval: { origin: input.proxiedOrigin } }),
    renderedImages: input.renderedImages,
  };
}
