# Conformance test suite and interim technical committee

17 December 2026

Agenda: follow-ups from the last call, the conformance test suite, new in the
repository, use cases for organisations that hold personal data, and the
interim technical committee

These notes summarize the discussion. They do not change the draft
specification.

## Summary

The call started with the follow-ups from the 19 November call. Each now has an
owner and a GitHub issue under the community-call-action label. The call then
introduced a PDPP conformance test suite, now mostly code complete, and three
additions to the repository: licence and policy files for the specification,
notes on the call schedule, and a proposal on use cases for organisations that
hold personal data. The bulk of the hour went to that proposal and to the
question beneath it: how much of a client's obligations can be enforced
technically once data has left the server. The call closed on governance. An
interim technical committee of five members will be named by mid-January, and
nothing merges into the specification until it is in place.

## Discussion

### Follow-ups from the last call

- Schemas (#495): source declarations are defined in the protocol for any data
  source, but today they are registered only in the data-connectors repository.
  That should open up, so that any conformant source can register. Separately,
  how schemas might be inherited, shared or composed is still open.
- ZCAPs (#496): ZCAPs were raised as a narrower alternative to API keys. Linked
  Web Storage is looking at ZCAPs but has not adopted them, so this item is
  outreach and understanding rather than a change.
- Trust registry (#497): the specification says a good deal about trust
  registries but does not say that resource servers need to be on one. A
  proposal on #497 says they should be. The harder question is governance.
  Composability with the Data Transfer Initiative and Trust over IP was raised,
  including the possibility of treating another community's registry as trusted
  for PDPP.
- Pagination (#475, #498): pull request #475 prompted an investigation that
  found three defects in how pagination was defined. #498 was opened to address
  them and is in review.
- RAR metadata (#503): an IETF OAuth draft covers part of what PDPP defines for
  rich authorization requests. The question is whether PDPP can cut that out and
  point to the draft instead.

### Conformance test suite

The conformance test suite is a black-box suite. It checks over 1,100
requirements, organised by role: authorization server, resource server, client
and data source. It produces a report, with a way to attest to requirements
that cannot be checked by a program, such as retention rules for clients. It
ships with adapters for credentials and test data. It is mostly code complete
and not yet merged or deployed to the site.

### Use cases for organisations that hold personal data

Eight use cases were drawn from the state of cybersecurity and the rise of
agentic interactions between organisations. The common thread is an organisation
that is liable for the data it holds, and that needs more than a contract when
that data goes to another party for processing. The proposal is open for
comment (#502).

Standardised data portability exists mainly in finance and healthcare, where
both ends are regulated. Generalising beyond a single domain changes the risk
profile, so requirements may differ by vertical.

### Enforcement once data has left the server

The discussion returned to how far a client's obligations can be enforced
technically once data has left the server. Points raised:

- A participant said that a part of the resource server running in a
  confidential compute environment, and returning only the output of a
  transformation, is probably the only way to guarantee that data is not used
  after a grant is revoked. Trusted execution environments remain expensive and
  hard to work with, though serverless forms would help adoption.
- Cryptographic proofs have seen little adoption in data portability so far,
  while the large cloud providers continue to invest in confidential compute
  infrastructure. There is no clear winner.
- Ahead of those technical guarantees, a partner organisation that passes the
  conformance tests, and potentially an audit, could itself make an interaction
  trustworthy enough for certain industries.
- The specification should avoid a bet on any one technology. It should care
  about what the promises are and how fulfilment can be checked, with profiles
  layered over the core for trusted execution environments, cryptographic
  approaches, and so on.
- An external participant described work on transfers where the holder is
  required by regulation to share and does not want to. The approach is to
  collect the proofs that the applicable law requires, in a form the holder can
  verify without trusting the intermediary, so the holder has no excuse to go
  back to the data owner. The draft envelope change to the specification, which
  binds signatures and other evidence to a grant, was noted as close to this
  need. A profile over the core would define the precise proof types.

## Decisions

- Pagination: the cursor model stays. #498 is the route to close the three
  defects found in review. It waits on the interim technical committee before
  merging.
- No changes merge into the specification until the interim technical committee
  is named.
- Follow-ups from each call are filed as GitHub issues under the
  community-call-action label, so the community can track and comment on them
  between calls.

## Open questions

- How a trust registry for resource servers would be governed: what the registry
  is, who governs it, and what the rules are.
- How a client's duties can be enforced technically once data has left the
  server, and how far that belongs in the protocol at all.
- Whether PDPP can point to the IETF draft on rich authorization request
  metadata rather than defining its own.
- How schemas can be inherited, shared or composed within PDP-Connect.
- Whether source declarations can be registered outside the data-connectors
  repository.

## Next steps

- Name the interim technical committee by mid-January, with its criteria and
  affiliations published.
- Merge and deploy the conformance test suite.
- Follow up on trust registry governance for resource servers (#497).
- Assess whether PDPP can reuse the IETF rich authorization request metadata
  draft, or route the question to the right party (#503).
- Continue the use cases and requirements proposal, which is open for comment
  (#502).
- Reach out to the Linked Web Storage community on ZCAPs (#496).
- Continue the work on schemas and source declarations (#495).
- File the follow-ups from this call as issues under the community-call-action
  label.
- Follow up on a possible guest presentation for the January call.

Calls are monthly, on the third Thursday. The next call is Thursday 21 January
2027, with the time to be confirmed. The
[LF Decentralized Trust meeting calendar](https://www.lfdecentralizedtrust.org/meeting-calendar)
lists the dates.

Comments on the use cases proposal (#502) are welcome in the meantime. Read the
specification and comment at
[pdpp.dev/participate](https://pdpp.dev/participate).

The [recording of the call](https://www.youtube.com/watch?v=VT8PwaiZbGA) is on
the LF Decentralized Trust YouTube channel.
