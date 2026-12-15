# D3. Product routes for arrangement and owner actions

**Leader.** Complement builds its test state ("blueprints") only through the Matrix client-server API, which the
specification defines. OpenID drives login and consent through the browser.

**What we do.** Where PDPP Core defines no wire interface for an action (submitting a source declaration, adding
records, an owner ending or narrowing a grant), the product names its own route in `parameters.routes`, from a closed
list. Every route URL starts with `{as}`, `{rs}` or `{app}`: the origins the suite checked at intake. The suite sends the
request itself, and the route's response decides nothing: the suite reads the result back through Core before any case
relies on it, and checks every Core id a route returns before use. Owner review has no route; consent and anything the
owner reads are always page tasks, as in OpenID.

**Why.** Core leaves these owner and operator actions to the product. Without a route the only option would be a page
task for each, which command-line and agent-tool products do not have.
