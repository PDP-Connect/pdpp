// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The source declaration Vana's publisher ships, supplied to the declaration checks (slice f17; reused by f18, f39).
//
// The server boots only with declarations the suite's launcher wrote and has no route that returns a declaration it
// accepted, so the product itself shows no declaration of Vana's. The one honest input is the document the publisher
// ships: the run's operator names that file and its SHA-256. Both must be given and agree, and the file must not be
// the launcher's boot declaration. With either missing the checks stop at once naming the input, as before.
// Nothing here reads or writes the product, and nothing here answers a check: the suite judges the supplied file.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { FamilyAdapters, SourceArtifactsFamily } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";

export const PUBLISHED_DECLARATION_PATH = "PDPP_VANA_PUBLISHED_DECLARATION_PATH";
export const PUBLISHED_DECLARATION_SHA256 = "PDPP_VANA_PUBLISHED_DECLARATION_SHA256";

const INPUT =
  "A source declaration the deployment's publisher ships (the declarations this run's server boots with are suite fixtures the launcher wrote, so they show nothing about Vana's own declarations)";

interface PublishedDeclaration {
  readonly declaration: unknown;
  readonly text: string;
}

/** Read the publisher's file once. Throws the named missing input when it is not named, not pinned, or not the same bytes. */
function readPublished(env: NodeJS.ProcessEnv): PublishedDeclaration {
  const path = env[PUBLISHED_DECLARATION_PATH];
  const pinned = env[PUBLISHED_DECLARATION_SHA256]?.toLowerCase();
  if (!path || !pinned) {
    throw stop.input("source-declaration", INPUT);
  }
  const bootPath = env.PDPP_VANA_DECLARATION_PATH;
  if (bootPath && resolve(dirname(path)) === resolve(dirname(bootPath))) {
    throw stop.input("source-declaration", `${INPUT}: the named file is in the launcher's boot directory`);
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw stop.input("source-declaration", `${INPUT}: the named file cannot be read`);
  }
  if (createHash("sha256").update(text).digest("hex") !== pinned) {
    throw stop.input("source-declaration", `${INPUT}: the named file does not match its pinned SHA-256`);
  }
  try {
    return { declaration: JSON.parse(text) as unknown, text };
  } catch {
    throw stop.input("source-declaration", `${INPUT}: the named file is not JSON`);
  }
}

/** The declaration family over the publisher's pinned file; each read stops at once when the file is not usable. */
export function vanaPublishedDeclarationFamily(env: NodeJS.ProcessEnv): SourceArtifactsFamily {
  return {
    kind: "sourceArtifacts",
    limits: ["The declaration judged is the file the run's operator named and pinned as the publisher's, not a product read."],
    get declaration(): unknown {
      return readPublished(env).declaration;
    },
    get declarationText(): string {
      return readPublished(env).text;
    },
  };
}

/** Replace the declaration family only when the operator named a file; otherwise keep the family as it was. */
export function withPublishedDeclaration(families: Partial<FamilyAdapters>, env: NodeJS.ProcessEnv): Partial<FamilyAdapters> {
  return env[PUBLISHED_DECLARATION_PATH] ? { ...families, sourceArtifacts: vanaPublishedDeclarationFamily(env) } : families;
}
