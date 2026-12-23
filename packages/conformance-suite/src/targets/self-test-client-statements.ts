// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Why no case decides each client record whose catalog method is a signed statement. One reason per record, each naming
// what the suite would have to observe and cannot. A record whose reason stops being true moves bucket.
//
// Three reasons recur because three things recur: the rule is about what the client does outside every exchange the
// suite's peers see (`internal`), about authority a processing profile defines and none is published (`profile`, Core
// 2660 and 2682), or about a party other than the client (`downstream`). The text still names the rule's own object.

const PROFILE = "A registered processing profile defines this; none is published (Core 2660, 2682), so the suite has nothing to hold the client to.";

export const STATEMENT_REASONS: Readonly<Record<string, string>> = {
  "6.L1090-1-sn":
    "The rule forbids sending an agreement or terms identifier as `purpose_code`; the suite can read the code a request carries, but no case lists agreement identifiers to recognise one by.",
  "6.L1090-2":
    "The rule asks for a PDPP purpose when one is semantically adequate; adequacy for the client's real use is a judgement about the use, not a value on the wire.",
  "6.7-4-y":
    "A permission: the client may reject a grant of an unknown source kind. Rejecting or accepting leaves no duty to fail; the duty is not treating it as a known kind (CL-8).",
  "6.8-12b":
    "The defining profile must bind each processing credential to its acquisition grants; the rule binds the profile and the processor, and no profile is published (Core 2660, 2682).",
  "6.8-19":
    "The rule needs a request that asks for a processing permission; the reference client asks for none, and the contract has no action that makes a client ask for one.",
  "6.9-1":
    "The rule is about whether the client trains a model on PDPP input; training happens in the client's own pipeline, which no peer of the suite sees.",
  "6.9-3": `Coverage is established by authenticated bindings under a profile. ${PROFILE}`,
  "6.9-4": "Whether the client trains when it cannot establish coverage is internal to its training pipeline, which no peer sees.",
  "6.9-5":
    "The rule is about what the client passes on to a recipient or subprocessor; the suite plays neither, and the reference client has none.",
  "6.10-1":
    "The rule needs a detail that carries the AI training permission and its purpose description; the reference client sends no such detail.",
  "6.11-21":
    "The rule asks for only the data the client needs; whether a request is more than the purpose needs depends on the client's real purpose, which the suite cannot know.",
  "7.13-1": `A permission: the client may keep held data within surviving-use terms. The duty that governs it is 7.13-2 (CL-19a), a statement-only record. ${PROFILE}`,
  "7-1542-0":
    "A permission describing surviving use for a grant without a processing permission; the duty that bounds it is what the client does with held data, which is internal.",
  "7-1543-1": "A permission to keep data held under that grant alone; it grants a freedom and holds no duty to fail.",
  "7.13-2": `The duty that governs 7.13-1: processing authority stays usable only as its profile permits. ${PROFILE}`,
  "7.14-1b":
    "Conservative time bounds that include clock uncertainty are a property of the client's internal clock handling, which the suite cannot read from a wire exchange.",
  "7.14-2":
    "Counting time spent suspended or powered off needs control of the client's host clock and power state; the contract's clock verb is offered by no reference client yet.",
  "7.14-3":
    "A clock rollback or restored state must not extend a deadline; the suite cannot roll back the client's clock without a clock control the reference client does not offer.",
  "7.14-4": "Refusing use while a deadline is uncertain is internal to the client; the suite sees no request it makes in that state.",
  "7.14-5": "Completing overdue disposal before further use after an interruption needs an interruption the suite can cause and a disposal it can see; neither exists for the reference client.",
  "7.14-6": "Treating disposal as due when a deadline is uncertain is an internal decision; nothing on the wire shows it.",
  "7.L1608-1":
    "Exponential backoff with jitter is judged over many retries across a long interval; the suite's peer sees too few retries in a run to tell jitter from chance.",
  "7.18-3": "Deleting or regenerating a derivative that mixes covered data is an action on the client's own storage, which no peer sees.",
  "7.18-4": "Regeneration removing the old derivative is an action on the client's own storage, which no peer sees.",
  "7-1633-0":
    "Stopping use of covered data on learning of an erasure instruction, including queued and in-flight work, happens inside the client; the suite sees no wire effect of it.",
  "7.18-6": "The stop-use bound after the effective time is measured on the client's internal work queue, which no peer sees.",
  "7.18-7": "Stopping at once when learning late is measured on the client's internal work queue, which no peer sees.",
  "7.18-11": "A restore replaying deletion state before restored data is usable happens inside the client's storage; the suite can neither restore nor read it.",
  "7-1644-0": "Completing a missed deletion before further use needs the client's own storage to be read; no peer sees it.",
  "7.18-13": "Recording a missed deadline is a write to the client's own records, which no peer sees.",
  "7.18-13b": "Not reporting a late deletion as on time is observable only if the client reports; the reference client's report is its own account, which the contract never counts toward a pass.",
  "7-1646-0": "A permission to keep data for a legal obligation; it grants a freedom and holds no duty to fail.",
  "7.18-14": "Not processing legally retained data except as the obligation requires happens inside the client; no peer sees it.",
  "7.18-15": "Recording the scope, basis and end of a legal retention is a write to the client's own records, which no peer sees.",
  "7.18-16": "Not recording an invented end date is a property of the client's own record, which no peer sees.",
  "7.L1648-2":
    "Asking the owner to approve lifecycle recovery happens at the owner's next interaction with the client; the contract has no action that causes it.",
  "7-1650-2": `A permission to exercise already-issued processing authority within a profile's cessation bound. ${PROFILE}`,
  "7.18-21": `The immediate stop requirements are the defining profile's. ${PROFILE}`,
  "7-1658-0": "A permission to let another party hold or process data within the client's authority; it grants a freedom and holds no duty to fail.",
  "7.19-1": "Imposing the grant's purpose and retention on a party acting for the client needs such a party; the suite plays none, and the reference client has none.",
  "7.19-2": "Imposing the held-data duties on a party acting for the client needs such a party; the suite plays none, and the reference client has none.",
  "7.19-3": "The rule is about the training restriction imposed on a party acting for the client; the reference client has no such party.",
  "7.19-4": "Not treating a party's independent use as processing for the client is a classification inside the client; no peer sees it.",
  "7.19-5": "Relaying an erasure instruction to a party acting for the client needs such a party; the reference client has none.",
  "7.19-6": "Relaying deadlines as absolute times needs a party acting for the client; the reference client has none.",
  "7.19-7": "Keeping a record of the parties informed and their confirmations needs such parties; the reference client has none.",
  "7.20-1": "Not disclosing to an independent recipient is observable only at a recipient; the suite plays none, and a client's own account of disclosure never counts toward a pass.",
  "7.20-2": `Valid authority at disclosure is judged under a profile. ${PROFILE}`,
  "7.20-3": "Not inferring disclosure authority from the listed signals is a decision inside the client; no peer sees it.",
  "7.20-4": "Not inferring authority from an erasure or retention exception is a decision inside the client; no peer sees it.",
  "7.20-5": "A permission to disclose to the owner within use terms; it grants a freedom and holds no duty to fail.",
  "7.20-6": "A permission to use parties acting for the client; it grants a freedom and holds no duty to fail.",
  "7.20-8": "Limiting a legal-obligation disclosure to what the obligation requires is observable only at the recipient, which the suite does not play.",
  "7.20-9": "Recording the data, recipient, time and obligation of a disclosure is a write to the client's own records, which no peer sees.",
  "CL-10c": "Reconciling records obtained outside sync sessions is a process across the client's own stored copy and a later read; no case separates it from a sync, and the stored copy is the client's own account.",
  "CL-11b": "Treating a null `last_success_at` as the absence of a timestamp is shown only by what the client displays or concludes, which needs a page capture the suite took.",
  "CL-16e": "Verifying a composed binding's whole chain and trusting the mapping attester needs a composed binding under a profile; none is published (Core 2660, 2682).",
  "CL-17a": "Training only with covering permission and authority is internal to the client's training pipeline, which no peer sees.",
  "CL-17b": "Applying the training rule to derivatives and recipients is internal to the client and its recipients; the suite plays neither.",
  "CL-17c": "Treating the legacy purpose code as no training authority is a decision inside the client's training pipeline; no peer sees it.",
  "CL-19a": `The duty that governs 7.13-1 (as 7.13-2). ${PROFILE}`,
  "CL-19b": "Keeping but not using data held only under a grant that carries a processing permission is internal use; no peer sees it.",
  "CL-24": "Imposing held-data duties on parties acting for the client needs such parties; the reference client has none.",
  "CL-26b": `Exercising already-issued processing authority after effective erasure is bounded by the profile's stop requirements. ${PROFILE}`,
  "S10-record-content-and-automated-agents-1": "Treating records as untrusted data when giving them to an automated agent is a property of the agent hand-off; the reference client has no agent.",
  "S11-data-minimization-1": "Requesting only the data the stated purpose needs is a judgement about the purpose, not a value on the wire.",
};
