// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own client listener binds the port a kit names (listener CALLBACK), so the product can register the callback
// as a redirect URI of the clients it holds before the run. Protected risk: the listener binding any port, so a client the
// product registered ahead of time (the short-lifetime and confidential ones) refused the suite's redirect_uri and the owner's
// page said "We couldn't open this request".

import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { createServer as http } from "node:http";
import { describe, it } from "node:test";
import { listenOnCallbackPort } from "../src/harness/journey/authorization-journey.ts";
import { declaredOrigins } from "../src/harness/kit/kit-config.ts";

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
  it("binds any free port when the named one is taken", async () => {
    const first = http();
    await listenOnCallbackPort(first, undefined);
    const taken = (first.address() as AddressInfo).port;
    const second = http();
    await listenOnCallbackPort(second, `http://127.0.0.1:${taken}`);
    assert.notEqual((second.address() as AddressInfo).port, taken);
    first.close();
    second.close();
  });
});

describe("declaredOrigins", () => {
  it("leaves the suite's own callback listener out of the product's declared origins", () => {
    const origins = declaredOrigins({ bases: { as: "http://127.0.0.1:1", callback: "http://127.0.0.1:2" }, multiInstance: false, parameters: {} as never, secrets: {} });
    assert.deepEqual([...origins], ["http://127.0.0.1:1"]);
  });
});
