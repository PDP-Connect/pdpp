// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Capture only the identifier advertised by the assessed service on its
 * own metadata route. The declaration's admission remains a separate
 * observation. Do not follow a redirect or reuse a previous run's answer.
 */
export function vanaResourceObservation(baseUrl: string, http: typeof fetch = fetch) {
  const route = new URL("/.well-known/oauth-protected-resource", baseUrl).href;
  let advertised: string | undefined;
  return {
    clear(): void { advertised = undefined; },
    async capture(): Promise<void> {
      advertised = undefined;
      try {
        const response = await http(route, { redirect: "manual" });
        if (response.status !== 200 || response.url !== route) return;
        const body: unknown = await response.json();
        if (!body || typeof body !== "object" || !Object.hasOwn(body, "resource")) return;
        const value = (body as { resource?: unknown }).resource;
        if (typeof value === "string" && value.trim() === value && value !== "") advertised = value;
      } catch {
        // A missing or unreadable response is missing evidence, not an identity.
      }
    },
    attach<T extends object>(target: T): T & { readonly providerNativeResourceId?: string } {
      return Object.defineProperty(target, "providerNativeResourceId", { get: () => advertised });
    },
  };
}
