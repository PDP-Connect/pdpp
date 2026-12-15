// A suite process for the fence tests: it runs the run command's lifecycle with an executor that only waits, so a test can
// kill this process by its process id while a product is up. Usage: node --import tsx run-hold-driver.ts <parameters> <out> [launcher flags...]
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/run/lifecycle.ts";
import type { Executor } from "../../src/run/executor.ts";
import { allowLoopbackPort } from "./loopback-grant.ts";

const [parametersFile = "", outDir = ""] = process.argv.slice(2);
const root = join(parametersFile, "..");
const hold: Executor = {
  name: "hold",
  async run(context) {
    writeFileSync(join(outDir, "executor-running"), String(context.instance().n));
    await new Promise<void>((done) => {
      const timer = setTimeout(done, 120_000);
      context.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        done();
      });
    });
    return { rows: [], notes: ["held"], exit: 0 };
  },
};
process.exitCode = await run({
  declarationFile: join(root, "declaration.json"),
  parametersFile,
  launcherCwd: new URL(".", import.meta.url).pathname,
  outDir,
  executor: hold,
  select: [],
  skip: [],
  waitFloorSeconds: 1,
  portChosen: allowLoopbackPort,
  passEnv: (process.env.PDPP_TEST_PASS_ENV ?? "").split(",").filter(Boolean),
});
