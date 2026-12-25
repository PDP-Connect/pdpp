// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

const NO_PROOF = String.raw`(?:\b(?:not|no) proof|\b(?:does not|doesn['’]t|cannot|can['’]t) prove)`;
const DATA = "(?:the|your|its|this|that) (?:data|copy|copies)";
const GONE = "(?:gone|deleted|erased|removed)";
/** The app did it. This server, the owner or "we" is another subject, and "has not deleted" is the opposite. */
const BY_CLIENT = String.raw`(?!(?:you|we|i|(?:our|your|the|this) (?:own )?(?:server|device|owner|system|database)|the owner|owners?)\b)(?:(?!\b(?:not|never|kept|keeps)\b|n['’]t\b)[^.;\n]){1,60}? (?:has |have )?(?:deleted|erased|removed) ${DATA}`;
/** Core 1652 is about the client's copy: "gone from our server" is about another one, "from its servers" is not. Only the words right after count. */
const OWN_COPY = String.raw`(?!,? (?:from|on|at|in|by) (?:our|this|your|the) (?:own )?(?:servers?|devices?|computers?|phones?|accounts?|sides?|systems?|records?|databases?)\b)`;
const NOT_NEEDED = "(?! (?:is|was|will be) (?:not )?(?:needed|required|necessary))";

/**
 * Words that say an owner's delete request does not prove a deletion at the client (Core 1652). Core prescribes no
 * sentence, so plain forms ("not proof that the data is gone", "does not prove that the app deleted your data") count
 * like Core's own ("not proof of remote deletion").
 */
export const UNPROVEN_DELETION = new RegExp(
  `${NO_PROOF} (?:(?:of )?remote (?:deletion|erasure)\\b|that ${BY_CLIENT}\\b|(?:(?:of )?(?:deletion|erasure)|that ${DATA} (?:is|are|was|were|has been|have been) ${GONE})\\b${OWN_COPY})${NOT_NEEDED}`,
  "iu"
);
