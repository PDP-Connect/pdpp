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

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { ApplicabilityDeclarations } from "../requirements/applicability.ts";
import type { VanaPsConfig } from "./vana-ps-adapter.ts";
import { VanaPsAdapter } from "./vana-ps-adapter.ts";
import { vanaFamiliesWithSetup } from "./vana-ps-families.ts";

const VANA_PS_KIND = "vana-ps";

const CREATE_SERVER = /\bawait createServer\(/gu;
const PDPP_ENABLED = /\bpdpp:\s*\{\s*enabled:\s*true/u;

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

/**
 * The deployment's role manifest is the boot file scripts/vana-target.sh generates and runs: one
 * createServer process mounts the authorization server and the resource server together. It is
 * read and hashed, never trusted by name: a file that does not create exactly one server is no evidence.
 */
export function vanaTopology(manifestPath: string | undefined): ApplicabilityDeclarations | undefined {
  if (!manifestPath) {
    return;
  }
  let text: string;
  try {
    text = readFileSync(manifestPath, "utf8");
  } catch {
    return;
  }
  const servers = text.match(CREATE_SERVER)?.length ?? 0;
  if (servers !== 1 || !PDPP_ENABLED.test(text)) {
    return;
  }
  return {
    topology: {
      state: "co-located",
      evidence: [
        {
          kind: "role-manifest",
          source: "scripts/vana-target.sh boot file: one Personal Server process serves /pdpp/v1 (AS) and /v1 (RS)",
          observedState: "co-located",
          sha256: createHash("sha256").update(text, "utf8").digest("hex"),
        },
      ],
    },
  };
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
  const { otherClientId } = raw as { otherClientId?: unknown };
  // Vana Account as the owner consent surface. Optional: without it the owner steps use the server's own routes.
  const accountOrigin = env.PDPP_VANA_ACCOUNT_URL;
  const accountSession = env.PDPP_VANA_ACCOUNT_SESSION;
  const { families, prepare, selectionFixture } = vanaFamiliesWithSetup({
    baseUrl: config.baseUrl,
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    ownerBootstrapToken: config.ownerBootstrapToken,
    purposeCode: config.purposeCode ?? "https://pdpp.dev/purpose/personalization",
    sourceId: config.sourceId,
    stream: { name: stream.name, fields: stream.fields },
    ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
    ...(typeof otherClientId === "string" && otherClientId ? { otherClientId } : {}),
    ...(accountOrigin && accountSession ? { account: { origin: accountOrigin, sessionCookie: accountSession } } : {}),
    ...(declarationText === undefined ? {} : { declaration: JSON.parse(declarationText) as unknown, declarationText }),
  });
  const setup = adapter.setup.bind(adapter);
  // The resources family seeds its fixture through the server's routes once, before any case runs.
  const applicability = vanaTopology(env.PDPP_VANA_ROLE_MANIFEST);
  return Object.assign(adapter, {
    ...(applicability ? { applicability } : {}),
    families,
    selectionFixture,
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
