# Departures from the leaders

Each page names one place where the [adapter contract](../adapter-contract.md) does not copy the leader it is modelled
on: the leader, what we do, and why. The programme owner approves each departure.

| Id | Page | Leader departed from |
|---|---|---|
| D1 | [Clock slot](./D1-clock.md) | Complement, OpenID, CDI TCK: the product's time is never moved |
| D2 | [Restart slot](./D2-restart.md) | Complement: start may repeat, but no crash, backup or restore |
| D3 | [Product routes for arrangement and owner actions](./D3-product-routes.md) | Complement blueprints: state built only through the standard API |
| D4 | [Credentials from the launcher](./D4-launcher-credentials.md) | OpenID: credentials are fixed in the plan configuration |
| D5 | [Signed statements as attested evidence](./D5-statements.md) | OpenID manual review; ISO 9646 executed test cases |
| D6 | [Hosted runs cannot be Registered yet](./D6-hosted-registered.md) | OpenID: certifies deployed services |
| D7 | [Hosted reports expire](./D7-claim-expiry.md) | OpenID, Kubernetes: certification does not expire by time |

Not departures, although they look new: the command form copies WPT testdriver; run-scoped `prepare` and `release`
copy Complement's image build before per-test containers; the read-back rule copies OpenID, where the suite observes
every result itself; the awaited tester step copies Inferno's wait state and its 300-second default.
