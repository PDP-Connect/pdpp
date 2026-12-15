# D9. Driver output never decides a verdict

**Leader.** WPT testdriver commands are trusted harness actions: the vendor implements them, and the test relies on what
they do.

**What we do.** A kit's command driver and its `appRead` and `appHeld` routes may report what the product shows or holds,
but that output is `judged:maker` and in no pass count. A pass about what an app shows needs a page capture the suite
took; a pass about what an app did on the wire needs the suite peer's log. The same applies to the route form.

**Why.** WPT's commands drive a browser the test then observes; here the driver would report the very thing under
test. OpenID's relying-party tests never trust what the relying party says about itself, and we follow them.
