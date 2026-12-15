// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Role } from "../requirements/catalog.ts";
import { CORE_ROLES, isCoreRole } from "../requirements/catalog.ts";
import type { GuidedItem } from "./guided-start-catalog.ts";
import { GUIDED_CAPABILITIES, GUIDED_ITEMS } from "./guided-start-catalog.ts";

export class GuidedStartError extends Error {}

export const ROLE_NAMES: Readonly<Record<Role, string>> = {
  "authorization-server": "Authorization server",
  "resource-server": "Resource server",
  client: "App client",
};

const TOPOLOGIES = ["separate", "co-located"] as const;
const DEPLOYMENTS = ["test", "production"] as const;
const ROOT_FIELDS = ["roles", "topology", "separateAuthorizationBroker", "hostedAppService", "deployment", "capabilities"];

export interface GuidedAnswers {
  readonly capabilities: ReadonlyMap<GuidedItem, boolean | null>;
  readonly deployment: (typeof DEPLOYMENTS)[number] | null;
  readonly hostedAppService: boolean | null;
  readonly roles: readonly Role[];
  readonly separateAuthorizationBroker: boolean | null;
  readonly topology: (typeof TOPOLOGIES)[number] | null;
}

export const supportsRole = (itemRoles: readonly Role[], roles: readonly Role[]) =>
  itemRoles.some((role) => roles.includes(role));

function asObject(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value)) {
    throw new GuidedStartError(message);
  }
  return value as Record<string, unknown>;
}

function rolesOf(value: unknown): readonly Role[] {
  if (!(Array.isArray(value) && value.length && value.every(isCoreRole)) || new Set(value).size !== value.length) {
    throw new GuidedStartError("Choose each product role once: authorization-server, resource-server, client.");
  }
  return value;
}

function nullableChoice<T extends string>(label: string, value: unknown, options: readonly T[]): T | null {
  if (value === undefined || value === null) {
    return null;
  }
  const choice = options.find((option) => option === value);
  if (!choice) {
    throw new GuidedStartError(`${label}: choose ${options.join(" or ")}, or leave it unanswered.`);
  }
  return choice;
}

function nullableBoolean(label: string, value: unknown): boolean | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "boolean") {
    throw new GuidedStartError(`${label}: use true, false, or null.`);
  }
  return value;
}

function capabilityAnswers(value: unknown): ReadonlyMap<GuidedItem, boolean | null> {
  if (value === undefined) {
    return new Map();
  }
  const object = asObject(value, "capabilities must be an object of known item names and their answers.");
  const answers = new Map<GuidedItem, boolean | null>();
  for (const [item, answer] of Object.entries(object)) {
    if (!Object.hasOwn(GUIDED_CAPABILITIES, item)) {
      // Encode input labels so an invalid file cannot insert terminal controls.
      throw new GuidedStartError(`Unknown capability item: ${JSON.stringify(item)}.`);
    }
    answers.set(item as GuidedItem, nullableBoolean(`Capability ${item}`, answer));
  }
  return answers;
}

function answersOf(input: Record<string, unknown>): GuidedAnswers {
  for (const field of Object.keys(input)) {
    if (!ROOT_FIELDS.includes(field)) {
      throw new GuidedStartError(`Unknown answers field: ${JSON.stringify(field)}.`);
    }
  }
  const roles = rolesOf(input.roles);
  const topology = nullableChoice("Deployment topology", input.topology, TOPOLOGIES);
  const capabilities = capabilityAnswers(input.capabilities);
  const separated = capabilities.get("separated-topology");
  if (topology !== null && typeof separated === "boolean" && separated !== (topology === "separate")) {
    throw new GuidedStartError("The separated-topology answer conflicts with the selected deployment topology.");
  }
  return {
    roles,
    topology,
    capabilities,
    deployment: nullableChoice("Deployment", input.deployment, DEPLOYMENTS),
    separateAuthorizationBroker: nullableBoolean("Separate authorization broker", input.separateAuthorizationBroker),
    hostedAppService: nullableBoolean("Hosted app service", input.hostedAppService),
  };
}

export function readGuidedAnswers(file: string): GuidedAnswers {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (cause) {
    throw new GuidedStartError("Could not read the answers file as JSON. See init --help for the format.", { cause });
  }
  return answersOf(asObject(parsed, "The answers file must contain a JSON object."));
}

function yesOrNo(input: string): boolean | null {
  if (!input) {
    return null;
  }
  if (input === "yes" || input === "y") {
    return true;
  }
  if (input === "no" || input === "n") {
    return false;
  }
  throw new GuidedStartError("Enter yes, no, or press Return to leave it unanswered.");
}

export async function askGuidedAnswers(): Promise<GuidedAnswers> {
  const reader = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  // A single iterator queues piped answers without losing lines between prompts.
  const lines = reader[Symbol.asyncIterator]();
  async function ask<T>(prompt: string, parse: (answer: string) => T): Promise<T> {
    process.stdout.write(`${prompt} `);
    // Consume a single line from the persistent iterator per prompt, including piped input.
    // biome-ignore lint/performance/noAwaitInLoops: An invalid answer must be corrected before continuing the interview.
    for (let line = await lines.next(); !line.done; line = await lines.next()) {
      try {
        return parse(line.value.trim().toLowerCase());
      } catch (error) {
        if (!(error instanceof GuidedStartError)) {
          throw error;
        }
        process.stdout.write(`${error.message}\n${prompt} `);
      }
    }
    throw new GuidedStartError("Input ended before setup was finished. Use --answers for unattended setup.");
  }

  try {
    const roles = await ask(
      "What does your product do? 1) Authorize access  2) Serve data  3) App client. Enter one or more numbers, separated by commas:",
      (answer) => rolesOf(answer.split(",").map((part) => CORE_ROLES[Number(part.trim()) - 1] ?? part.trim()))
    );
    const topology = await ask(
      "Are the authorization and resource servers separate or co-located? [separate/co-located/Return]",
      (value) => nullableChoice("Deployment topology", value || null, TOPOLOGIES)
    );
    const separateAuthorizationBroker = await ask(
      "Does a separate authorization broker show the consent page? [yes/no/Return]",
      yesOrNo
    );
    const hostedAppService = await ask("Is the app provided through a hosted service? [yes/no/Return]", yesOrNo);
    const deployment = await ask("Is this a test or production deployment? [test/production/Return]", (value) =>
      nullableChoice("Deployment", value || null, DEPLOYMENTS)
    );
    const capabilities: Partial<Record<GuidedItem, boolean | null>> = {};
    for (const [item, capability] of GUIDED_ITEMS) {
      if (supportsRole(capability.roles, roles)) {
        const citations = capability.citations.map(({ line, quote }) => `Core ${line}: “${quote}”`).join("\n");
        // biome-ignore lint/performance/noAwaitInLoops: A person answers the displayed questions one at a time.
        capabilities[item] = await ask(`\n${citations}\n${capability.question} [yes/no/Return]`, (value) => {
          const answer = yesOrNo(value);
          if (item === "separated-topology" && topology && answer !== null && answer !== (topology === "separate")) {
            throw new GuidedStartError("That conflicts with the selected topology. Use its answer or press Return.");
          }
          return answer;
        });
      }
    }
    return answersOf({ roles, topology, separateAuthorizationBroker, hostedAppService, deployment, capabilities });
  } finally {
    reader.close();
  }
}
