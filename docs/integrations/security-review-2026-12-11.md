> **Historical evidence** · This report describes its own revision and tests. Consult the [coverage guide](coverage/README.md) for current behavior and limitations.

# Collection-management security review

Initial `npm audit`: 19 findings (2 critical, 8 high, 8 moderate, 1 low). Final audit: **0 vulnerabilities**, including production and development dependencies. This is the registry audit result at validation time, not a guarantee against undiscovered issues. `npm audit fix --force` was not used.

## Significant findings

### brace-expansion — high

1.1.14, 5.0.6 → 1.1.22, 5.1.4. Transitive glob tooling; patterns are repository-controlled. Compatible major-1 override plus patched major-5 dependency, without downgrading major-5 consumers.

Advisories: [GHSA-3jxr-9vmj-r5cp](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp), [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p), [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg), [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr), [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7), [GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895).

### browserslist — high

4.28.2 → 4.29.6. Transitive CSS/build tooling; no external browserslist query endpoint. Compatible update.

Advisories: [GHSA-73wf-gq98-2v4g](https://github.com/advisories/GHSA-73wf-gq98-2v4g), [GHSA-c83g-rgw3-j3cx](https://github.com/advisories/GHSA-c83g-rgw3-j3cx).

### cross-spawn — critical

7.0.6 → 7.1.2. Transitive development tooling. Windows batch-file command injection is not reachable in the Linux production container. Compatible patch installed anyway.

Advisories: [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f).

### js-yaml — high

4.1.1 → 4.3.3. Transitive lint/config tooling; no integration YAML parsing endpoint. Compatible update.

Advisories: [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh), [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m), [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj), [GHSA-h67p-54hq-rp68](https://github.com/advisories/GHSA-h67p-54hq-rp68).

### nanoid — high

3.3.12 → 3.3.20. Transitive ID generation; no external API for arbitrary generator size. Compatible update.

Advisories: [GHSA-28wg-ghj8-5hjv](https://github.com/advisories/GHSA-28wg-ghj8-5hjv), [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8).

### next — critical

15.5.18 → 15.5.29. Direct runtime framework; server actions and image routes are deployed. Applicable remote attack surface; treated as reachable. Stayed on Next 15.

Advisories: [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw), [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4), [GHSA-4633-3j49-mh5q](https://github.com/advisories/GHSA-4633-3j49-mh5q), [GHSA-4c39-4ccg-62r3](https://github.com/advisories/GHSA-4c39-4ccg-62r3), [GHSA-4jqv-mc3x-m676](https://github.com/advisories/GHSA-4jqv-mc3x-m676), [GHSA-68g3-v927-f742](https://github.com/advisories/GHSA-68g3-v927-f742), [GHSA-7qx7-33qx-rqx2](https://github.com/advisories/GHSA-7qx7-33qx-rqx2), [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x), [GHSA-955p-x3mx-jcvp](https://github.com/advisories/GHSA-955p-x3mx-jcvp), [GHSA-f3mh-rxg3-f5g2](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2), [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj), [GHSA-mcj8-r9mp-w47p](https://github.com/advisories/GHSA-mcj8-r9mp-w47p), [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36), [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r), [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4), [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385), [GHSA-q8wf-6r8g-63ch](https://github.com/advisories/GHSA-q8wf-6r8g-63ch).

### nodemailer — high

8.0.7 → 10.6.6. Direct runtime SMTP dependency. AxilDB constructs messages itself; raw/json transports and arbitrary caller headers are not exposed. Recipient parsing and SMTP handling remain relevant. Explicit major upgrade, with message-construction and TypeScript/build verification; no live mail sent.

Advisories: [GHSA-268h-hp4c-crq3](https://github.com/advisories/GHSA-268h-hp4c-crq3), [GHSA-2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2), [GHSA-39m8-27wv-hr27](https://github.com/advisories/GHSA-39m8-27wv-hr27), [GHSA-4ffr-jq9g-5ffx](https://github.com/advisories/GHSA-4ffr-jq9g-5ffx), [GHSA-4g23-2xm8-66gc](https://github.com/advisories/GHSA-4g23-2xm8-66gc), [GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v), [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h), [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [GHSA-8m3c-c648-2xjj](https://github.com/advisories/GHSA-8m3c-c648-2xjj), [GHSA-8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq), [GHSA-cc9r-2j5m-2m83](https://github.com/advisories/GHSA-cc9r-2j5m-2m83), [GHSA-g73g-hqqh-jr95](https://github.com/advisories/GHSA-g73g-hqqh-jr95), [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [GHSA-p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f), [GHSA-r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2), [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j), [GHSA-wmmp-3585-3rmp](https://github.com/advisories/GHSA-wmmp-3585-3rmp), [GHSA-wqvq-jvpq-h66f](https://github.com/advisories/GHSA-wqvq-jvpq-h66f).

### postcss — high

8.4.31, 8.5.14 → 8.5.35, removed/deduplicated. Direct build dependency and Next transitive parser. CSS input is repository-controlled; no external CSS upload/compiler endpoint. Scoped Next override removes its vulnerable exact nested version.

Advisories: [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q), [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp), [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93), [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849).

### sharp — high

0.34.5 → 0.35.6. Direct runtime image processor accepts uploaded images. Native codec vulnerabilities are relevant; upgraded deliberately and tested local PNG conversion.

Advisories: [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj), [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w).

### source-map-js — high

1.2.1 → 1.3.0. Transitive build/source-map processing, repository-controlled inputs. Compatible update.

Advisories: [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q).

## Collection-scope review

All ten original checker findings were investigated; the checker now passes.

| Finding | Resolution |
| --- | --- |
| AI Curator alias lookup | Added the suggestion collection predicate as defense in depth. |
| Husbandry fill window lookup | Retained the already-validated parent collection in the secondary lookup. |
| Photo upload idempotency lookup | Global collision detection is necessary to reject another owner’s chosen upload ID. Restricted projection to ID, collection, entity and owner; the existing four ownership comparisons run before any response. No broad exception. |
| Cadence research cache invalidation | Narrow file/model/read-operation exception: internal helper called only from server-admin/MFA actions, returns no record contents to a collection client. |
| Instance listing | Made the existing `collectionWhere` intersection explicit at the query boundary. |
| Botanical definition listing | Made the existing `collectionWhere` intersection explicit around the typography search predicate. |
| AI Curator job definition lookup | Added `job.collectionId`; malformed jobs cannot fetch another collection’s definition. |
| AI Curator dashboard count | Narrow file/model/count exception: only the guarded server-admin dashboard calls this intentionally sitewide summary. |
| AI Curator definition photo | Made the existing collection predicate explicit instead of relying on a spread variable. |
| AI Curator specimen photo | Same explicit predicate. |

The static checker only recognizes selected query shapes; passing it does not prove authorization. New database tests verify actual operation scopes and hidden-dependency rejection. New mutation transactions retain locks on live authorization/user/client/policy and membership records while executing. Related product collection ownership is checked before recipe projections.

## Operational decisions

No production records or credentials were changed. Node 22.24.0 and the disposable PostgreSQL database on port 55445 were used for integration validation. The existing automatic migration path applies the new columns and integrity triggers; no added service, administrator-managed secret or routine environment variable is needed. Existing OAuth secrets and grants remain intact.

Graph mutation uses conservative transactional dependency locks, bounded at 250 potentially affected plants. Contention or statement timeout aborts the transaction rather than partially applying it. Large production concurrency has not been load-tested. The shared movement path retains existing environment checks, movement records and events.

Audit metadata for new mutation receipts contains request/client/authorization/operation attribution and a result hash rather than duplicating full response bodies. Old response bodies are compacted by bounded maintenance while durable key/hash tombstones prevent delayed duplicate writes. Existing historical audit entries are not rewritten.
