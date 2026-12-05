// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Adapter module for the Vana Personal Server. `src/cli.ts --target` accepts a
// module that default-exports a factory; this one builds the legacy-hook adapter
// from #369 and attaches the case families the server can supply.
//
//   eval "$(scripts/vana-target.sh env)"
//   node --import tsx src/cli.ts --target targets/vana-personal-server.json \
//     --assessment-json <out>.json --assessment-markdown <out>.md

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { VanaPsConfig } from "./vana-ps-adapter.ts";
import { VanaPsAdapter } from "./vana-ps-adapter.ts";
import { vanaFamiliesWithSetup } from "./vana-ps-families.ts";

const VANA_PS_KIND = "vana-ps";

const PLACEHOLDER = /^\$\{(?<name>[A-Z][A-Z0-9_]*)\}$/u;

/** Replace each `${NAME}` string with the environment value. A missing value is an error, not an empty string. */
export function resolvePlaceholders(value: unknown, env: NodeJS.ProcessEnv = process.env): unknown {
  if (typeof value === "string") {
    const name = PLACEHOLDER.exec(value)?.groups?.name;
    if (!name) {
      return value;
    }
    const resolved = env[name];
    if (resolved === undefined || resolved === "") {
      throw new Error(`Set ${name} in the environment used to run the suite.`);
    }
    return resolved;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolvePlaceholders(item, env));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolvePlaceholders(item, env)]));
  }
  return value;
}

export function createVanaTarget(configPath: string, env: NodeJS.ProcessEnv = process.env): TargetAdapter {
  const raw = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
  const { _comment: _ignored, kind: _kind, declarationPath, ...rest } = raw;
  const config = resolvePlaceholders(rest, env) as unknown as VanaPsConfig;
  const path = typeof declarationPath === "string" ? (resolvePlaceholders(declarationPath, env) as string) : undefined;
  const [stream] = config.streams;
  if (!stream) {
    throw new Error("The target configuration declares no stream.");
  }
  const declarationText = path ? readFileSync(path, "utf8") : undefined;
  const adapter = new VanaPsAdapter(config);
  const { families, prepare } = vanaFamiliesWithSetup({
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    ownerBootstrapToken: config.ownerBootstrapToken,
    purposeCode: config.purposeCode ?? "https://pdpp.dev/purpose/personalization",
    sourceId: config.sourceId,
    stream: { name: stream.name, fields: stream.fields },
    ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
    ...(declarationText === undefined ? {} : { declaration: JSON.parse(declarationText) as unknown, declarationText }),
  });
  const setup = adapter.setup.bind(adapter);
  // The resources family seeds its fixture through the server's routes once, before any case runs.
  return Object.assign(adapter, {
    families,
    setup: async () => {
      await prepare();
      return await setup();
    },
  });
}

/** The adapter for a parsed target configuration of this server's kind, or `undefined` for any other kind. */
export function vanaTargetFromConfig(parsed: unknown, configPath: string): TargetAdapter | undefined {
  return (parsed as { kind?: unknown } | null)?.kind === VANA_PS_KIND ? createVanaTarget(configPath) : undefined;
}

export default function vanaPersonalServer(): TargetAdapter {
  return createVanaTarget(resolve(process.env.PDPP_VANA_CONFIG ?? "targets/vana-personal-server.json"));
}
