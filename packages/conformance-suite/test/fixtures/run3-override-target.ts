// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A target module an operator gives with `--target`, to show it overrides the suite's own target for a version 3 kit:
// the generic HTTP target on the instance's address, with no kit, so the suite builds no family from one.
import { readFileSync } from "node:fs";
import { HttpTargetAdapter } from "../../src/targets/http-target.ts";

export default function overrideTarget(): HttpTargetAdapter {
  const context = JSON.parse(readFileSync(process.env.PDPP_RUN_CONTEXT ?? "", "utf8")) as { values: Record<string, string> };
  return new HttpTargetAdapter({
    targetId: "operator-override",
    targetVersion: "0",
    baseUrl: context.values.rs ?? "",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false },
    streams: [],
  });
}
