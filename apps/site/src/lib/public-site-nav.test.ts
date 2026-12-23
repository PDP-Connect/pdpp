// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { publicSiteNav } from "./public-site-nav.ts";

// A page nothing links to cannot be found. /conformance is the suite a builder runs against what they built, so it
// sits in the Build menu; the header and the mobile menu both render this list.
test("the Build menu lists /conformance after the Build page", () => {
  const build = publicSiteNav().find((item) => item.text === "Build");
  assert.equal(build?.link, "/build");
  assert.deepEqual(
    build?.children?.map((child) => child.link),
    ["/build", "/conformance"]
  );
});
