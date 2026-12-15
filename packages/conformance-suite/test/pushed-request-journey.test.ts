// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that takes the client's authorization request by push gets it from the suite first; the owner then opens
// the product's consent entry with the reference it answered and decides on the product's own pages.
//
// Protected risk: the suite sending the owner to a consent page that carries no pushed request (so the owner approves
// something the case did not ask for), or crediting a grant for a request the product refused to take.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { browserInstalled, type StandIn, SOURCE, parametersFor, runFor, standIn } from "./fixtures/kit-stand-in.ts";

const SELECTION = [{ name: "notes", fields: ["id"], instanceIds: [] as string[] }];

function pushedRun(product: StandIn, withoutPush = false): KitRun {
  const base = runFor(product.origin);
  const parameters = parametersFor();
  const routes = { ...parameters.routes } as Record<string, NonNullable<typeof parameters.routes>[string]>;
  if (!withoutPush) {
    routes.pushedRequest = {
      method: "POST",
      url: "{as}/par",
      as: "none",
      body: {
        client_id: "{clientId}",
        redirect_uri: "{redirectUri}",
        state: "{state}",
        code_challenge: "{codeChallenge}",
        authorization_details: "{authorizationDetails}",
      },
      returns: { requestUri: "$.request_uri" },
    };
  }
  return { ...base, parameters: { ...parameters, authorizationEntry: { flow: "pushed-authorization-request", pkce: true }, routes } };
}

describe("a grant for a product that takes the request by push", () => {
  it("pushes the request, opens the consent entry with the reference the product gave, and redeems the approved code", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(pushedRun(product));
    try {
      const grant = await journey.grant(SELECTION, { sourceId: SOURCE });
      assert.equal(grant.token, "client-token");
      assert.equal(product.pushes.length, 1);
      const pushed = JSON.parse(product.pushes[0] as string) as { authorization_details: { source: { id: string }; streams: { name: string }[] }[] };
      assert.equal(pushed.authorization_details[0]?.source.id, SOURCE, "the product was sent the case's request");
      assert.equal(pushed.authorization_details[0]?.streams[0]?.name, "notes");
      assert.equal(product.redirects.length, 1, "the owner decided on the product's consent page");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("reports the product's refusal of the pushed request as its answer and never opens the owner's page", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.pushStatus = 400;
    const journey = await AuthorizationJourney.open(pushedRun(product));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof ProductAnswer && error.status === 400);
      assert.equal(product.redirects.length, 0);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("does not use an approval from a consent page that does not show what was pushed", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    product.flags.consentOmits = true;
    const journey = await AuthorizationJourney.open(pushedRun(product));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof CaseStop && /does not show what the case asked for/u.test(error.message));
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("names the kit, and sends nothing, when the push route is not declared", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const journey = await AuthorizationJourney.open(pushedRun(product, true));
    try {
      await assert.rejects(journey.grant(SELECTION, { sourceId: SOURCE }), (error: unknown) => error instanceof CaseStop && /pushedRequest/u.test(error.message));
      assert.equal(product.pushes.length, 0);
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("opens the consent entry address the kit declared, filled with the reference the product gave", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const run = pushedRun(product);
    const journey = await AuthorizationJourney.open({ ...run, parameters: { ...run.parameters, addresses: { ...run.parameters.addresses, consentEntry: "{as}/authorize?client_id={clientId}&request_uri={requestUri}" } } });
    try {
      const grant = await journey.grant(SELECTION, { sourceId: SOURCE });
      assert.equal(grant.grantId, "grt_1");
    } finally {
      await journey.close();
      await product.close();
    }
  });

  it("sends the owner nowhere the product did not declare, even when the kit's consent entry names another origin", { skip: !browserInstalled }, async () => {
    const product = await standIn();
    const run = pushedRun(product);
    const journey = await AuthorizationJourney.open({ ...run, parameters: { ...run.parameters, addresses: { ...run.parameters.addresses, consentEntry: "https://elsewhere.invalid/authorize?request_uri={requestUri}" } } }).catch((error: unknown) => error);
    try {
      const refused = journey instanceof AuthorizationJourney ? await journey.grant(SELECTION, { sourceId: SOURCE }).catch((error: unknown) => error) : journey;
      assert.ok(refused instanceof CaseStop);
      assert.equal(product.redirects.length, 0);
    } finally {
      if (journey instanceof AuthorizationJourney) await journey.close();
      await product.close();
    }
  });
});
