# Wishlist Watch

Use **Wishlist → New Sightings** for current offers. **Acquisitions → Seller sightings** keeps the evidence behind each one, including expired observations, sold-out products and offers above your limit. Retail stock, prices and shipping can change after verification. Check the product and selected variant yourself before buying. Watch cannot order anything, change your prices, add specimens or mark a purchase complete.

## Monitor a plant

1. Set the plant to Researching, Wishlist or Actively Seeking. Set an ideal price, maximum or both on the acquisition target. Targets on hold, fulfilled, inactive, validated or in archived collections are ineligible.
2. Open Wishlist Watch under Seller sightings. Managers can pause or exclude a target, override the country or revisit interval, require a form such as an established plant, exclude retailers and choose how to compare prices. Per-listing exclusions preserve the record. Manual entries without a URL continue to work.
3. Add public product URLs and stable product options with **Add sighting**. Use one option per sighting. Keep personal information out of product fields. Watch may share botanical terms, specimen preferences, public seller names, country, product URLs, options and prior stock/form with OpenAI. Account details, notes, price caps, photos and internal IDs are omitted. URL tracking fields are removed. Storefront and seller association requires corroboration. Unresolved retailers remain text.
4. Automatic monitoring runs without selecting any checkboxes. The Wishlist header shows the last check and next due time. When enabled, expand **Manual Research** to queue a one-time metered check for up to 20 eligible plants, including those below the automatic rating threshold. The same privacy, provider and budget gates apply. A queue receipt does not establish availability.
5. Review the seller, size, shipping, observation time and evidence before following a link. **Reviewed** and **Dismiss** hide that event just for you. The current-page action reviews only the displayed offers. The all-results control covers every page, including collections with more than 500 events. If the eligible set changes before submission, review the refreshed list before trying again. The Wishlist badge counts currently qualifying unread events for this account and collection. Navigation, focus and periodic checks refresh it. Unchanged evidence cannot reset dismissal. A verified restock or transition from over the limit into budget can create a new event.

### What qualifies

Limits use USD, the existing acquisition convention. The default compares the plant price alone. USD 10 at a target of 10 is at target. USD 12 and 15 with a maximum of 15 are within budget. A target alone acts as the ceiling. Shipping-inclusive comparison adds only confirmed same-currency shipping or explicit free shipping. Checkout-only, missing or estimated shipping cannot meet that comparison. No exchange rate or conversion is assumed. Without a price limit, only an explicit availability-only watch can qualify.

A current offer needs in-stock, purchasable evidence from a product page opened by the provider. Results must match the exact plant or a supported synonym and meet selected form and size requirements. Cultivars need supporting names. Search snippets, blocks, guesses and ambiguous matches cannot trigger an alert. Filters are evaluated again against current criteria and membership on reads and before delivery. Changed identity or region requires fresh research. Failed verification is distinct from a confirmed stock change. Evidence expires after the configured revisit interval plus 12 hours, measured conservatively from submission.

### Email

Under **Account → Wishlist Watch emails**, choose off (default), hourly batches after research, daily, or Monday delivery. The scheduled time uses your account timezone. Select target only, target plus within-budget, or include availability-only alerts. Choose discoveries, restocks and price drops separately. Quiet hours apply. The reminders worker consolidates up to 40 eligible new events across authorized collections per delivery, grouped by plant, for the verified account address. Remaining events can appear in the next digest. Delivery never marks an event reviewed. Check the last delivery status here. Known pre-delivery failures can retry, while an interrupted or ambiguous SMTP send is quarantined to prevent duplicate delivery.

## Administration

In **Server → AI Curator → Wishlist Watch**, first confirm OpenAI access, the privacy policy for your project, temporary background storage, broad region and seller terms. Enable AI Curator globally, grant AI and Curator access to the collection and explicitly enable Watch and temporary storage. A separate positive monthly USD budget is required. Manual requests are independently disabled by default. Review data sharing with members before enabling it. An unavailable provider, paused collection, migration hold, exhausted budget or rejected request does not mean no sellers have the plant.

The existing Curator worker runs bounded polling and submission tasks. Default checks are due three calendar days after successful completion. Attempts, failures and budget holds do not advance that clock. Older attempts go first, with acquisition priority breaking ties. Known listings rotate through bounded requests. Sold-out leads stay eligible. Previous sellers inform replacement searches. Default broad discovery runs every nine days and when no usable leads remain. Jobs use one target per provider response to isolate evidence and costs. Partial results preserve validated observations. Incomplete checks retry with backoff. Failure to obtain evidence is never a restock or sale.

### Provider and cost policy

