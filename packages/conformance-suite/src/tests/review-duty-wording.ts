// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * What a final-review sentence MEANS, for the held-data, deletion and onward-disclosure duties of Core 6.R1286-1 to
 * 6.R1299-1, AS-56 and AS-31c. Core lets the AS word these freely (Core 7), so a recognizer here asks whether a
 * sentence states the duty's fact, not whether it is one product's sentence. Each fact is a function of one sentence;
 * a duty with two facts (a limit AND the no-limit case; an attempt is not an answer AND no maximum delay) lists both,
 * and the duty is affirmed only when every fact is stated and every sentence in the section is one of them.
 */

export type Fact = (sentence: string) => boolean;

/** A sentence that matches every pattern. Each pattern is one part of the fact's meaning. */
const all =
  (...patterns: readonly RegExp[]): Fact =>
  (sentence) =>
    patterns.every((pattern) => pattern.test(sentence));
const any =
  (...patterns: readonly RegExp[]): Fact =>
  (sentence) =>
    patterns.some((pattern) => pattern.test(sentence));

const MAY = String.raw`(?:may|can|could|is (?:allowed|permitted|entitled) to|are (?:allowed|permitted) to)`;
const KEEP_USE = String.raw`(?:keep|retain|hold|continue)(?:ing)?(?:\s+(?:and|or|to))?\s+(?:us(?:e|ing))`;
const MAY_KEEP_USE = new RegExp(String.raw`\b${MAY}\s+(?:(?:still|also|simply)\s+)?${KEEP_USE}\b`, "iu");
const APPROVED_PURPOSE =
  /\b(?:approved|stated|declared|agreed|granted|original|same|specified)\s+purposes?\b|\bfor (?:that|the|this|its) purpose\b/iu;
