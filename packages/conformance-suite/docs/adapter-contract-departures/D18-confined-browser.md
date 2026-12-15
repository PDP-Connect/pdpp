# D18. The suite's browser is confined

**Leader.** The OpenID conformance suite drives a browser through the tester's or its own automation and does not limit
which origins a product page may load from or send to.

**What we do.** The browser allows only the step's own origins (`{as}`, `{rs}`, `{app}`, `{request}`, the client's
redirect URI and the suite peers) and the `https` origins in `browser.extraOrigins`. It checks every navigation hop,
subresource, form target, fetch, WebSocket, beacon and prefetch. It sends no cookie to an extra origin and blocks a
request to one that carries a known secret. A secret sent off the allowed origins ends the case `error`, and the
result lists the extra origins (C7) (contract section 6.5).

**Why.** Test credentials here are real accounts on the product, often on the team's own machine. A page that posted
them to a third origin and then redirected back would leave no trace in a check of the final URL alone. This is
stricter than the leader, which is why it has a page.
