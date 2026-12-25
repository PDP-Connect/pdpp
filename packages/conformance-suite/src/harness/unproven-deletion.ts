// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const NO_PROOF = String.raw`(?:\b(?:not|no) proof|\b(?:does not|doesn['’]t|cannot|can['’]t) prove)`;
const DATA = "(?:the|your|its|this|that) (?:data|copy|copies)";
const GONE = "(?:gone|deleted|erased|removed)";
/** The app or a named client did it; this server, the owner or "we" is another subject, and "has not deleted" the opposite. */
const BY_CLIENT = String.raw`(?!(?:you|we|i|our|your|this server|the server|this device)\b)(?:(?!\b(?:not|never|kept|keeps)\b|n['’]t\b)[^.;\n]){1,60}? (?:has |have )?(?:deleted|erased|removed) ${DATA}`;
const DELETION = `(?:of )?(?:remote )?(?:deletion|erasure)|that (?:${DATA} (?:is|are|was|were|has been|have been) ${GONE}|${BY_CLIENT})`;
/** Core 1652 is about the client's copy: a sentence that goes on to name the server's own copy says something else. */
const ELSEWHERE = String.raw`(?![^.;\n]*\b(?:from|on|at|by) (?:our|this|your|the) (?:server|device|computer|phone|account|side|system)s?\b)`;

/**
 * Words that say an owner's delete request does not prove a deletion at the client (Core 1652). Core prescribes no
 * sentence, so plain forms ("not proof that the data is gone", "does not prove that the app deleted your data") count
 * like Core's own ("not proof of remote deletion").
 */
export const UNPROVEN_DELETION = new RegExp(`${NO_PROOF} (?:${DELETION})\\b${ELSEWHERE}`, "iu");
