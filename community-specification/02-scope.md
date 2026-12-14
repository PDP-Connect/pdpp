# Scope

This Working Group develops the Personal Data Portability Protocol (PDPP): a
protocol by which a person authorizes an application to read a bounded,
purpose-scoped selection of their personal data from a data source, and by
which a resource server enforces that authorization.

The Scope includes the specification of:

1. **The record model:** how personal data is represented as streams of
   records, including record envelopes, record evidence, stream identity,
   primary keys, binary and cross-stream references, and incremental-sync
   metadata.
2. **Source declarations:** how a data source, whether a native provider or a
   source whose data a connector collects, describes its consent, record,
   selection, and query surface, and the conditions under which an
   authorization server accepts a declaration.
3. **Selection requests:** what a client asks a person to approve, carried in
   the OAuth 2.0 Rich Authorization Requests (RFC 9396) envelope, and how a
   request is validated and shown to the person before approval.
4. **Grants:** the consent artifact that results from an approved selection
   request, its lifecycle (including revocation and recovery), and the
   constraints a resource server enforces for a client that holds it.
5. **The resource server interface:** record query, blob fetch, change
   tracking, and the protected resource metadata a resource server publishes.
6. **Extension profiles** of the items above that this Working Group develops,
   such as the PDPP Access Extension and the PDPP MCP Profile.
7. **Conformance requirements** for the items above.

The Scope does not include:

- Connector execution, browser automation, and other mechanics for collecting
  data from a source. Core defines only how collected data is represented. The
  Collection Profile is maintained separately, in the
  [PDP-Connect/data-connectors](https://github.com/PDP-Connect/data-connectors)
  repository.
- Storage engines, user interfaces, deployment topology, and hosted services.
- The reference implementation and other source code in this repository. Code
  is licensed under Apache-2.0 and is not a Specification.
- The PDP-Connect programme governance, membership, and conformance assessment
  described in [`GOVERNANCE.md`](../GOVERNANCE.md).

## Deliverables

- The PDPP Core specification ([`spec-core.md`](../spec-core.md)).
- Extension profiles of Core, currently the PDPP Access Extension
  ([`spec-access-extension.md`](../spec-access-extension.md)) and the PDPP MCP
  Profile ([`spec-mcp-profile.md`](../spec-mcp-profile.md)).
- Informative documents that explain or illustrate these specifications. Each
  root `spec-*.md` file states its status in its header.

Meetings, the mailing list, and other channels are listed under "Participate"
in the repository [`README.md`](../README.md#participate).

Any changes of Scope are not retroactive.
