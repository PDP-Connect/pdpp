# D11. Collection runtime with kit inputs and suite faults

**Leader.** No conformance suite we copy tests a data collection runtime. The nearest leader is Matrix Complement:
tests run against a real image the suite starts, with inputs the test writes.

**What we do.** A collection runtime's kit gives, for each published source declaration, a directory of recorded
upstream responses. The suite serves them from its own upstream peer, gives the runtime a random run id and a
read-only copy of the declaration, and also runs the same inputs with faults it injects at the HTTP layer. It compares
the RECORD envelopes it receives with what its peer served and with the declaration. Every declared stream must yield a
record (contract section 4.10).

**Why.** A connector talks to a platform's own interface, which the suite cannot generate from a declaration, so the
recorded responses must come from the product. The suite bounds what they can prove: the launcher never learns which
run is which, the faults are the suite's choice, and empty coverage never passes. What the recordings cannot show,
that they came from the real platform, stays residual trust (section 12).

**What this does not cover.** The kit chooses the recordings and publishes the declaration, so a kit can supply a
small source that covers every declared property once. Provenance (each record's key must appear in what the peer
served) and coverage (every declared stream and property) stop canned output and empty runs. They do not stop
deliberately thin inputs. The result prints C6.