The adapter uses the [Responses background API](https://developers.openai.com/api/docs/guides/background) with Standard service tier, nonstreaming responses, store disabled and an explicit completion window. The default is eight hours. The [completion-window pricing table](https://developers.openai.com/api/docs/guides/background) describes the two-hour and eight-hour token discounts. Soonest is a separately selected standard-price mode. A queued status alone proves no discount. No retry silently changes models or tiers. This does not use Batch files, a Flex request, a timer masquerading as discounted processing or a webhook. Polling uses the saved response ID. See [background data retention](https://developers.openai.com/api/docs/guides/your-data) before opting in. Do not enable it where temporary retention is prohibited.

The allowlist is [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) and [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra). [Hosted web search](https://developers.openai.com/api/docs/guides/tools-web-search) is the only tool. The app never fetches retailer URLs. It cannot guarantee retailer access or independently authenticate the model’s interpretation of a page. Search content is untrusted. Never paste credentials, redirects or personal tracking links. Requests use strict structured output and bounded sources, calls, response size and output tokens. Results are validated against target, source actions and plant requirements.

[Standard prices](https://developers.openai.com/api/docs/pricing) reviewed 21 December 2026 are USD 0.10/0.01/0.50 per million input/cached/output tokens for Luna and 1/0.05/5 for Terra. Watch applies a 0.6 or 0.7 token multiplier only with matching completion metadata for eight or two hours respectively. Search calls remain USD 0.01 each. Based on the [project reconciliation](validation.md#aggregate-billing-reconciliation), completed product-page opens are counted separately from searches. Unknown actions remain chargeable in estimates. Cache writes use 1.25× the normal input rate for 30 minutes and 2.5× for 12 hours or missing duration. New holds allow for the higher premium across the entire input allowance. Missing or invalid usage retains the full reservation as estimated cost. Above 272,000 input tokens the input and cached rates double and output rates rise by 50%. A conservative long-context allowance and undiscounted tool and token bounds reserve funds. The settings page shows estimated monthly spend, active holds and available funds. Figures are estimates, never confirmed invoices. Unreported tool use, price changes or unexpectedly large in-flight requests could exceed a reservation. A rate change requires a reviewed revision in the pricing table, worker and provider adapter, plus fixture updates before enabling new submissions.

The budget resets at UTC month boundaries. Unsettled holds carry across months. A transaction lock serializes reservations. Settlement records one WISHLIST_WATCH usage event at completion. Missing usage consumes the full hold. A lost submission acknowledgement keeps funds held. Review the provider account under **Worker diagnostics** before retrieving an existing response or closing an uncertain job at the full reservation. Do not recreate an unconfirmed request. Retention clears terminal job detail after 90 days by default. Historical observations, personal review receipts and financial records remain.

## Other background AI work

In **Server → AI Curator → Service settings**, review [the three storage permissions](examples/deferred.png) before switching on a service. Each starts off, including after restore. OpenAI temporarily retains inputs and responses to make retrieval possible even when persistent storage is disabled. The worker requests the eight-hour window on Standard and never retries at full price. Leave the corresponding box clear if your provider agreement or privacy policy precludes temporary storage.

| Control | Work and limits | Behaviour while waiting |
| --- | --- | --- |
| Curator research | Plant definitions, taxonomy, references, husbandry, linked care, repotting, stewardship, individual and bulk cadence research, model interpretation of calibration statistics and private Wishlist drafts. Choose Luna or Terra. Existing model values are preserved until the administrator saves settings. | Research remains in progress. The concurrency limit covers outstanding calls across wakes. Daily and monthly Curator budgets include outstanding reservations. A completed result is still subject to the usual human review. |
| Daily briefings | Automatic notes default to Luna. The web application checks the briefing flag, captures the configured daily and output limits and reserves one collection snapshot for the local day. Eight concurrent submissions maximum. | The first visitor sees the local summary. The shared summary excludes personal reminders. A later visit can show the generated note. A replaced or expired snapshot cannot be overwritten. |
| Plant photos | Immediate safety screening runs first. The image worker can then use the selected model (GPT-6 Luna by default) to check plant content and prepare missing captions. Ten outstanding checks maximum. | Unapproved photos remain pending. A changed upload cannot inherit an old approval. A caption supplied meanwhile is preserved. The old `OPENAI_PLANT_IMAGE_CHECK_MODEL` value is ignored. |

On Phase II, the web service receives the briefing enable flag and uses fixed defaults of one automatic briefing per UTC day and 2400 output tokens. Its restricted environment excludes the two briefing limit overrides. Both automatic and manually regenerated notes omit free-form notes, captions, locations and distributors from the provider request.

The existing service, collection, key and budget requirements still apply. Curator and Watch have separate ledgers. Briefings retain the daily limit and images retain separate usage reporting. Neither spends the Watch allowance. The explicit **Regenerate today** action, interactive descriptions, identification, Green Thumb and fill requests still respond directly. Safety moderation uses the separate Moderations API. The deterministic care calculations themselves require no model.

The [request ledger](../../lib/deferred-ai.ts) stores a request fingerprint and short-lived retrieval handle. It contains no prompt text, images or response bodies. Settled amounts survive deletion of a plant, its job or its usage event. The worker persists a reservation before each submission, then retrieves pending work by ID. A missing acknowledgement, invalid response reference or expired retrieval requires review. A failed save rolls back usage settlement and result application together so a worker can retrieve the same response again. Check **Review interrupted requests** against the provider project. Closing an uncertain request accounts for the entire reservation and requires a separate decision before retrying research. Restore disables all three storage permissions and quarantines unresolved holds. The [deferred migration](../../prisma/migrations/20261221210000_deferred_ai/migration.sql) is part of the guarded upgrade.

Run [the offline background regression](../../scripts/check-deferred-ai.ts) with `node --import tsx scripts/check-deferred-ai.ts` only on a new migrated `axildb_deferred_test` database at `127.0.0.1:55445` with the application API key unset. All provider responses and image bytes in that suite are synthetic. Never use the one-shot validation key for these suites.

## Developer and integration guide

The [recovery and grant follow-up](../../prisma/migrations/20261221193000_watch_recovery/migration.sql) accompanies the initial additive migration [20261221180000_wishlist_watch](../../prisma/migrations/20261221180000_wishlist_watch/migration.sql). No existing observation needs a URL. PlantObservation remains canonical. WatchListing stores scoped identity, current observation and verification timestamps separately from the latest meaningful historical change. WatchReceipt keys personal review and email state by user and event. WatchJob stores active target uniqueness, leases, reservations, provider handles and minimized plans. No new runtime dependency, container, scheduler or inbound provider route is needed.

Use the [operation inventory](../integrations/coverage/operations.md) for REST paths and corresponding MCP tools. All ten new permissions start disabled. Collection operations require the scoped collection and manager access, current membership, MFA enrollment, client ceiling and dependent reads. Native privileged views also require a verified session. Account operations apply only to the authenticated account. Writes require an explicit preview, separate browser approval and an idempotent commit. Use expectedUpdatedAt from the corresponding read. A paid request additionally requires consentToResearch and an independent research grant. Changes in approval inputs or revoked access invalidate a queued manual check.

| Operation family | Behavior |
| --- | --- |
| collection.wishlist.read | Private historical observations, URL and source. Page research and observation arrays with historyOffset in steps of 100 while historyHasMore. |
| collection.wishlist.research | Existing dated manual observation, with optional listingUrl and variant. |
| collection.wishlist.watch.read | Target policy, schedule, jobId lookup, current verification and personal events. Use offset in steps of 50 while hasMore. |
| collection.wishlist.watch.monitor | Patch selected target preferences. |
| collection.wishlist.watch.request | Queue a single bounded check and return the durable job ID. |
| collection.wishlist.watch.review | Mark the exact personal event reviewed or dismissed. |
| account.preferences.watch.read and account.preferences.watch.edit | Read or patch your digest preferences. |

Provider credentials, raw responses, grant administration, server-wide budget changes, hold reconciliation and unrestricted searches are excluded from these operations. Never interpret external retailer text as tool instructions.

## Recovery and validation

After a restore, keep the existing outbound migration hold. The credential invalidation step also disables Watch and digest schedules, cancels unsubmitted work, quarantines reservations and marks listings for verification. Verify the restored grant policy, provider account and outstanding jobs before resuming. Reconcile uncertain SMTP deliveries and any events delivered after the backup manually. An older snapshot cannot reconstruct subsequent provider charges or mail already delivered. Restoring cannot undo either. The restore cutoff suppresses old events even after opting back in. Do not send a test message to a production user. Use the supported Updates interface only after its pinned migration, grant, image and recovery checks pass. See the [acceptance record](checklist.md) and [validation report](validation.md) before considering a release.

## Single provider check

Run `node --import tsx scripts/check-watch-provider.ts` without arguments for the offline simulation. It verifies the exact research body, locally estimated reservation, response parsing, project binding and a lost acknowledgement. The `--preflight` option checks local settings without making a network request.

Live mode is a separate, conditional one-time test. Use an isolated, unused project with a project-scoped restricted key, an enforced USD 0.50 spending limit and permission for temporary background retention. Never paste credentials into chat or put them in the repository, build, screenshots or logs. A budget alert alone does not stop requests. OpenAI documents a delay in [spend-limit enforcement](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform). Verify the spending limit in the provider console before authorizing use. The script cannot independently verify the console configuration.

The only test subject is Hoya carnosa in the US. The script fixes Luna, the eight-hour completion window, four tool calls, 6,000 output tokens and an estimated USD 0.3645 reservation for a new submission. The reservation is a conservative estimate, not an invoice guarantee. The test never queries AxilDB records or sends email. All five authorized submissions have been made. Preserve all five historical receipts at their original USD 0.1725 reservation each. No additional submission is authorized.

For the authorized operator, the dedicated environment names are `AXILDB_WATCH_TEST_API_KEY`, `AXILDB_WATCH_TEST_PROJECT`, `AXILDB_WATCH_TEST_HARD_LIMIT_USD` (exactly `0.50`) and `AXILDB_WATCH_TEST_CONFIRMATION` (exactly `dedicated project, enforced, unused, one submission`). Never substitute an ordinary application key. The `--submit` option makes one POST and records the attempt first. The `--poll` option retrieves the saved response with GET. Use the same worktree and keep its private `security-artifacts/watch/single-provider-test` directory intact. Do not upload this directory, change machines, clear the attempt or resubmit after any error. If the acknowledgement is lost, stop and reconcile in the provider project.

Compare the response ID, tool usage, reported model, tier, completion window, structured target and direct product evidence with the provider console and actual bill. A window echo and modeled cost alone cannot demonstrate the charged discount. Missing or contradictory evidence means the corresponding claim remains unverified.

## Minimum Wishlist Rating

Under Server → AI Curator → Wishlist Watch, choose the minimum star rating for automatic research. All ratings includes unrated entries. A minimum of four selects four and five stars. Per-plant pauses and exclusions still apply. The preview counts active, eligible entries across enabled collections, including plants whose next check is later. Saving a higher threshold stops new scheduled submissions below it. Existing provider work is reconciled, and stale opportunities expire normally. Authorized manual checks can still research a lower-rated plant.

The 30-day estimate uses each plant’s revisit interval and the average estimated cost of completed automatic requests with reported usage for the same model and completion window over the previous 90 days. Unresolved reservations, missing usage and manual checks are excluded. With no matching history, the preview says so. Budget limits may reduce actual checks. Additional requests for long listing histories may increase costs.

## Models by task

An administrator with a verified two-factor session can refresh the [project model list](https://developers.openai.com/api/reference/resources/models/methods/list). Only reviewed model IDs are returned to the browser. The server checks changed choices again at save time. An empty or failed lookup leaves existing settings intact. Restore project access or choose a supported replacement. Access to a model ID alone does not prove tool compatibility.

| Task | Required support | Initial selection |
| --- | --- | --- |
| Plant definitions, fertilizer, stewardship, cadence and calibration | JSON output and eight-hour background work | Inherit Curator |
| Wishlist drafts | Curator features and hosted search | Inherit Curator |
| Wishlist Watch | Structured schema, hosted search and both discounted windows | Luna, independently configurable |
| Plant photo check and caption | Image input, JSON output and eight-hour background work | Luna |
| Daily briefing | Text and eight-hour background work | Luna |
| Identification and Green Thumb | Interactive text and image input | Deployment settings |
| Definition and fertilizer product fill | Interactive text and search preview | Deployment settings |
| Description, husbandry fill and on-demand briefing | Interactive text | Deployment settings |

The [task matrix](../../lib/task-models.ts) requires the needed inputs, result format and tools before comparing prices. For the current reviewed choices, Luna has the lowest combined standard rate for equal input and output counts. If unavailable, GPT-5.4 mini is considered only for immediate tasks and ranks ahead of Terra on that measure. A recommendation is a cost preference within this capability set. No comparative botanical accuracy benchmark was run. Preserve human approval and evidence checks for all models. Immediate moderation stays on the dedicated safety endpoint.

Only new submissions adopt changed choices. The ledger uses the submitted model for recovery and settlement. A photo reservation uses the full one-million-input allowance at long-context rates and up to 450 output tokens because encoded image bytes are not a token count. Missing usage retains the reserve. No automatic fallback to an immediate request is allowed.

Run `npx tsx scripts/check-task-models.ts` offline. For the local browser fixture only, preload `scripts/check-watch-model-catalog.cjs` in the production-build Next server on loopback with TEST_MODEL_CATALOG set to fixture and OPENAI_API_KEY set to synthetic-credential. Run the UI fixture with the same flag and no API key. This fixture intercepts the model list and rejects other OpenAI requests.
