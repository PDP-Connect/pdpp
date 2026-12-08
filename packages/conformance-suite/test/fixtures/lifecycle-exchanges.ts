// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CapturedRequest } from "../../src/harness/http-evidence-shape.ts";
import type { LifecycleExchange, LifecycleFixture } from "../../src/harness/lifecycle-deployment.ts";

/**
 * The synthetic deployment answers its fixture methods in process, so each answer is recorded with the
 * request its real counterpart sends to the stand-in's own HTTP origin: the method, the route, and the
 * names of the headers that request carries. No header value or body is recorded.
 */
const AUTH = ["authorization"];
const READ_HEADERS = [...AUTH, "pdpp-version"];
const RECORDS = "/v1/streams/events/records";

function requestAt(origin: string, method: string, path: string, headerNames: readonly string[]): CapturedRequest {
  return { method, url: `${origin}${path}`, headerNames };
}

/** The fixture with every read-type method recording the request it made beside its answer. */
export function withRecordedExchanges(operations: LifecycleFixture): LifecycleFixture {
  const { origin } = new URL(operations.metadataUrl);
  const at = (method: string, path: string, headerNames: readonly string[]) =>
    requestAt(origin, method, path, headerNames);
  const log: LifecycleExchange[] = [];
  const record = (operation: string, request: CapturedRequest, status: number, body?: unknown) => {
    log.push({ operation, request, status, ...(body === undefined ? {} : { body }) });
  };
  /** The result with its request attached, and the exchange appended to the ordered log. */
  const withRequest = <T extends { readonly status: number }>(
    operation: string,
    request: CapturedRequest,
    result: T
  ): T & { request: CapturedRequest } => {
    const { body, tokenResponseBody } = result as { body?: unknown; tokenResponseBody?: unknown };
    record(operation, request, result.status, body ?? tokenResponseBody);
    return { ...result, request };
  };
  const form = ["authorization", "content-type"];
  const { introspectionProbe, recoveryProbe, stageIssuance, stageSingleUseCode } = operations;
  const tokenRequest = at("POST", "/token", ["content-type"]);
  const { issue, issuePackage, issueLegacyFamily } = operations;
  return {
    ...operations,
    exchanges: () => log,
    async issue(options: Parameters<LifecycleFixture["issue"]>[0]) {
      const issued = await issue(options);
      return issued && { ...issued, tokenRequest };
    },
    ...(issuePackage && {
      async issuePackage() {
        const bundle = await issuePackage();
        return (
          bundle && {
            ...bundle,
            tokenRequest,
            children: bundle.children.map((child) => ({ ...child, tokenRequest })) as unknown as typeof bundle.children,
          }
        );
      },
    }),
    ...(issueLegacyFamily && {
      async issueLegacyFamily(linkage: "linked" | "unlinked") {
        const issued = await issueLegacyFamily(linkage);
        return issued && { ...issued, tokenRequest };
      },
    }),
    ...(operations.read && {
      async read(token: string, clientId?: string) {
        const status = await (operations.read as NonNullable<LifecycleFixture["read"]>)(token, clientId);
        record("read", at("GET", RECORDS, READ_HEADERS), status);
        return status;
      },
    }),
    ...(operations.introspect && {
      async introspect(token: string) {
        const body = await (operations.introspect as NonNullable<LifecycleFixture["introspect"]>)(token);
        record("introspect", at("POST", "/introspect", form), 200, body);
        return body;
      },
    }),
    ...(operations.readPackageChild && {
      async readPackageChild(accessToken: string, grantId: string) {
        const status = await (operations.readPackageChild as NonNullable<LifecycleFixture["readPackageChild"]>)(
          accessToken,
          grantId
        );
        record("readPackageChild", at("GET", RECORDS, READ_HEADERS), status);
        return status;
      },
    }),
    ...(operations.revokeToken && {
      async revokeToken(...args: Parameters<NonNullable<LifecycleFixture["revokeToken"]>>) {
        const status = await (operations.revokeToken as NonNullable<LifecycleFixture["revokeToken"]>)(...args);
        if (status !== null) {
          record("revokeToken", at("POST", "/revoke", form), status);
        }
        return status;
      },
    }),
    ...(operations.authorizeDetails && {
      async authorizeDetails(details: Parameters<NonNullable<LifecycleFixture["authorizeDetails"]>>[0]) {
        const result = await (operations.authorizeDetails as NonNullable<LifecycleFixture["authorizeDetails"]>)(
          details
        );
        return withRequest("authorizeDetails", at("POST", "/par", ["content-type"]), result);
      },
    }),
    ...(operations.exchangeRefresh && {
      async exchangeRefresh(token: string) {
        const result = await (operations.exchangeRefresh as NonNullable<LifecycleFixture["exchangeRefresh"]>)(token);
        return withRequest("exchangeRefresh", at("POST", "/token", ["content-type"]), result);
      },
    }),
    ...(operations.recover && {
      async recover(...args: Parameters<NonNullable<LifecycleFixture["recover"]>>) {
        const result = await (operations.recover as NonNullable<LifecycleFixture["recover"]>)(...args);
        return withRequest("recover", at("POST", "/par", ["content-type"]), result);
      },
    }),
    ...(operations.readAsRecipient && {
      async readAsRecipient(accessToken: string, clientId: string) {
        const result = await (operations.readAsRecipient as NonNullable<LifecycleFixture["readAsRecipient"]>)(
          accessToken,
          clientId
        );
        return withRequest("readAsRecipient", at("GET", RECORDS, READ_HEADERS), result);
      },
    }),
    ...(operations.readObservation && {
      async readObservation(accessToken: string) {
        const result = await (operations.readObservation as NonNullable<LifecycleFixture["readObservation"]>)(
          accessToken
        );
        return withRequest("readObservation", at("GET", RECORDS, READ_HEADERS), result);
      },
    }),
    ...(introspectionProbe && {
      introspectionProbe: {
        ...introspectionProbe,
        async read(token: string, surface: "records" | "signed-blob") {
          const result = await introspectionProbe.read(token, surface);
          return withRequest(
            "introspectionProbe.read",
            at("GET", surface === "records" ? RECORDS : "/v1/blobs/fixture", READ_HEADERS),
            result
          );
        },
      },
    }),
    ...(recoveryProbe && {
      recoveryProbe: {
        ...recoveryProbe,
        async stage(...args: Parameters<typeof recoveryProbe.stage>) {
          const staged = await recoveryProbe.stage(...args);
          const { approve } = staged;
          return {
            ...withRequest("recoveryProbe.stage", at("POST", "/par", ["content-type"]), staged),
            ...(approve && {
              async approve() {
                return withRequest(
                  "recoveryProbe.approve",
                  at("POST", "/authorize", ["content-type"]),
                  await approve()
                );
              },
            }),
          };
        },
      },
    }),
    ...(stageIssuance && {
      async stageIssuance(...args: Parameters<typeof stageIssuance>) {
        const attempt = await stageIssuance(...args);
        return attempt && (async () => withRequest("stageIssuance", tokenRequest, await attempt()));
      },
    }),
    ...(stageSingleUseCode && {
      async stageSingleUseCode() {
        const attempt = await stageSingleUseCode();
        return attempt && (async () => withRequest("stageSingleUseCode", tokenRequest, await attempt()));
      },
    }),
  };
}
