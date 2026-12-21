// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { caseChannelClient, onProductBoot } from "../src/harness/case-channel-client.ts";
import { baseValues, type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";
import { refreshRunSecrets } from "../src/harness/kit/run-secrets-refresh.ts";
import { openCaseChannel } from "../src/run/case-channel.ts";
import type { Executor } from "../src/run/executor.ts";
import { fixtureProduct3, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

test("crash and start-again update held runner values and the next owner call uses the new boot", async () => {
  const product = fixtureProduct3({
    flags: ["--rotate-owner-credential"],
    editParameters: (parameters) => { parameters.launcher.envNames.push("OWNER_TOKEN"); },
  });
  const executor: Executor = {
    name: "boot-credential-check",
    async run(context) {
      const held = context.instance();
      const oldCredential = held.env.OWNER_TOKEN;
      assert.ok(oldCredential, "the initial launch published owner credentials");
      const staleEnvFile = join(context.privateDir, "fixture-old-boot-env.json");
      writeFileSync(staleEnvFile, JSON.stringify(held.env), { mode: 0o600, flag: "wx" });
      const run: KitRun = {
        bases: { as: String(held.values.as) },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: kit parameters name launcher values with ${NAME}.
        parameters: { identities: { owner: { credential: "${OWNER_TOKEN}" } } },
        secrets: { ...held.env },
        multiInstance: false,
      };
      const route: RouteTemplate = { as: "owner", method: "POST", url: "{as}/owner/token" };
      const existingRoute = routeContext(run);
      const mint = async () => (await callRoute(route, baseValues(run), existingRoute)).reply.status;
      const server = await openCaseChannel(context, context.privateDir);
      const channel = caseChannelClient(server.address, context.token);
      const remove = onProductBoot(async () => {
        refreshRunSecrets(run, held.contextFile, staleEnvFile);
      });
      try {
        assert.equal(await mint(), 200);
        assert.ok((await channel.crash()).killed > 0);
        await channel.startAgain();
        assert.equal(context.instance().contextFile, held.contextFile);
        assert.ok(held.env.OWNER_TOKEN !== oldCredential, "retained view moved to the next boot");
        assert.ok(held.values.OWNER_TOKEN === held.env.OWNER_TOKEN, "retained template values advanced with env");
        assert.ok(run.secrets.OWNER_TOKEN === held.env.OWNER_TOKEN, "the old launcher file did not override the private runner context");
        assert.equal(await mint(), 200);
        assert.equal((await fetch(new URL("/owner/token", held.health), {
          method: "POST", headers: { authorization: `Bearer ${oldCredential}` },
        })).status, 401, "the fixture really rotated the credential");
      } finally {
        remove();
        await server.close();
      }
      return { exit: 0, notes: [], rows: [passRow()] };
    },
  };
  const captured = await runCaptured(product, executor);
  assert.equal(captured.exit, 0, captured.stderr);
  assert.equal(captured.manifest.status, "complete");
});
