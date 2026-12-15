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

Not departures, although they look new:

- The size of the slot list. The contract copies the CDI TCK's form (a closed, versioned list), not its size.
- Run-scoped `prepare` and `release` copy Complement's image build before per-test containers.
- The read-back rule copies OpenID, where the suite observes every result itself.
- The awaited tester step copies Inferno's wait state and its 300-second default (the signature is D16).
- Peer registrations with redirect URIs copy the OpenID plan configuration's client entries.
- `notOffered` and required actions per role use the suite's existing words (`not-run`, `incomplete`), after
  Kubernetes: a claim cannot skip a required test.
- Capability items each cite a Core line, as ISO 9646 PICS items derive from the standard. Checking the answers is D10.
