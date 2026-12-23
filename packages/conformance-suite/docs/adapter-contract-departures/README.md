# Departures from the leaders

Each page names one place where the [adapter contract](../adapter-contract.md) does not copy the leader it is modelled
on: the leader, what we do, and why. The programme owner approves each departure.

| Id | Page | Leader departed from |
|---|---|---|
| D1 | [Clock slot](./D1-clock.md) | Complement, OpenID, CDI TCK: the product's time is never moved |
| D2 | [Restart, crash, backup and restore done by the suite](./D2-restart.md) | Complement: start may repeat; no crash, backup or restore |
| D3 | [Product routes for arrangement and owner actions](./D3-product-routes.md) | Complement blueprints: state built only through the standard API |
| D4 | [Credentials from the launcher](./D4-launcher-credentials.md) | OpenID: credentials are fixed in the plan configuration |
| D5 | [Signed statements as attested evidence](./D5-statements.md) | ISO 9646 executed test cases; OpenID manual review |
| D6 | [Hosted runs cannot be Registered yet](./D6-hosted-registered.md) | OpenID: certifies deployed services |
| D7 | [Hosted reports expire](./D7-claim-expiry.md) | Withdrawn |
| D8 | [Hosted environment mark](./D8-hosted-mark.md) | OpenID: no check of which environment answered |
| D9 | [Driver output never decides a verdict](./D9-driver-output.md) | WPT testdriver: vendor commands are trusted |
| D10 | [Declaration answers are cited and checked](./D10-declaration-checked.md) | ISO 9646 PICS: the supplier's answer selects tests |
| D11 | [Collection runtime with kit inputs and suite faults](./D11-collection-runtime.md) | none for this slot; nearest is Complement |
| D12 | [Profile procedures are judged on inputs the suite chooses](./D12-procedures.md) | WPT, OpenID: vendor code only drives |
| D13 | [Published documents pinned by digest, with an origin](./D13-published-documents.md) | ISO 9646: a declaration, not a document register |
| D14 | [A client's display is judged from a capture of its own page](./D14-client-display.md) | OpenID RP tests: wire only, manual UI review |
| D15 | [Suite-chosen lifetimes and separable test actors](./D15-lifetimes-and-actors.md) | Complement, OpenID: fixed users, real lifetimes |
| D16 | [The awaited tester signal is signed](./D16-signed-tester-signal.md) | Inferno, OpenID: the tester's suite session |
| D17 | [Kit code the operator runs](./D17-kit-code.md) | Complement: the suite starts the product's image; OpenID runs no vendor code |
| D18 | [The suite's browser is confined](./D18-confined-browser.md) | OpenID: no limit on the origins a page loads from or sends to |
| D19 | [Cases state the configuration they need](./D19-declared-configurations.md) | OpenID plan variants: copied in form; the list is ours |
| D20 | [A result is quoted in one form, with its conditions](./D20-result-form.md) | OpenID, Kubernetes: what a result does not assert lives in certification terms |
| D21 | [A consent decision must be the owner's act](./D21-owner-decision.md) | OpenID: the outcome of the consent page only |

Not departures, although they look new:

- The size of the slot list. The contract copies the CDI TCK's form (a closed, versioned list), not its size.
- Run-scoped `prepare` and `release` copy Complement's image build before per-test containers.
- The read-back rule copies OpenID, where the suite observes every result itself.
- The awaited tester step copies Inferno's wait state and its 300-second default (the signature is D16).
- Peer registrations with redirect URIs copy the OpenID plan configuration's client entries.
- `notOffered` and required actions per role use the suite's existing words (`not-run`, `incomplete`), after
  Kubernetes: a claim cannot skip a required test.
- Capability items each cite a Core line, as ISO 9646 PICS items derive from the standard. Checking the answers is D10.
- Claims do not expire by time (contract H4). OpenID certifications are listed for the version certified and do not
  expire; the implementer must update or revoke one "if any material information changes". The contract carries the
  pins and run date for the same reason.
- The per-case nonce and random case order. We found no leader that requires a test's name to reach the product, or
  that requires a fixed order; OpenID and Complement both run tests as independent units. The nonce is for log
  correlation only.
- The threat split (contract section 2.1) copies OpenID and FIDO: the suite enforces what it can observe, and the
  submitter answers for the rest. The conditions that state the rest in each result are D20.
