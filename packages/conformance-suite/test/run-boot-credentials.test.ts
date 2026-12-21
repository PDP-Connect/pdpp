// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BootCredentialAdoptionError, caseChannelClient, onProductBoot } from "../src/harness/case-channel-client.ts";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import { baseValues, type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../src/harness/kit/route-template.ts";
import { refreshRunSecrets } from "../src/harness/kit/run-secrets-refresh.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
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

/** A run whose owner credential rotates per boot, driven through the case channel like the suite executor. */
async function bootRun(
  flags: string[],
  verbs: string[],
  body: (held: ReturnType<Parameters<Executor["run"]>[0]["instance"]>, run: KitRun, channel: ReturnType<typeof caseChannelClient>, adopted: () => number) => Promise<void>,
) {
  const product = fixtureProduct3({
    flags: ["--rotate-owner-credential", ...flags],
    verbs: ["prepare", "up", "down", "release", ...verbs],
    editParameters: (parameters) => { parameters.launcher.envNames.push("OWNER_TOKEN"); },
  });
  const executor: Executor = {
    name: "boot-credential-check",
    async run(context) {
      const held = context.instance();
      assert.ok(held.env.OWNER_TOKEN, "the initial launch published owner credentials");
      const run: KitRun = {
        bases: { as: String(held.values.as) },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: kit parameters name launcher values with ${NAME}.
        parameters: { identities: { owner: { credential: "${OWNER_TOKEN}" } } },
        secrets: { ...held.env },
        multiInstance: false,
      };
      const server = await openCaseChannel(context, context.privateDir);
      const channel = caseChannelClient(server.address, context.token);
      let adoptions = 0;
      const remove = onProductBoot(async () => {
        adoptions += 1;
        refreshRunSecrets(run, held.contextFile);
      });
      try {
        await body(held, run, channel, () => adoptions);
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
}

test("a fault that only removes a credential publishes the removal and reports credentialsChanged", async () => {
  await bootRun(["--fault-drop-owner"], ["fault"], async (held, run, channel, adopted) => {
    const existingRoute = routeContext(run);
    assert.ok(existingRoute.credentials.owner);
    await channel.fault("stream-complete");
    assert.equal(adopted(), 1, "removal alone still reports credentialsChanged, so the client adopts");
    assert.equal(held.env.OWNER_TOKEN, undefined, "the held view dropped the dead credential");
    assert.equal(held.values.OWNER_TOKEN, undefined);
    assert.equal(JSON.parse(readFileSync(held.contextFile, "utf8")).env.OWNER_TOKEN, undefined, "the context file dropped it");
    assert.equal(run.secrets.OWNER_TOKEN, undefined, "the kit run dropped it");
    assert.equal(existingRoute.credentials.owner, undefined, "a held route context presents nothing stale");
  });
});

test("a clock move adopts the credentials of the boot it makes", async () => {
  await bootRun(["--clock-rotate-owner"], ["clock"], async (held, run, channel, adopted) => {
    const before = held.env.OWNER_TOKEN;
    const existingRoute = routeContext(run);
    await channel.moveClock({ advance: 60 });
    assert.equal(adopted(), 1);
    assert.ok(held.env.OWNER_TOKEN && held.env.OWNER_TOKEN !== before, "the held view took the clock boot's credential");
    assert.equal(run.secrets.OWNER_TOKEN, held.env.OWNER_TOKEN);
    assert.equal(existingRoute.credentials.owner, held.env.OWNER_TOKEN);
    assert.equal(JSON.parse(readFileSync(held.contextFile, "utf8")).env.OWNER_TOKEN, held.env.OWNER_TOKEN);
  });
});

test("start-again removal: a boot that drops the credential leaves nothing stale behind", async () => {
  await bootRun(["--drop-owner-on-restart"], [], async (held, run, channel, adopted) => {
    const existingRoute = routeContext(run);
    assert.ok((await channel.crash()).killed > 0);
    await channel.startAgain();
    assert.equal(adopted(), 1);
    assert.equal(held.env.OWNER_TOKEN, undefined);
    assert.equal(held.values.OWNER_TOKEN, undefined);
    assert.equal(JSON.parse(readFileSync(held.contextFile, "utf8")).env.OWNER_TOKEN, undefined);
    assert.equal(run.secrets.OWNER_TOKEN, undefined);
    assert.equal(existingRoute.credentials.owner, undefined);
  });
});

test("a held route context presents the new boot's cookie and page session, and a credential first issued by it", () => {
  const secrets: Record<string, string> = { OWNER_SESSION: "session-boot-one", SECOND_SESSION: "second-boot-one" };
  const run: KitRun = {
    bases: { as: "http://127.0.0.1:9", app: "http://127.0.0.1:9" },
    multiInstance: false,
    parameters: {
      identities: {
        // biome-ignore lint/suspicious/noTemplateCurlyInString: kit parameters name launcher values with ${NAME}.
        owner: { credential: "${OWNER_SESSION}", presentation: { kind: "cookie", name: "owner-session" } },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: kit parameters name launcher values with ${NAME}.
        secondOwner: { pageSession: { name: "second-session", credential: "${SECOND_SESSION}", at: "{app}" } },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: kit parameters name launcher values with ${NAME}.
        operator: { credential: "${OPERATOR_TOKEN}" },
      },
    } as KitRun["parameters"],
    secrets,
  };
  const held = routeContext(run);
  assert.equal(held.cookies?.owner?.cookie, "owner-session=session-boot-one");
  assert.equal(held.cookies?.secondOwner?.cookie, "second-session=second-boot-one");
  assert.equal(held.credentials.operator, undefined, "not issued by the first boot");
  assert.ok("operator" in held.credentials, "the property exists before the credential does");
  // The next boot rotates both sessions and issues the operator credential for the first time.
  secrets.OWNER_SESSION = "session-boot-two";
  secrets.SECOND_SESSION = "second-boot-two";
  secrets.OPERATOR_TOKEN = "operator-boot-two";
  assert.equal(held.cookies?.owner?.cookie, "owner-session=session-boot-two");
  assert.equal(held.cookies?.secondOwner?.cookie, "second-session=second-boot-two");
  assert.equal(held.credentials.operator, "operator-boot-two", "first issued by the new boot, visible on the held context");
  // A boot that drops them leaves nothing stale on the held context.
  delete secrets.OWNER_SESSION;
  delete secrets.OPERATOR_TOKEN;
  assert.equal(held.cookies?.owner, undefined);
  assert.equal(held.credentials.operator, undefined);
});

test("adoption failure after a transition is a distinct runner failure, and the transition is not retried", async () => {
  const { createServer } = await import("node:http");
  const calls: string[] = [];
  const server = createServer((request, response) => {
    calls.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, stdout: "", credentialsChanged: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const remove = onProductBoot(async () => { throw new Error("synthetic adoption failure"); });
  try {
    const channel = caseChannelClient(`http://127.0.0.1:${port}`, "token");
    const faultError = await channel.fault("stream-complete").then(() => undefined, (error: unknown) => error);
    assert.ok(faultError instanceof BootCredentialAdoptionError, "fault adoption failure is its own type");
    assert.equal(faultError.exitCode, 70);
    assert.equal(faultError.runnerFailure, true);
    assert.equal(faultError.transitionApplied, true, "the fault already happened; retrying would re-apply it");
    assert.match(faultError.message, /must not be retried/u);
    const clockError = await channel.moveClock({ advance: 60 }).then(() => undefined, (error: unknown) => error);
    assert.ok(clockError instanceof BootCredentialAdoptionError, "clock adoption failure is its own type");
    assert.deepEqual(calls, ["/fault", "/clock"], "each transition was sent exactly once");
    assert.throws(() => stopOutcomeOf(faultError), BootCredentialAdoptionError);
  } finally {
    remove();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const [kind, ids] of [
  ["legacy", ["AS-9/introspection-carries-pdpp-extensions", "AS-3/resolved-grant-matches-observable-schema-fields"]],
  ["family", AUTHORIZATION_CASES.slice(0, 2).map(({ caseId }) => caseId)],
] as const) {
  test(`failed boot adoption exits 70 and halts the ${kind} runner before another case`, () => {
    const root = mkdtempSync(join(tmpdir(), "pdpp-boot-adoption-"));
    try {
      const target = join(root, "target.mjs");
      const marker = join(root, "cases.log");
      const assessment = join(root, "assessment.json");
      const api = (relative: string) => JSON.stringify(new URL(relative, import.meta.url).href);
      writeFileSync(target, `
        import { appendFileSync } from "node:fs";
        import { SelfTestAdapter } from ${api("../src/targets/self-test-adapter.ts")};
        import { BootCredentialAdoptionError } from ${api("../src/harness/case-channel-client.ts")};
        export default () => {
          const adapter = new SelfTestAdapter(undefined, undefined, { families: true, shortWaits: true });
          return Object.assign(adapter, { disposableTarget: {
            matches: () => true,
            async open(id) {
              appendFileSync(${JSON.stringify(marker)}, id + "\\n");
              return {
                adapter, streams: [],
                async arrange() { throw new BootCredentialAdoptionError(new Error("private adoption marker")); },
                async close() { throw new Error("private cleanup marker"); },
              };
            },
          } });
        };
      `);
      assert.equal(ids.length, 2);
      const child = spawnSync(process.execPath, [
        "--import", "tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)),
        "--target", target, "--cases", ids.map((id) => `${kind}:${id}`).join(","),
        "--assessment-json", assessment,
      ], { encoding: "utf8", timeout: 20_000 });
      assert.ifError(child.error);
      assert.equal(child.status, 70, child.stderr);
      const attempted = readFileSync(marker, "utf8").trim().split("\n");
      assert.equal(attempted.length, 1);
      assert.ok(ids.some((id) => id === attempted[0]));
      assert.equal(existsSync(assessment), false);
      assert.match(child.stderr, /must not be retried/u);
      assert.doesNotMatch(child.stderr, /private (?:adoption|cleanup) marker/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
