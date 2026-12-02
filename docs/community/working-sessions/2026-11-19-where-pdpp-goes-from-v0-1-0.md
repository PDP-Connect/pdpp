# Where PDPP goes from v0.1.0

19 November 2026

Topics covered: API keys, OAuth and ZCAPs, trust frameworks, data connectors,
PDPP and verifiable credentials, and schemas and pagination.

These notes summarize the discussion. They do not change the draft
specification.

## Summary

The call reviewed the actions from the last call. It then covered API keys,
OAuth and ZCAPs, trust frameworks, data connectors, PDPP and verifiable
credentials, and schemas and pagination.

## Discussion

### Actions from the last call

The actions were the Trust over IP analysis and the scoping work with the W3C
Linked Web Storage (LWS) project.

### API keys, OAuth and ZCAPs

API keys are risky bearer tokens. A leaked key often unlocks a whole account.
OAuth or ZCAPs could replace them. ZCAPs look promising but are still early.

The call discussed whether API keys should give way to OAuth or ZCAPs, and
whether ZCAPs are mature enough for PDPP yet.

### Trust frameworks and trust registries

Trust frameworks matter for cloud services. They matter much less for
software that runs on a user's own machine.

### Data connectors and the protocol

Data connectors are a workaround for now. Platform-supported APIs are the
stronger long-term route. Keep a clear boundary between connectors and the
protocol.

The call discussed where the protocol ends and data connectors begin, and
whether self-scraping connectors are an end state or a workaround until
platforms support portability.

### PDPP and verifiable credentials

PDPP and verifiable credentials are different tools for different jobs. Some
government use cases sit between the two.

### Schemas and pagination

The call discussed whether PDPP should be more opinionated about schemas. A
mislabelled schema could mislead a user who approves a grant.

A first step is to move schemas out of the data connectors repository. The
call also suggested using link relations for pagination cursors.

## Decisions

None recorded.

## Open questions

- Where data connectors start and finish.
- Schema governance, starting with moving schemas out of the data connectors
  repository.
- How a trust registry could be reflected in the standard, including for
  resource server operators.

## Next steps

- Add to the rolling agenda: where data connectors start and finish, and a
  work stream on schemas.
- Explore outreach to the ZCAP and LWS community.
- Look at how a trust registry could be reflected in the standard.
- Pull requests on pagination and schemas are welcome.
- Read the specification and comment at
  [pdpp.dev/participate](https://pdpp.dev/participate).

Calls are now monthly, on the third Thursday. The next call is Thursday
17 December 2026, at 4pm PT, time to be confirmed. The
[LF Decentralized Trust meeting calendar](https://www.lfdecentralizedtrust.org/meeting-calendar)
lists the dates.

[Watch the recording](https://www.youtube.com/watch?v=v7bX5M0_NT4).
