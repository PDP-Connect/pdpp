// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own client listener binds the port a kit names (listener CALLBACK), so the product can register the callback
// as a redirect URI of the clients it holds before the run. Protected risk: the listener binding any port, so a client the
// product registered ahead of time (the short-lifetime and confidential ones) refused the suite's redirect_uri and the owner's
// page said "We couldn't open this request".

import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { EventEmitter } from "node:events";
import { createServer as http, type Server } from "node:http";
import { describe, it } from "node:test";
import { arrivalSummary, listenOnCallbackPort, matchingOwnerCallback } from "../src/harness/journey/authorization-journey.ts";
import { declaredOrigins } from "../src/harness/kit/kit-config.ts";
import { CaseStop } from "../src/harness/case-stop.ts";

const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
};

describe("listenOnCallbackPort", () => {
  it("binds the port the kit's CALLBACK listener names", async () => {
    const port = await freePort();
    const listener = http();
    await listenOnCallbackPort(listener, `http://127.0.0.1:${port}`);
    assert.equal((listener.address() as AddressInfo).port, port);
    listener.close();
  });
  it("binds any free port when the kit names none", async () => {
    const listener = http();
    await listenOnCallbackPort(listener, undefined);
    assert.ok((listener.address() as AddressInfo).port > 0);
    listener.close();
  });
  it("reports the occupied registered port and never requests an alternate listener", async () => {
    const ports: number[] = [];
    class Taken extends EventEmitter {
      listen(port: number) {
        ports.push(port);
        this.emit("error", Object.assign(new Error("already bound"), { code: "EADDRINUSE" }));
      }
    }
    await assert.rejects(
      listenOnCallbackPort(new Taken() as unknown as Server, "http://127.0.0.1:31210"),
      (error: unknown) => error instanceof CaseStop && /31210/u.test(error.message)
    );
    assert.deepEqual(ports, [31210]);
  });

  it("never opens a listener for a configured callback without an explicit port", async () => {
    await assert.rejects(listenOnCallbackPort(http(), "http://127.0.0.1"), CaseStop);
  });
});

it("only the matching callback can stop the current decision, not an older or other alias event", () => {
  const redirectUri = "http://localhost:31210/callback?fixture=registered";
  const expected = { state: "current-review", redirectUri };
  const old = new URL(`${redirectUri}&state=old-review`);
  const right = new URL(`${redirectUri}&state=current-review&code=fixture-outcome`);
  const missing = new URL(redirectUri);
  const duplicate = new URL(`${redirectUri}&state=current-review&state=current-review`);
  const mismatch = new URL(right.href.replace("localhost", "127.0.0.1"));
  const mismatchQuery = new URL(right.href.replace("fixture=registered", "fixture=other"));
  assert.equal(matchingOwnerCallback([right, old, missing, duplicate, mismatch, mismatchQuery], 1, expected), undefined);
  assert.equal(matchingOwnerCallback([right, old, right, old], 1, expected), right);
  assert.equal(matchingOwnerCallback([right, new URL(right.href)], 0, expected), right, "one redirect received twice is one answer");
  const other = new URL(right.href);
  other.searchParams.set("error", "access_denied");
  assert.equal(matchingOwnerCallback([right, other], 0, expected), undefined, "two different answers are ambiguous");
});

describe("declaredOrigins", () => {
  it("leaves the suite's own callback listener out of the product's declared origins", () => {
    const origins = declaredOrigins({ bases: { as: "http://127.0.0.1:1", callback: "http://127.0.0.1:2" }, multiInstance: false, parameters: {} as never, secrets: {} });
    assert.deepEqual([...origins], ["http://127.0.0.1:1"]);
  });
});

it("a callback that was not accepted is described by what did not match, with no state or code quoted", () => {
  const expected = { redirectUri: "http://127.0.0.1:9/callback", state: "secret-state" };
  assert.match(arrivalSummary([], expected), /received nothing/u);
  const said = arrivalSummary([
    new URL("http://127.0.0.1:9/callback?state=secret-state&code=secret-code"),
    new URL("http://127.0.0.1:9/callback?state=other-secret&error=access_denied"),
    new URL("http://localhost:9/callback?state=secret-state"),
  ], expected);
  assert.equal(said, "The app's callback received 3 returns, none accepted as this request's one answer: this request's state and a code; another state and error access_denied; this request's state and neither a code nor an error, at an address other than the registered callback.");
});
