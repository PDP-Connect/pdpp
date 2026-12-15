# D3. Product routes for arrangement and owner actions

**Leader.** Complement builds its test state ("blueprints") only through the Matrix client-server API, which the
specification defines. OpenID drives login and consent through the browser.

**What we do.** Where PDPP Core defines no wire interface for an action (submitting a source declaration, adding
records, an owner ending or narrowing a grant), the product names its own route in `parameters.routes`. The suite
sends the request itself, but the route's response decides nothing: the suite reads the result back through Core
(introspection, record reads, discovery) before any case relies on it.

**Why.** Core leaves these owner and operator actions to the product. Without a route the only option would be a page
task for each, which some products do not have (command-line and agent-tool products).