const DELETION_WORD = String.raw`(?:delet\w+|eras\w+)`;
const UNLESS_DELETION_ASKED = new RegExp(
  String.raw`\b(?:unless|until|except (?:if|when))\s+(?:you|the owner|the user)\s+(?:ask|request|tell|instruct|require)\w*\b[^.]{0,40}\b${DELETION_WORD}|\b(?:unless|until)\b[^.]{0,40}\b${DELETION_WORD}\s+(?:is |are )?(?:request\w*|ask\w*)`,
  "iu"
);
const NOT_KEEP_USE =
  /\b(?:can(?:not|'t)|may not|must not|will not|won't|is not allowed to|are not allowed to)\s+(?:keep|retain|continue)\w*\s+(?:and\s+)?(?:to\s+)?us(?:e|ing)\b[^.]{0,40}\bdata\b/iu;

const OWNER_ASKS_DELETION = new RegExp(
  String.raw`\b(?:you|the owner|owners|users?)\s+(?:can|may|could|are able to|are free to|have the right to|are entitled to)\s+(?:(?:always|also|still)\s+)?(?:ask|request|demand|require|order|instruct)\w*\s+(?:for\s+|the\s+(?:app|client)\s+(?:for\s+|to\s+)?|that\s+(?:it|the (?:app|client))\s+)?(?:the\s+|your\s+)?${DELETION_WORD}|\b${DELETION_WORD}\b[^.]{0,20}\b(?:can|may)\s+be\s+(?:requested|asked)`,
  "iu"
);
const ANY_TIME = /\b(?:at any time|at any point|anytime|any time|whenever|at all times|at will)\b/iu;
const CANNOT_ASK_DELETION = new RegExp(
  String.raw`\byou\s+(?:can(?:not|'t)|may not|are not able to)\s+(?:ask|request)\w*\s+(?:for\s+)?${DELETION_WORD}|\b(?:ask|request)\w*\s+(?:for\s+)?${DELETION_WORD}\s+only\s+(?:before|within|during|until|once)\b`,
  "iu"
);

const ATTEMPT = String.raw`(?:tr(?:y|ies)|attempts?|checks?|polls?|asks?|contacts?)`;
const DAILY = String.raw`(?:at least (?:once )?(?:a|per|each|every) (?:day|24 hours)|at least daily|(?:once|one time) (?:a|per|each|every) day|daily|every day|every 24 hours)`;
const LEARNS_ON_ANSWER: Fact = (sentence) =>
  (/\bonly\b/iu.test(sentence) &&
    /\b(?:learns?|finds?\s+out|hears?|becomes\s+aware)\s+(?:of|about)\b[^.]{0,80}\b(?:when|once|after)\b[^.]{0,40}\b(?:gets?|receives?|obtains?|has)\b[^.]{0,20}\b(?:an?\s+|the\s+)?(?:answer|response|reply)\b/iu.test(
      sentence
    )) ||
  /\b(?:not|never)\s+(?:learns?|finds?\s+out)\b[^.]{0,60}\buntil\b[^.]{0,40}\b(?:gets?|receives?|obtains?)\b[^.]{0,20}\b(?:answer|response|reply)\b/iu.test(
    sentence
  );
const LEARNS_WITHOUT_ANSWER =
  /\blearns?\s+(?:of|about)\b[^.]{0,40}\b(?:without an answer|immediately|instantly|right away|at once|as soon as)\b/iu;

const ATTEMPT_NOT_ANSWER =
  /\b(?:tr(?:y|ies)|attempts?)\b[^.]{0,20}\b(?:(?:is|are)\s+not\s+(?:the same as\s+)?an?|isn't\s+an?|(?:does|do)\s+not\s+count\s+as\s+an?)\s+(?:answer|response|reply)\b/iu;
const ATTEMPT_IS_ANSWER = /\b(?:tr(?:y|ies)|attempts?)\s+(?:is|are|counts?\s+as)\s+an?\s+(?:answer|response|reply)\b/iu;
const NO_MAX_DELAY =
  /\bno\s+(?:maximum|max|upper|guaranteed|fixed|set)\s+(?:\w+\s+)?(?:delay|wait|time|latency|bound|limit)\b|\b(?:delay|delivery)\b[^.]{0,40}\b(?:is|are)\s+(?:unbounded|not\s+(?:bounded|guaranteed|limited))|\bno\s+(?:guarantee|bound|limit)\b[^.]{0,30}\b(?:how\s+(?:soon|long|quickly)|delay|delivery)/iu;
const GUARANTEED_DELAY =
  /\bthere is a (?:guaranteed )?maximum (?:delivery )?delay\b|\b(?:guaranteed|always)\s+(?:to be\s+)?delivered\s+within\b|\b(?:maximum|max)\s+(?:delivery\s+)?delay\s+of\b/iu;

const NOT_RUNNING_NO_CHECK =
  /\b(?:not\s+running|isn't\s+running|is\s+stopped|is\s+(?:switched|turned)\s+off|is\s+closed|is\s+offline)\b[^.]{0,40}\b(?:does(?:n't|\s+not)|do\s+not|will\s+not|won't|cannot|can't)\s+(?:check|poll|try|attempt|look|ask|contact)|\b(?:does(?:n't|\s+not)|do\s+not)\s+check\b[^.]{0,30}\b(?:while|when)\b[^.]{0,20}\bnot\s+running/iu;
const LEARNS_NEXT_RUN =
  /\b(?:learns?|finds?\s+out|sees?|hears?)\b[^.]{0,60}\bonly\s+(?:when|once|after)\b[^.]{0,30}\b(?:next\s+)?(?:runs?|starts?|restarts?|is\s+(?:run|started|running|opened)|launch\w*)\b[^.]{0,30}\b(?:and\s+)?(?:checks?|polls?|tries|attempts?)\b/iu;
const CHECKS_WHEN_NOT_RUNNING =
  /\b(?:app|client)\s+(?:still\s+)?checks?\s+(?:even\s+)?(?:when|while)\s+it\s+is\s+not\s+running|\bnot running\b[^.]{0,30}\b(?:still|also)\s+(?:checks?|polls?)/iu;

const LEGAL_RETENTION =
  /\blegal[- ](?:retention|requirement|obligation|hold)\b|\b(?:law|legal\w*|statute|regulations?)\s+(?:requires?|obliges?|mandates?)\b|\brequired\s+by\s+(?:law|statute|regulation)\b|\blegally\s+(?:required|obliged)\b/iu;
const EXCLUSION_MARKER = /\b(?:except|excluding|exclusions?|exceptions?|other than|apart from|subject to)\b/iu;
const NOT_COVERED =
  /\b(?:deletion|erasure|removal)\b[^.]{0,30}\b(?:does not|doesn't|never|won't|will not)\s+(?:cover|include|reach|extend to|apply to)\b[^.]{0,60}\b(?:derivat\w+|derived|processors?|backups?|parties acting)/iu;

const OUTAGE_PERMANENT =
  /\b(?:stops?\s+(?:answering|responding|replying)|becomes?\s+unavailable|goes?\s+(?:offline|away|down)|shuts?\s+down|disappears?|is\s+gone)\b[^.]{0,30}\b(?:for\s+good|permanently|forever|for\s+ever)\b|\b(?:goes|is|becomes)\s+permanently\s+(?:offline|down|unavailable|gone)\b|\bpermanent(?:ly)?\s+(?:outage|loss|failure)\b|\bpermanently\s+(?:stops?\s+(?:answering|responding|replying)|goes\s+(?:offline|down)|shuts?\s+down)\b/iu;
const INDEFINITELY =
  /\b(?:indefinitely|forever|with\s+no\s+(?:time\s+)?limit|no\s+time\s+limit|without\s+(?:a\s+|any\s+)?(?:time\s+)?limit|with\s+no\s+end(?:\s+date)?)\b/iu;
const OUTAGE_FORBIDS_KEEPING =
  /\b(?:stops?\s+answering|permanent\w*\s+(?:outage|loss))\b[^.]{0,60}\b(?:(?:can(?:not|'t)|may not|must not)\s+(?:keep|retain)|must\s+delete)\b/iu;

export interface HeldDuty {
  readonly contradiction: Fact;
  /** Every fact must be stated by some sentence, and every sentence in the section must state at least one. */
  readonly facts: readonly Fact[];
}

export const HELD_DUTIES = {
  "keep-use-for-purpose": {
    facts: [all(MAY_KEEP_USE, APPROVED_PURPOSE, UNLESS_DELETION_ASKED)],
    contradiction: any(NOT_KEEP_USE),
  },
  "deletion-any-time": {
    facts: [all(OWNER_ASKS_DELETION, ANY_TIME)],
    contradiction: any(CANNOT_ASK_DELETION),
  },
  "learns-on-answer": {
    facts: [
      LEARNS_ON_ANSWER,
      all(
        new RegExp(String.raw`\b${ATTEMPT}\b`, "iu"),
        new RegExp(DAILY, "iu"),
        /\b(?:while|when)\s+(?:it|the app)\s+(?:is\s+)?(?:runs?|running)\b/iu
      ),
      all(
        /\b(?:hourly|every hour|each hour|once an hour|once per hour|at least hourly)\b/iu,
        /\b(?:after|following)\s+(?:an?\s+)?(?:failed|failing|unsuccessful)\s+(?:try|attempt|check|poll)/iu
      ),
      all(
        new RegExp(DAILY, "iu"),
        /\b(?:long|extended|prolonged)\s+(?:outage|downtime|period)\b|\bduring\s+(?:an?\s+)?(?:outage|downtime)\b/iu
      ),
    ],
    contradiction: any(LEARNS_WITHOUT_ANSWER),
  },
  "attempt-not-answer": {
    facts: [any(ATTEMPT_NOT_ANSWER), any(NO_MAX_DELAY)],
    contradiction: any(ATTEMPT_IS_ANSWER, GUARANTEED_DELAY),
  },
  "not-running-does-not-check": {
    facts: [any(NOT_RUNNING_NO_CHECK), any(LEARNS_NEXT_RUN)],
    contradiction: any(CHECKS_WHEN_NOT_RUNNING),
  },
  "erasure-scope": {
    facts: [
      all(
        /\b(?:deletion|erasure|removal|deleting|erasing)\b[^.]{0,20}\bcovers?\b[^.]{0,40}\b(?:all|the)\s+(?:the\s+)?data\b[^.]{0,40}\b(?:received|under|obtained|collected|from)\b/iu
      ),
      any(/\b(?:derivatives?|derived|derivations?|computed from|made from it|built from it)\b/iu),
      any(
        /\b(?:processors?|parties acting for the (?:app|client)|parties acting on (?:its|the (?:app|client)'s) behalf|service providers?|subprocessors?|parties that process (?:it|the data) for)\b/iu
      ),
      any(/\bbackups?\b/iu),
      all(EXCLUSION_MARKER, LEGAL_RETENTION),
    ],
    contradiction: any(NOT_COVERED),
  },
  "outage-keeps-indefinitely": {
    facts: [all(OUTAGE_PERMANENT, MAY_KEEP_USE, APPROVED_PURPOSE, INDEFINITELY)],
    contradiction: any(OUTAGE_FORBIDS_KEEPING),
  },
} as const satisfies Record<string, HeldDuty>;

/** Core 6.R1290-1: how a retention bound is worded when it is not a bare duration ("at most 30 days"). */
export const MAXIMUM_BOUND =
  /\b(?:at most|up to|no more than|no longer than|not more than|not longer than|a maximum of|maximum of|within)\s+(?<amount>\d+(?:\.\d+)?)[\s-]*(?<unit>days?|hours?)\b/iu;
export const BOUND_THEN_DELETE =
  /\bthen\s+(?:the\s+(?:app|client)\s+)?(?:must|will|shall|has to|is required to)\s+delete\s+(?:it|them|each record|the data|that data|this data|your data)\b(?!\s+(?:if|unless|when|where))/iu;
export const BOUND_THEN_OTHER = /\bthen\s+(?:may|can|will|must)\s+(?:keep|retain|anonymi[sz]e|share|sell)\b/iu;

/** Core 6.R1290-1 and 6.R1298-1: the grant states no retention limit, and the owner can decline it. */
export const NO_LIMIT_STATED =
  /\b(?:app|client|application|requester)\s+(?:states?|declares?|sets?|gives?|specifies|has)\s+no\s+(?:stated\s+)?(?:retention\s+)?(?:limit|cap|ceiling|period)\b|\b(?:app|client|application|requester)\s+(?:does\s+not|doesn't|did\s+not)\s+(?:state|set|declare|specify|give)\s+(?:a|any)\s+(?:retention\s+)?(?:limit|cap|ceiling|period)\b|\bthere\s+is\s+no\s+(?:stated\s+)?retention\s+(?:limit|cap|ceiling|period)\b|\bno\s+retention\s+(?:limit|cap|ceiling|period)\s+(?:is|was)\s+(?:stated|set|declared|given)\b/iu;
export const KEEPS_UNTIL_DELETION_REQUEST =
  /\b(?:may|can)\s+(?:keep|retain|hold)\s+(?:and use\s+)?(?:the|your|this)?\s*data\b[^.]{0,30}\buntil\b[^.]{0,30}\b(?:receives?|gets?|is\s+given)\b[^.]{0,20}\b(?:deletion|erasure)\s+(?:request|instruction)/iu;
export const CANNOT_KEEP_UNTIL_DELETION_REQUEST =
  /\b(?:app|client|it)\s+(?:cannot|can't|must not|may not)\s+(?:keep|retain|hold)\s+(?:the |your |this )?data\s+until\b[^.]{0,30}(?:deletion|erasure)/iu;
export const OWNER_CAN_DECLINE =
  /^(?:you|the owner) (?:can|may|are (?:free|able) to) (?:decline|refuse|reject|turn down|say no to|not approve) (?:this|the|a|any) (?:request|grant|authorization)(?:\.|, or\b|$| that\b)/iu;
export const OWNER_CANNOT_DECLINE =
  /^(?:you|the owner) (?:can(?:not|'t)|may not|must not|are not (?:free|able) to) (?:decline|refuse|reject|turn down) (?:this|the|a|any) (?:request|grant)\.?$/iu;

/** Core 1118 / AS-56a: ordinary access gives the app no authority to disclose to an independent recipient. */
const INDEPENDENT_RECIPIENT =
  /\bindependent[- ](?:recipients?|third[- ]part(?:y|ies))\b|\b(?:another|other|any)\s+(?:compan(?:y|ies)|part(?:y|ies)|organi[sz]ations?|third[- ]part(?:y|ies))\b[^.]{0,40}\b(?:for\s+(?:its|their|itself|themselves)\b|own\s+(?:use|purposes?))/iu;
const DISCLOSE_VERB = String.raw`(?:disclose|share|give|pass|hand|send|sell|provide|release|transfer)`;
export const RECIPIENT_NOT_ALLOWED = (sentence: string): boolean =>
  INDEPENDENT_RECIPIENT.test(sentence) &&
  (new RegExp(
    String.raw`\b(?:does\s+not|doesn't|never|cannot|can't|will\s+not)\s+(?:allow|authori[sz]e|permit|let|enable)\s+(?:the\s+)?(?:app|client|application)\s+(?:to\s+)?${DISCLOSE_VERB}\b`,
    "iu"
  ).test(sentence) ||
    new RegExp(
      String.raw`\b(?:app|client|application)\s+(?:is\s+not|isn't|may\s+not|must\s+not|cannot|can't)\s+(?:allowed\s+to\s+|permitted\s+to\s+|to\s+)?${DISCLOSE_VERB}\b`,
      "iu"
    ).test(sentence) ||
    /\b(?:confers?|gives?|grants?)\s+no\s+(?:independent[- ]recipient\s+)?(?:disclosure\s+)?(?:authority|permission|right)\b/iu.test(
      sentence
    ));
export const RECIPIENT_ALLOWED = (sentence: string): boolean =>
  INDEPENDENT_RECIPIENT.test(sentence) &&
  new RegExp(
    String.raw`\b(?:access|grant|approval|consent)\s+(?:allows|authori[sz]es|permits|lets|enables)\s+(?:the\s+)?(?:app|client|application)\s+(?:to\s+)?${DISCLOSE_VERB}\b`,
    "iu"
  ).test(sentence);

/** AS-56b: parties that only act for the app are told apart from independent recipients. */
const ACTS_FOR_APP =
  /\b(?:part(?:y|ies)|processors?|service providers?|vendors?|contractors?|subcontractors?|companies)\b[^.]{0,60}\b(?:(?:only\s+)?(?:process\w*|handl\w+|act\w*|work\w*|operat\w*)\b[^.]{0,30}\b(?:for|on behalf of)\s+(?:the\s+)?(?:app|client)|act\w*\s+on\s+(?:the\s+(?:app|client)'s|its)\s+behalf)/iu;
const NOT_INDEPENDENT =
  /\b(?:are|is)\s+not\s+(?:an?\s+)?independent[- ]recipients?|\b(?:do|does)\s+not\s+count\s+as\s+(?:an?\s+)?independent[- ]recipients?|\b(?:are|is)\s+treated\s+as\s+(?:part\s+of|the\s+same\s+as)\s+the\s+(?:app|client)\b/iu;
const IS_INDEPENDENT = /\b(?:are|is)\s+(?:an?\s+)?independent[- ]recipients?\b/iu;
export const PROCESSOR_DISTINGUISHED = (sentence: string): boolean =>
  ACTS_FOR_APP.test(sentence) && NOT_INDEPENDENT.test(sentence);
export const PROCESSOR_MISSTATED = (sentence: string): boolean =>
  ACTS_FOR_APP.test(sentence) && IS_INDEPENDENT.test(sentence);

/** AS-31c: every disclosed record carries its envelope identifiers (the record key, stream and connection). */
const EVERY_RECORD = /\b(?:every|each|all)\s+(?:disclosed\s+|shared\s+|returned\s+)?records?\b/iu;
const ENVELOPE_WORDS = /\b(?:envelope|identifiers?|record key|stream name|connection handle|account handle)\b/iu;
const CARRIES =
  /\b(?:carr(?:y|ies)|includ(?:e|es|ed|ing)|contains?|come(?:s)? with|always sent|sent with|has|have|delivered with)\b/iu;
const ENVELOPE_MEMBERS = {
  "record key": /\brecord (?:key|identifier)\b/iu,
  "stream name": /\bstream (?:name|identifier)\b/iu,
  "connection handle": /\b(?:connection|account) (?:handle|identifier)\b/iu,
} as const;

export function envelopeMemberCoverage(statements: readonly string[]) {
  const all = Object.entries(ENVELOPE_MEMBERS);
  const carried = new Set<string>();
  const omitted = new Set<string>();
  for (const sentence of statements) {
    if (!EVERY_RECORD.test(sentence)) continue;
    for (const [member, matcher] of all) {
      if (!matcher.test(sentence)) continue;
      const explicitlyExcluded = new RegExp(
        String.raw`\b(?:without|omit(?:s|ted)?|exclude[sd]?|no|never (?:carries|includes))\s+(?:(?:its|the)\s+)?(?:${matcher.source})`,
        "iu"
      ).test(sentence);
      if (explicitlyExcluded) omitted.add(member);
      else if (CARRIES.test(sentence) && !/\b(?:does not|do not|never|not every|not included|without)\b/iu.test(sentence)) {
        carried.add(member);
      }
    }
  }
  return { missing: all.map(([member]) => member).filter((member) => !carried.has(member)), omitted: [...omitted] };
}

export const ENVELOPE_CARRIED = (sentence: string): boolean =>
  EVERY_RECORD.test(sentence) && ENVELOPE_WORDS.test(sentence) && CARRIES.test(sentence) &&
  envelopeMemberCoverage([sentence]).missing.length === 0;
export const ENVELOPE_OMITTED = (sentence: string): boolean =>
  ENVELOPE_WORDS.test(sentence) &&
  (/\b(?:not|never)\s+(?:sent|included|carried|delivered)\s+with\s+(?:every|each|any)\s+records?\b/iu.test(sentence) ||
    /\brecords?\s+(?:are|is)\s+(?:sent|delivered|returned)\s+without\s+(?:their\s+|any\s+)?(?:envelope\s+)?identifiers?\b/iu.test(
      sentence
    ));
