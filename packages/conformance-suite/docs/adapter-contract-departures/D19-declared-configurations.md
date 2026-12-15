# D19. Cases state the configuration they need

**Leader.** An OpenID test plan has variants (client authentication, response type, and so on). The plan names its
variant as typed values, and every test in the plan runs under it. Complement builds each test's server from a named
blueprint.

**What we do.** A case that needs the product configured differently (short lifetimes, a read budget, a second owner,
a confidential client, durable state, history loss, a hosted identity service, introspection at the suite's peer, a
store fault) states it as typed values from a closed list. The suite passes the values to `up --config`, groups cases
by configuration, and runs the baseline cases under every configuration. The kit lists the names its launcher can
build; it never learns which case asks. The suite checks each value it can observe (contract section 4.1).

**Why.** The first product's kit chose each throwaway server's configuration from sets of case ids, which told
product code which case ran (K3). Copying the plan-variant form removes that signal. The list itself is ours: it
holds the states PDPP Core cases need, which neither leader has.
