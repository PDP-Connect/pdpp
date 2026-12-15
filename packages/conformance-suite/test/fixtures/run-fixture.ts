// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// Contract files for the throwaway product above, written to a scratch folder the test owns.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Executor } from "../../src/run/executor.ts";
import { run } from "../../src/run/lifecycle.ts";

const HERE = new URL(".", import.meta.url).pathname;
const SUITE = join(HERE, "..", "..");
const roots: string[] = [];

/** Remove every scratch folder `fixtureProduct` made; call it from `after`. */
export function removeFixtureRoots(): void {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
}

const PIN = "0".repeat(40);

export interface FixtureProduct {
  readonly declarationFile: string;
  readonly launcherCwd: string;
  readonly parametersFile: string;
  readonly root: string;
}

export function fixtureProduct(options: { flags?: string[]; startSeconds?: number; verbs?: string[]; editParameters?: (p: Record<string, any>) => void } = {}): FixtureProduct {
  const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "run-test-"));
  mkdirSync(root, { recursive: true });
  roots.push(root);
  const declarationFile = join(root, "declaration.json");
  writeFileSync(declarationFile, readFileSync(join(SUITE, "targets", "self-test-client.declaration.json")));
  const parameters: Record<string, any> = {
    contract: "pdpp-conformance-controls/2",
    kind: "parameters",
    schemaVersion: 2,
    subject: { id: "run-fixture-product", pins: { suite: PIN, product: PIN } },
    instance: { kind: "throwaway" },
    launcher: {
      command: ["bash", "run-fixture-launcher.sh", ...(options.flags ?? [])],
      verbs: options.verbs ?? ["prepare", "up", "env", "down", "release"],
    },
    listeners: ["APP"],
    addresses: { health: "{app}/health", app: "http://127.0.0.1:${PDPP_PORT_APP}" },
    timings: { startSeconds: options.startSeconds ?? 20, healthIntervalMs: 100 },
  };
  options.editParameters?.(parameters);
  const parametersFile = join(root, "parameters.json");
  writeFileSync(parametersFile, JSON.stringify(parameters, null, 2));
  return { root, declarationFile, parametersFile, launcherCwd: HERE };
}

export interface Captured {
  readonly exit: number;
  readonly manifest: Record<string, any>;
  readonly outDir: string;
  readonly stderr: string;
}

/** Run the lifecycle in this process with stderr captured. `extra` may override anything but the product's files. */
export async function runCaptured(product: FixtureProduct, executor: Executor, extra: Partial<Parameters<typeof run>[0]> = {}): Promise<Captured> {
  const outDir = join(product.root, "out");
  const written: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  let exit: number;
  try {
    exit = await run({
      declarationFile: product.declarationFile,
      parametersFile: product.parametersFile,
      launcherCwd: product.launcherCwd,
      outDir,
      executor,
      select: [],
      skip: [],
      waitFloorSeconds: 1,
      ...extra,
    });
  } finally {
    process.stderr.write = original;
  }
  return { exit, outDir, manifest: JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as Record<string, any>, stderr: written.join("") };
}

/** Every file under a folder, links not followed. */
export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]));
}

export const passRow = (id = "X-1") => ({ role: "server", id, verdict: "pass", reasons: [] as string[], cases: [`quick/${id}`] });
