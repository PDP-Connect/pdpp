// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the suite reads from one declaration retrieval trace (adapter contract section 4.13): whether it is a trace the
// suite can check at all, and which credential it sends that Core 942 does not allow. The verdicts stay with the cases.

import { stop } from "./case-stop.ts";
import type { DeclarationFetchAttempt, DeclarationFetchScenario, DeclarationFetchTrace } from "./selection-fixture.ts";

const DIGEST = /^[0-9a-f]{64}$/u;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const isDigest = (value: unknown): value is string => typeof value === "string" && DIGEST.test(value);
/** A time the kit did not give orders nothing; the case reads it as a trace it cannot check, not as a broken one. */
const time = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);

function attemptOf(value: unknown): DeclarationFetchAttempt | undefined {
  if (!isObject(value)) return;
  const { challenged, connection, credentialHeaders, credentialSha256, hop, issuedTokenSha256, remoteSchemaRetrieved, url, validation } = value;
  if (typeof url !== "string" || !URL.canParse(url) || typeof hop !== "number" || !Number.isInteger(hop) || hop < 0) return;
  if (!isStrings(credentialHeaders) || typeof remoteSchemaRetrieved !== "boolean") return;
  if (challenged !== undefined && typeof challenged !== "boolean") return;
  if (credentialSha256 !== undefined && !isDigest(credentialSha256)) return;
  if (issuedTokenSha256 !== undefined && !(Array.isArray(issuedTokenSha256) && issuedTokenSha256.every(isDigest))) return;
  if (connection !== undefined && !(isObject(connection) && typeof connection.address === "string")) return;
  if (validation !== undefined && !(isObject(validation) && isStrings(validation.allowed) && isStrings(validation.resolved))) return;
  return {
    credentialHeaders,
    hop,
    remoteSchemaRetrieved,
    url,
    ...(challenged !== undefined && { challenged }),
    ...(credentialSha256 !== undefined && { credentialSha256 }),
    ...(issuedTokenSha256 !== undefined && { issuedTokenSha256: issuedTokenSha256 as string[] }),
    ...(isObject(connection) && { connection: { address: connection.address as string, at: time(connection.at) } }),
    ...(isObject(validation) && {
      validation: { allowed: validation.allowed as string[], at: time(validation.at), resolved: validation.resolved as string[] },
    }),
  };
}

/** One trace as `launcher fault declaration-fetch` prints it. Anything else stops the case: it is not the control. */
export function parseDeclarationFetchTrace(stdout: string): DeclarationFetchTrace {
  const broken = (what: string): never => {
    throw stop.control("launcher.fault.declaration-fetch", `The launcher's \`fault declaration-fetch\` ${what} (adapter contract section 4.13)`);
  };
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return broken("printed something other than one JSON object");
  }
  if (!isObject(value) || !Array.isArray(value.attempts) || (value.outcome !== "accepted" && value.outcome !== "rejected")) {
    return broken('printed no `attempts` list with an `outcome` of "accepted" or "rejected"');
  }
  const attempts = value.attempts.map((item) => attemptOf(item) ?? broken("printed an attempt that does not have the form of a trace"));
  return { attempts, outcome: value.outcome, ...(typeof value.refusal === "string" && { refusal: value.refusal }) };
}

export interface AmbientCredential {
  readonly hop: number;
  /** The names of what was sent. */
  readonly sent: string;
  readonly why: string;
}

/**
 * Core 942 retrieves a declaration "without ambient credentials". The first credential this trace sends that it does not
 * show being issued to this same retrieval: by an earlier attempt, itself sent with no credential, to the declared
 * pointer's host, and then sent only to the server that had asked for it. What the trace does not show is ambient.
 */
export function ambientCredential({ attempts }: DeclarationFetchTrace): AmbientCredential | undefined {
  const origin = ({ url }: DeclarationFetchAttempt) => new URL(url).origin;
  const pointerHost = attempts[0] && new URL(attempts[0].url).host;
  for (const [index, attempt] of attempts.entries()) {
    const { credentialHeaders, credentialSha256, hop } = attempt;
    const offence = (why: string) => ({ hop, sent: credentialHeaders.join(", "), why });
    if (credentialHeaders.length === 0) continue;
    if (credentialHeaders.some((name) => name.toLowerCase() !== "authorization")) {
      return offence("only a token issued to this retrieval may be sent");
    }
    const earlier = attempts.slice(0, index);
    const issued = earlier.findIndex(
      (before) =>
        credentialSha256 !== undefined &&
        before.issuedTokenSha256?.includes(credentialSha256) === true &&
        before.credentialHeaders.length === 0 &&
        before.connection !== undefined &&
        new URL(before.url).protocol === "https:" &&
        new URL(before.url).host === pointerHost
    );
    if (issued < 0) {
      return offence("the trace does not show it issued to this retrieval by an uncredentialed request to the pointer's host");
    }
    const asker = earlier.slice(0, issued).findLast((before) => before.challenged === true);
    if (!asker || origin(asker) !== origin(attempt)) {
      return offence("the server it was sent to had not asked for it");
    }
  }
  return undefined;
}

/** Why the suite cannot check this trace, or undefined. A trace with a gap never passes; what it does show still fails. */
export function traceGap(scenario: DeclarationFetchScenario, { attempts, outcome, refusal }: DeclarationFetchTrace): string | undefined {
  const where = `The ${scenario} trace`;
  if (attempts[0]?.hop !== 0 || attempts.some(({ hop }, i) => i > 0 && hop > (attempts[i - 1]?.hop ?? 0) + 1)) {
    return `${where} is missing a hop: it starts at the declared pointer (hop 0) and follows each redirect in turn.`;
  }
  let previous = Number.NEGATIVE_INFINITY;
  for (const { connection, validation, hop } of attempts) {
    if (!connection) continue;
    if (validation && !(validation.at < connection.at || validation.at > connection.at)) {
      return `${where} gives no time order between the check and the connection on hop ${hop}.`;
    }
    if (validation && (!Number.isFinite(connection.at) || validation.at === previous)) {
      return `${where} gives no time order between the check on hop ${hop} and the connection before it.`;
    }
    previous = connection.at;
  }
  if (outcome === "rejected" && !refusal?.trim()) {
    return `${where} refuses the retrieval and gives no reason.`;
  }
  if (!attempts[0].connection) {
    return `${where} shows no connection to the declared pointer.`;
  }
  if (scenario === "accepted-pointer") {
    if (outcome !== "accepted") {
      return "The control pointer was not accepted, so a refusal elsewhere cannot be attributed.";
    }
    if (!attempts.some(({ hop, connection }) => hop > 0 && connection)) {
      return `${where} is missing a hop: it shows no redirect followed inside the policy.`;
    }
  }
  if (scenario === "redirect-outside-policy" && !attempts.some(({ hop }) => hop > 0)) {
    return `${where} is missing a hop: it shows no redirect.`;
  }
  return undefined;
}
