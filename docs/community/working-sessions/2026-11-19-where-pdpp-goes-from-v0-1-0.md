# Where PDPP goes from v0.1.0

19 November 2026

Agenda: actions from the last call, technical updates and questions, use cases,
and general business

These notes summarize the discussion. They do not change the draft specification.

## Summary

The call used a new standard agenda, so that open work carries from one call
to the next as a rolling list. It reviewed the actions from the last call, then
discussed API keys and their alternatives, trust frameworks and trust
registries, where data connectors sit next to the protocol, schemas,
verifiable credentials, and pagination. Two items were added to the rolling
agenda: where data connectors start and finish, and a work stream on schemas.

## Discussion

### Actions from the last call

The call reviewed two scoping exercises:

- Trust over IP: an initial analysis found no conflict with PDPP. Data still
  moves over OAuth. The steps between an application and a server could be
  carried over Trust over IP, but they already work over OAuth, so that needs
  a use case first. The Trust Registry Query Protocol (TRQP) is a possible
  future binding.
- W3C Linked Web Storage (LWS), the work that grew out of the Solid
  community: the scoping went smoothly. It found that LWS does not handle
  granular permissions itself, and PDPP does not depend on a storage model,
  so the two fit together.

### API keys, OAuth and ZCAPs

API keys are risky. They are bearer tokens, they often unlock a whole account,
and they leak. A participant said OAuth with client IDs is probably a better
fit for PDPP: the client secret is not sent with every request to the resource
server, tokens rotate, and DPoP makes a leak harder still.

Authorization capabilities (ZCAPs), which LWS uses, let a holder delegate
narrower access, such as read-only access, without the origin server taking
part. ZCAPs look promising, but the specification is at version 0.4 and is not
finished, so it may be too early for PDPP. The call suggested reaching out to
the ZCAP community, in the same way that members already follow Trust over IP.

### Trust frameworks and trust registries

The call asked whether PDPP should be more opinionated about trust frameworks.
Points raised:

- What matters is not whether a client is an AI agent. It is whether the
  client is software on the user's own machine or a service in the cloud.
- A platform cannot tell which software on a user's machine to trust, and
  client software cannot keep secret keys safe. Trust frameworks matter for
  cloud services, where the data holder can see who is asking.
- A participant described a trust registry that data holders are starting to
  use to check third parties. It works in both directions, and will be
  extended to set up secure connections between identified parties.
- Risk also lies with whoever operates the resource server. The call asked
  whether the standard should point to a trust registry for those operators
  too.

### Data connectors and the protocol

Some sites block people from collecting their own data, and connectors are
being adjusted to cope. This raised a question: are self-scraping connectors
the end state for PDPP, a workaround until platforms support portability, or
one option next to platform APIs? Points raised:

- Self-scraping is a workaround for now. There is a spectrum from platform
  APIs, through connectors that register for the person's own API access, to
  scraping page by page. Platform-supported routes are stronger in the long
  term.
- The protocol already supports both routes. Connectors are thin and
  replaceable, and the protocol is about what the data is, not how it is
  collected.
- Connectors and the protocol need a clear boundary. Replacing a connector
  should not need a change to the protocol.

The call discussed whether the protocol should define what makes a connector
acceptable, and whether a registry could list connectors that live in many
places, instead of keeping them all in one repository. Companies that build
their own connectors may not want to publish them, because the code can reveal
details of internal systems.

### Schemas

Connectors and schemas are closely tied today, and a grant needs a schema to
give granular permission. Connectors can live anywhere, but the protocol needs
some concept of schemas. A participant suggested that schemas belong on the
protocol side, so that one schema, for example for a photo album, works across
providers.

A mislabelled schema could mislead a user who approves a grant, for example by
describing a home address only as general personal details.

Points raised:

- JSON is extensible, so providers can add their own fields. Schema
  inheritance could let a general type, such as a photo, cover
  provider-specific types.
- Schemas group by type of object, not by provider. One provider can produce
  several types of object.
- Defining schemas for all data would "boil the ocean". Define them as needed,
  and ask contributors to submit their schemas even when they keep their
  connectors elsewhere.
- A connector builder said predefined schemas would be harder at first,
  because providers store the same kind of data in different ways.
- A first, practical step is to move schemas out of the data connectors
  repository.
- If PDPP becomes more opinionated about schemas, that needs a governance
  framework.

### PDPP, verifiable credentials and use cases

The call discussed how PDPP relates to verifiable credentials. A participant
said they are nearly unrelated. The issuer of a verifiable credential does not
learn where the credential is used, and verifiable credentials need special
cryptography. In data portability, the data holder knows where it sends the
data, and no special cryptography is needed. The participant saw proving the
right to access data with a credential, and then moving the data with PDPP, as
separate steps with no need yet to link them.

Some government use cases sit between the two. In one, a ministry needs to
check a child's vaccination record that another ministry holds, not copy it.
In another, payment data moves to a credit bureau to build an alternative
credit score, and lenders receive only the resulting rating. A participant
noted that the purpose stated on the grant matters in this pattern, because
the data moves for one purpose and is not kept, but that this does not need to
be built into PDPP.

Another use case raised: cities and companies that want to offer people AI
agents without running those agents themselves. The agent would run in a
personal server or other separate environment, with access to the person's
data.

### Pagination

A participant suggested using link relations for pagination cursors. That
would be slightly easier for clients and more flexible for servers.
Participants can open pull requests directly.

## Decisions

None formally taken.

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
