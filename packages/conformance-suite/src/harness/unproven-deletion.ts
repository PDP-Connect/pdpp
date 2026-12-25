// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Words that say an owner's delete request does not prove a deletion (Core 1652). Core prescribes no sentence, so the
 * plain form ("not proof that the data is gone") counts like Core's own ("not proof of remote deletion").
 */
export const UNPROVEN_DELETION =
  /\bnot proof (?:(?:of )?(?:remote )?deletion|that (?:the|your|its|this) (?:data|copy) (?:is|was|has been) (?:gone|deleted|erased))\b/iu;
