# REST and MCP compatibility

Phase VII-A adds eight opt-in operations. Watch seller lists still enforce the same Unicode rule on input and output. The discovery schemas describe allowed characters in words because Python clients cannot compile the Unicode property escapes. The authenticated catalog test compiles every published pattern with both JavaScript and Python.

The native release workflow runs both checks offline in the builder. The build already exports OAuth metadata from the registry. Keep that generated file out of the release diff.

```sh
node --import tsx scripts/check-integration-coverage.ts
node --import tsx scripts/check-integrations-compatibility.ts
```

The first command checks the reviewed capability map against the generated inventory. The second compares the official SDK’s discovered inputs and outputs recursively to the registry, including field names, required fields, types, defaults, arrays and alternatives. It checks the REST and SDK contract fingerprints against [the reviewed snapshot](compatibility.json). Run the separate authenticated parity fixture to verify calls.

Two adaptations are intentional. The MCP genus pattern is omitted from discovery for clients unable to compile Unicode property escapes. The service still validates it. Product creation and editing expose an object with a kind enum and the two nested field alternatives. The fertilizer default applies only after validation of the selected kind. Mixed fields remain invalid.

Append new identities to [the release ledger](vi-c-released.json). Leave retired entries in place. Never reuse a permission or tool name for a different action. New grants start disabled. Before retiring an action, add a level-two heading here named `Migration · operation.id` with Replacement, Existing grants and Transition date sections. Explain the adapter, deprecation window, request and response changes, receipt handling and explicit reauthorization. Keep a tested adapter during transition. After reviewing the exact contract diff, regenerate with `node --import tsx scripts/check-integrations-compatibility.ts --snapshot` and review the changed IDs. No actions retire in this release.

## Isolated recovery

Use [the maintained recovery test](../../../scripts/check-integrations-recovery.mjs) instead of the historical OAuth script. In the disposable PostgreSQL fixture only, set `DATABASE_URL` to the local fixture administrator URL from [validation](validation.md) and set `AXILDB_RECOVERY_FIXTURE` to the container name (for example `axil-vic-fixture`). Run `node scripts/check-integrations-recovery.mjs`. The test verifies the loopback port, restores a real dump into a uniquely named database, calls the current restore helper, verifies key preservation, restricted access, old session and grant invalidation and removes the temporary database. Never point this fixture at a live installation.
