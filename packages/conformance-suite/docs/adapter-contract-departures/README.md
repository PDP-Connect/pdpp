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

Not departures, although they look new:

- The size of the slot list. The contract copies the CDI TCK's form (a closed, versioned list), not its size.
- Run-scoped `prepare` and `release` copy Complement's image build before per-test containers.
- The read-back rule copies OpenID, where the suite observes every result itself.
- The awaited tester step copies Inferno's wait state and its 300-second default; the signed signal is stricter than
  both Inferno and OpenID, which rely on the tester's suite account.
- Peer registrations with redirect URIs copy the OpenID plan configuration's client entries.
- `notOffered` and required actions per role use the suite's existing words (`not-run`, `incomplete`), after
  Kubernetes: a claim cannot skip a required test.
- Capability items each cite a Core line, as ISO 9646 PICS items derive from the standard.
