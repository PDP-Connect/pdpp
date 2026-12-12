// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The target adapter a kit's target.json describes. With no `adapterModule` the adapter is the suite's generic HTTP
// one, built from target.json alone: the kit has no TypeScript. `adapterModule` exists only while the kit still holds
// legacy adapter code (until block B11); the module is loaded exactly as `--target <module>` loads it.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { Role } from "../requirements/catalog.ts";
import { httpTargetFromConfig } from "../targets/http-target.ts";
import { loadKitTarget, resolveEnvRefs } from "./target-config.ts";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** True when a parsed JSON file is a kit target.json rather than the older HTTP target config. */
export function isKitTarget(value: unknown): boolean {
  return value !== null && typeof value === "object" && "discoveryUrl" in value;
}

export async function loadKitAdapter(path: string, env: NodeJS.ProcessEnv = process.env): Promise<TargetAdapter> {
  const target = resolveEnvRefs(loadKitTarget(path), env);
  if (target.adapterModule) {
    const module = (await import(pathToFileURL(resolve(dirname(path), target.adapterModule)).href)) as {
      default?: () => TargetAdapter | Promise<TargetAdapter>;
    };
    if (typeof module.default !== "function") {
      throw new Error("target.json adapterModule must default-export a function returning a TargetAdapter.");
    }
    return await module.default();
  }
  const roles: Role[] = [];
  if (target.discoveryUrl.authorizationServer) {
    roles.push("authorization-server");
  }
  if (target.discoveryUrl.resourceServer) {
    roles.push("resource-server");
  }
  const base = text(target.discoveryUrl.resourceServer) || text(target.discoveryUrl.authorizationServer);
  const ownerToken = target.credentials?.ownerToken as unknown as string | undefined;
  return httpTargetFromConfig({
    baseUrl: new URL(base).origin,
    roles,
    targetId: target.id,
    targetVersion: target.version,
    // Without answers the suite assumes no optional capability: a case that needs one reads Not run.
    capabilities: {
      incrementalSync: false,
      ownerTokens: ownerToken !== undefined,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    streams: [],
    ...(ownerToken === undefined ? {} : { ownerToken }),
  });
}
