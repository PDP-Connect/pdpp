import assert from "node:assert/strict";
import { test } from "node:test";
import { carriedAddresses, RequestLog } from "../src/harness/browser/request-log.ts";

const request = (url: string) => ({ request: { url } });

test("a request after hundreds of static chunks is kept, the chunks are not", () => {
  const log = new RequestLog();
  for (let i = 0; i < 400; i += 1) log.handle("Network.requestWillBeSent", request(`http://127.0.0.1:1/_next/static/chunks/${i}.js`));
  log.handle("Network.requestWillBeSent", request("http://127.0.0.1:1/api/pdpp-recovery/s1/review"));
  assert.deepEqual(log.addresses(), ["http://127.0.0.1:1/api/pdpp-recovery/s1/review"]);
});

test("a main-frame navigation starts the record again; a subframe does not", () => {
  const log = new RequestLog();
  log.handle("Network.requestWillBeSent", request("http://127.0.0.1:1/a"));
  log.handle("Page.frameNavigated", { frame: { parentId: "p" } });
  assert.equal(log.addresses().length, 1);
  log.handle("Page.frameNavigated", { frame: {} });
  assert.deepEqual(log.addresses(), []);
});

test("other events and unreadable addresses are ignored", () => {
  const log = new RequestLog();
  log.handle("Network.responseReceived", request("http://127.0.0.1:1/x"));
  log.handle("Network.requestWillBeSent", { request: { url: 5 } });
  log.handle("Network.requestWillBeSent", request("not a url"));
  assert.deepEqual(log.addresses(), []);
});

test("the framework's image address is kept, with the image it carries", () => {
  const log = new RequestLog();
  const image = "http://127.0.0.1:1/_next/image?url=https%3A%2F%2Flogo.invalid%2Fa.png&w=64";
  log.handle("Network.requestWillBeSent", request(image));
  assert.deepEqual(log.addresses(), [image]);
  assert.deepEqual(carriedAddresses(image), ["https://logo.invalid/a.png"]);
  assert.deepEqual(carriedAddresses("http://127.0.0.1:1/review?name=a&next=%2Fhome"), []);
});

test("a record that dropped an address is not whole until the page loads again", () => {
  const log = new RequestLog();
  for (let i = 0; i <= 2000; i += 1) log.handle("Network.requestWillBeSent", request(`http://127.0.0.1:1/api/${i}`));
  assert.equal(log.whole(), false);
  log.handle("Page.frameNavigated", { frame: {} });
  assert.equal(log.whole(), true);
});
