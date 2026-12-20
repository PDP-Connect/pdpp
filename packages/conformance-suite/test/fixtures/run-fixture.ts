// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// Contract files for the throwaway product above, written to a scratch folder the test owns.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Executor } from "../../src/run/executor.ts";
import { run } from "../../src/run/lifecycle.ts";
import { CORE_RECORDS } from "../../src/requirements/records/index.ts";
import { Root } from "../../src/run/safe-remove.ts";
import { readSuiteRevision } from "../../src/suite-revision.ts";
import { LoopbackGrants } from "./loopback-grant.ts";

const HERE = new URL(".", import.meta.url).pathname;
const SUITE = join(HERE, "..", "..");
const roots: Root[] = [];

/** Remove every scratch folder `fixtureProduct` made; call it from `after`. */
export function removeFixtureRoots(): void {
  for (const root of roots.splice(0)) {
    root.dispose();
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
  const sandbox = Root.make("pdpp-test-");
  roots.push(sandbox);
  const root = sandbox.path;
  const declarationFile = join(root, "declaration.json");
  // A version 2 declaration for the version 2 fixture, until intake retires version 2 (port plan step 9).
  writeFileSync(declarationFile, readFileSync(join(HERE, "run-fixture-2.declaration.json")));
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

/**
 * The same throwaway product under contract version 3: `up` stays in the foreground and writes $PDPP_ENV_FILE (section 4.1).
 * The declaration is the version 3 server example; the parameters name only what a run needs.
 */
export function fixtureProduct3(options: { flags?: string[]; startSeconds?: number; verbs?: string[]; editParameters?: (p: Record<string, any>) => void } = {}): FixtureProduct {
  const sandbox = Root.make("pdpp-test-");
  roots.push(sandbox);
  const root = sandbox.path;
  const declarationFile = join(root, "declaration.json");
  writeFileSync(declarationFile, readFileSync(join(SUITE, "examples", "adapter-3", "server", "declaration.json")));
  const parameters: Record<string, any> = {
    contract: "pdpp-conformance-controls/3",
    kind: "parameters",
    schemaVersion: 3,
    subject: { id: "run-fixture-product", pins: { suite: readSuiteRevision().revision, product: PIN } },
    instance: { kind: "throwaway" },
    launcher: { command: ["./run3-fixture-launcher.sh", ...(options.flags ?? [])], verbs: options.verbs ?? ["prepare", "up", "down", "release"], envNames: ["FIXTURE_SECRET"] },
    listeners: ["APP"],
    addresses: { authorizationServer: "{listener.APP}", resourceServer: "{listener.APP}", health: "{as}/health" },
    configurations: { builds: ["lifetimes"] },
    timings: { startSeconds: options.startSeconds ?? 20 },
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
  const grants = new LoopbackGrants();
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
      portChosen: grants.allow,
      ...extra,
    });
  } finally {
    grants.revoke();
    process.stderr.write = original;
  }
  return { exit, outDir, manifest: JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as Record<string, any>, stderr: written.join("") };
}

/** Every file under a folder, links not followed. */
export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]));
}

export const passRow = (id = "3.0-1") => ({ role: "resource-server", id, verdict: "pass", reasons: [] as string[], cases: [`quick/${id}`] });

/**
 * A row for every record of the suite's catalogue, all passing, with `edit` free to change chosen ones. An executor that
 * decides a slice is flagged as one; tests about gaps need the whole catalogue to see a gap alone.
 */
export function wholeCatalogue(edit: (row: ReturnType<typeof passRow>) => Partial<ReturnType<typeof passRow>> = () => ({})) {
  return CORE_RECORDS.map((record) => {
    const row = passRow(record.id);
    return { ...row, role: record.role, ...edit({ ...row, role: record.role }) };
  });
}

/**
 * The private ledger file of the run that writes into `outDir`, found the way an operator would: by looking in the temp
 * folder for a fence folder whose ledger names that result folder. The result folder itself never says where it is.
 */
export function fenceLedgerFor(outDir: string): string | undefined {
  for (const name of readdirSync(tmpdir())) {
    const ledger = join(tmpdir(), name, "ledger.json");
    if (name.startsWith("pdpp-fence-") && existsSync(ledger)) {
      try {
        if ((JSON.parse(readFileSync(ledger, "utf8")) as { ledger?: { outDir?: string } }).ledger?.outDir === outDir) {
          return ledger;
        }
      } catch {
        // Another run's ledger, being written.
      }
    }
  }
  return undefined;
}
