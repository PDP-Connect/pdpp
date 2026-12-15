# Package hosted: what the trunk applies

The suite side is in `src/run/flip-hosted-document-host.ts` (the document host and its fetch counts),
`src/harness/families/flip-hosted-clients.ts` (registration `metadata-document`, `offerUrlHostedClientIdentity`,
`openUrlHostedClientDocument`), and one `// flip:hosted` block each in `kit-target-members.ts` and
`journey/authorization-journey.ts`.

1. **Run input.** The environment variable `PDPP_RUN_DOCUMENT_HOST` names the state file of the machine's document host
   (`{origin, docroot, checkedAt}`). The run command's `suite` executor must pass it through to the case child's
   environment (it is read by the child, not by intake). Without it, a kit that declares a `metadata-document` client
   stops naming `clients.client`; the hosted-identity members are left out.
2. **Intake.** `bound["clients.client"]` already counts a `metadata-document` entry. Add `hostedClients` to the list of
   parameters properties intake accepts (the schema has it; intake-3 does not read it).
3. **Client redirect.** The document names the journey's own callback (`http://127.0.0.1:<port>/callback`). A product
   that needs an https redirect for a hosted client will refuse it; that refusal is the product's answer.
4. **Not built here:** the client-logo listener (the case that counts connections to a logo host needs the consent
   page's render), the registry identity states (the product registers those clients at boot), and a second client's
   use by any case (`client2` is published when declared but no suite code reads it yet).
