# D14. A client's display is judged from a capture of its own page

**Leader.** OpenID relying-party tests observe the client on the wire and leave the user interface to manual review.

**What we do.** Records about what a client application shows its user pass only on an `app-show` page capture the
suite's browser takes. The task may only wait for the page to be ready; it cannot type, click or navigate. The suite
checks the final URL and captures the whole page (contract sections 4.9 and 6.5). A client with no page has no such
capture, so its display records stay `not-run`.

**Why.** PDPP Core puts duties on what a client shows its user. A route or driver that reports the display would be the
product's word about itself (D9), and a task that types or clicks before the capture could manufacture what is shown.
