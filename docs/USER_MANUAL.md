# AxilDB User Manual

This manual is generated from the same structured help content used by the in-app Help page. It covers AxilDB’s major workflows, permissions, warnings, and operational notes.

Screenshots are stored in `public/manual/screenshots`. Refresh them against a running app with:

```bash
AXILDB_DOCS_BASE_URL=https://app.axildb.com AXILDB_DOCS_COLLECTION_SLUG=axildb npm run docs:screenshots
```

## Contents

- [Getting Started](#getting-started)
- [Accounts, Email, and Security](#accounts-security)
- [Collections and Membership](#collections)
- [Plant Definitions](#plant-definitions)
- [Acquisition Pipeline](#acquisition-pipeline)
- [Plant Instances](#plant-instances)
- [Locations](#locations)
- [Photos and Gallery](#photos-gallery)
- [Plant Husbandry](#husbandry)
- [Substrates and Potting History](#substrates)
- [Care Queue and Green Thumb](#care-queue)
- [Treatment Management](#treatment-management)
- [Workflows](#workflows)
- [Weekly Greenhouse Checklist](#weekly-checklist)
- [Care Sheets and Plant Sitter Mode](#care-sheets)
- [Collection Exhibits](#collection-exhibits)
- [Propagations and Lineage Graphs](#propagation-lineage)
- [Bloom Tracker](#blooms)
- [Sport Review](#sports)
- [Search, Follows, and Reminders](#search-follows-reminders)
- [Plant Labels](#labels)
- [Collection Transfers and Definition Sharing](#transfers)
- [Taxonomic Authorities, Collection Tools, and Audit Log](#collection-tools)
- [Collection Activity and Historical Events](#collection-activity)
- [Server Management](#server-management)

## Getting Started

AxilDB organizes botanical accession records into collections. Each collection keeps its own plant definitions, plant specimens, photos, propagation history, bloom records, husbandry, care queue, follows, reminders, transfers, and administrative history, while site-level validated definitions provide reviewed reference records that collections can reuse.

App route: `/`

![Getting Started](../public/manual/screenshots/dashboard.png)

### How It Is Used

- Sign in or create a viewer account from the app home page.
- Choose a collection from the collection switcher in the sidebar or mobile menu.
- Use Dashboard for recent activity, high-level counts, care-at-a-glance, and quick links into the collection.
- Use Search when you know a plant ID, name, cultivar, alias, location, source, note, or other record text.

### Notes

- Public collections can be browsed without signing in, but following records requires collection membership.
- Private collections require an active membership before records are visible.

## Accounts, Email, and Security

Account settings manage your email address, password, email verification, two-factor authentication, recovery codes, measurement units, and notification preferences.

App route: `/account`

![Accounts, Email, and Security](../public/manual/screenshots/account.png)

### How It Is Used

- Open Account from the sidebar footer.
- Update your email or password from the Account page.
- Use Resend verification when your email status is not verified.
- Open Account Security to set up authenticator-app verification codes and recovery codes.
- Under Units, choose Celsius or Fahrenheit for temperature and lux or foot-candles for measured light, then save. Forms, compatibility panels, and account-scoped exports use those choices.
- Use Forgot password or Magic login from the login page when needed.
- Review My Sunshine for plant instances you have appreciated. Optional plant-sunshine email and push notifications default off and never reveal who gave sunshine.
- Review image upload prompts when AxilDB asks you to keep, remove, or continue with a no-plant or uncertain-plant image.

### Notes

- AxilDB stores temperature canonically in Celsius and measured light in lux. Changing Units changes input and display only; it does not rewrite stored records or affect compatibility calculations.
- Public pages and shared system output use Celsius and lux unless a signed-in user context is available. Humidity and NPK remain percentages, while freeform manufacturer dose and pot-size text is preserved exactly as entered.

### Warnings

- Server admins, collection managers, and collection gardeners must complete two-factor authentication before using privileged tools.
- Store recovery codes somewhere safe. They are intended for account recovery when your authenticator is unavailable.

## Collections and Membership

Collections are tenant-like workspaces. Records in one collection are isolated from records, locations, suggestions, photos, search results, and usage stats in other collections.

App route: `/collections`

![Collections and Membership](../public/manual/screenshots/collections.png)

### How It Is Used

- Use Manage collections from the collection switcher to view collections available to you.
- Request access to a public or known collection when you need membership.
- Request a new collection if you need a workspace of your own. A server admin reviews and approves collection requests.
- Collection managers can edit collection settings, approve members, and invite users by email.

### Notes

- Collection roles are Viewer, Logger, Gardener, and Manager.
- Server admins manage sitewide settings, collections, users, backups, and health checks from Server Management.

## Plant Definitions

Plant definitions describe the taxon, cultivar, aliases, reference links, type image, and definition-level husbandry for a kind of plant.

App route: `/plants`

![Plant Definitions](../public/manual/screenshots/plant-definitions.png)

### How It Is Used

- Open Plant Definitions from the sidebar.
- Use Add plant definition to create a new definition.
- Enter the genus and, when the accepted name includes it, the species epithet. Leave Species blank for accepted genus-and-cultivar names such as Begonia 'Looking Glass'; enter sp. only when the species is genuinely unknown.
- Add cultivar, author citation, taxonomic authority, reference URLs, aliases, description, and notes as available. If the whole working identity remains uncertain, enter a Provisional / working taxon instead.
- Use AI draft for a short botanical description, Magic fill to draft taxonomy metadata and aliases, or ID My Plant to suggest an identification from your description, known names, and optional image when AI is enabled for the collection.
- When a Magic Fill-managed field already contains information, choose Fill Missing Only to preserve it, Replace All Fields to replace only that tool’s managed fields, or Cancel. Empty forms proceed directly, and every draft still requires review and an explicit save.
- Use ID History from the Plant Definitions header to review past ID My Plant suggestions for the collection and create a new plant definition prefilled from a saved result.
- Open Validated from the Plant Definitions header to browse reviewed site-level definitions that can be used by any collection.
- Managers can nominate a local definition for validation from the edit page. Server admins review nominations from Server Management.
- Managers can dispute a validated definition or create a local copy for selected specimens when the collection needs an independent definition.
- Managers and gardeners can review Recent Collection Updates on the dashboard when validated definition edits affect specimens in the collection.
- Upload a plant definition type image when the representative image comes from a reference source rather than your collection.
- Use Copy on an existing definition to start a similar definition without copying cultivar-specific fields or images.
- Use Share Definition when you have an active collection connection and want another collection to review and copy the definition.
- Use Plant Tags to maintain reusable collection traits, then select multiple active tags in a Plant Definition form. Search can match any or all selected tags.
- Review Magic Fill cadence and Plant Tag suggestions independently. Existing care decisions require explicit replacement selection. Expand a new tag to configure its name, category, icon, color, description and Public visibility before applying; new suggestions default to Public. Matching tags are reused without changing their global configuration. Save a new definition before applying cadences or creating tags.
- Use the search, genus, species, authority, readiness, missing-data, tag, and Curator filters to narrow Plant Definitions in place. Species choices are limited to the selected genus, and a blank Species remains distinct from sp.
- When AI Curator is enabled for the collection, use Research Now on a plant definition card to queue high-priority background research for that definition.
- Filter by AI Suggested or Waiting for Human to find definitions with prepared Curator suggestions or blocked Curator jobs.
- Open a definition to expand Definition Readiness. Its grouped checklist links directly to taxonomy, images, husbandry, substrate, tags, and validation sections.
- Use Export CSV to include overall readiness, category scores, and missing critical or recommended items in an offline cleanup worksheet.

### Notes

- Species values are normalized to lowercase on submission.
- A blank Species and sp. are intentionally different: blank omits the epithet from the accepted horticultural name, while sp. marks an undetermined species and keeps the definition provisional.
- Genus-only definitions are allowed but remain taxonomically incomplete until a species, cultivar, or clearer identity is recorded. A cultivar with an intentionally blank Species receives full species-readiness credit.
- A provisional taxon takes precedence as the displayed name and marks the definition as needing identification review. AxilDB retains the genus/species working placement for plant ID generation.
- Clear the provisional taxon only after recording the accepted identity. That may be genus and cultivar when the accepted horticultural name omits species. Provisional definitions cannot be nominated as site-level Validated Definitions.
- Author Citation records the formal botanical author citation, such as “(L.f.) R.Br.”
- Aliases are useful for old taxonomy, trade names, common names, shorthand, and misapplied labels.
- Validated definitions are site-level records, not collection-owned records, so collection deletion does not remove approved validated definitions.
- Your own ID My Plant results also appear under Account → My Plant IDs, even if you did not create a plant definition immediately.
- Collection Update Digest is separate from care reminders. It covers validated definition reference changes for definitions currently used by the collection.
- Use specimen-level husbandry overrides for local care differences before detaching from a validated definition.
- Tags belong to local Plant Definitions, not Plant Instances or site-level Validated Definitions. Archived tags remain visible historically but are not offered for new assignment.
- Tag icons use AxilDB’s curated botanical icon set so they render consistently across devices.
- Definition completeness is a weighted metadata-readiness measure, not a statement that the taxonomy is scientifically correct. Provisional identification and validation remain separate statuses.
- Linked husbandry and approved specimen fallback images contribute appropriately. Magic Fill drafts contribute only after they are reviewed and saved.
- AI Curator suggestions also do not count toward readiness until a human reviews and applies the accepted change.

### Warnings

- AI output is a draft. Review reference URLs, aliases, conservation notes, and toxicity before relying on them.
- ID My Plant sends only the description, known names, and selected image to OpenAI. It does not send member emails or unrelated records, and it does not save the suggested definition automatically. The result is saved to private user and collection-manager history.

## Acquisition Pipeline

The Acquisition Pipeline tracks pre-accession research, wishlist intent, nursery sightings, price history, and purchases on plant definitions before or alongside owned plant specimens.

App route: `/acquisitions`

![Acquisition Pipeline](../public/manual/screenshots/acquisitions.png)

### How It Is Used

- Open Acquisitions from the sidebar.
- Open Wishlist for filterable acquisition cards or switch to the compact Shopping view. Select several definitions and choose Acquire selected to review one shared acquisition batch before any records are created.
- Download the wishlist as CSV or a branded PDF using the same collection-scoped data and public privacy rules.
- Use Add acquisition target to create a research or wishlist definition with status, priority, target price, desired specimen size, desired location, preferred sellers and sales channels, other vendor notes, interest notes, and research summary.
- Filter by status, search researched plants, and sort by priority, recent observations, price, or name when shopping or planning.
- Add Research Journal entries for chronological notes, URLs, citations, and the reasoning behind the target.
- Use Seen at... to record the seller, sales channel, observed price, size, condition, availability, and notes.
- Open Provenance to create reusable upstream sources, sellers, sales channels, and manager-defined sales-channel types.
- On an observation, select who the plant came from and how it was sold or transferred. Use Acquire from this observation to prefill known provenance, price, and specimen size.
- Use Acquire to create a permanent acquisition record, add an ordered source chain with roles, choose the resulting instance type, and optionally create one or more Plant Instances with generated IDs.
- Enter the supplied acquisition label during acquisition when the nursery, seller, or source label should be preserved on each created specimen.
- Choose whether an acquisition fulfills the intent, keeps it active, or marks it as a repeat-purchase target.

### Notes

- Acquisition status is stored on the Plant Definition and remains editable even after specimens exist, so owning one plant does not automatically remove future acquisition intent.
- Acquisition Records are permanent historical records and can represent one plant, many plants, or a purchase/reservation that does not create Plant Instances yet.
- Acquisition labels belong to Plant Instances, not Plant Definitions, because specimens of the same taxon may arrive under different labels.
- Sources identify upstream origin. Sellers identify who actually sold or transferred the plant. Sales Channels identify how that seller transacted, such as a website, marketplace profile, retail store, nursery, show, social account, or auction.
- Seller ratings, experience notes, and sales-channel addresses are collection-private. Source, seller, and sales-channel public visibility each default off.
- The Provenance cleanup panel merges duplicates, converts older outlet records with an affected-record preview, and only offers permanent deletion for records with no references.
- Purchase History is the canonical acquisition browser. Wishlist and research records remain planning tools.
- From a Plant Instance, use Manage acquisition to edit its date, supplied label, seller, sales channel, source chain, price, size, and notes. Saving creates a linked acquisition record automatically when an older specimen does not have one.
- Archived provenance records remain visible on historical acquisitions but are not offered for new records. Managers can merge duplicates without breaking dependent history.
- Collection Settings includes Acquisition visibility. It defaults to Private; public collection visitors only see the pipeline when managers explicitly set it to Public.
- Managers can enable individual public wishlist fields. Every field is off by default, and exact locations, maximum prices, private journals/notes, distributor experience data, and non-public observations stay private.
- Mark an observation Public only when its date, price, size, condition, and availability are appropriate for a public summary. Distributor details and observation notes remain private.
- ID My Plant history can add an existing local definition to the Wishlist. Unmatched results open the normal definition review form first, and nothing is saved automatically.
- Magic Fill can show a sourced acquisition-planning draft and compare general requirements with Location Environment Profiles. Choose which supported fields to apply; it never changes wishlist status or priority.
- Plant ID hover previews include acquisition status and target details when the linked plant definition has acquisition intent.

## Plant Instances

Plant instances are the actual specimens in a collection. Each instance receives a generated plant ID, status, hierarchical Location, acquisition details, source, notes, photos, bloom records, propagation relationships, sport review, care history, reminders, follows, and a Plant Health Timeline.

App route: `/instances`

![Plant Instances](../public/manual/screenshots/plant-instances.png)

### How It Is Used

- Open Plant Instances and choose Add plant instance.
- Select a plant definition with the cascading Genus, Species, Hybrid, and Cultivar picker, then enter specimen details such as lifecycle type, dates, acquisition label, Location, source, distributor, stock number, and notes.
- Open a specimen detail page to review identity, photos, Plant Health Timeline, husbandry summary, sport status, follows, children, notes, reminders, bloom tracker, and archive actions.
- Use the Plant Health Timeline to scan accession, propagation, care, condition, bloom, photo, note, reminder, archive, and sport activity in a compact strip, then open the Life Story list for grouped deterministic history.
- Use the generated QR label to open the specimen record quickly from a printed label.
- While signed in, tap Scan QR code beside the mobile menu or desktop branding to open the integrated scanner. Plant and location labels open automatically inside AxilDB with normal record access checks; scanning never records care.
- If camera access is unavailable, choose Photo to decode an existing image locally, or Enter accession ID manually for an exact plant ID or location code. Multiple matching records or photo labels show a choice. Photos selected for scanning are not uploaded.
- On active specimen pages, use the circular Water or Fertilize button beside the plant ID to record care immediately. Watering can be recorded early or on a Quiet Day; the next routine due date uses the actual care baseline.
- A check on the water or fertilizer icon means care was recorded today. Activate it to explicitly confirm additional care if you actually performed it again. Fertilize is hidden when its effective cadence is Not applicable; Not scheduled still allows recording care.
- Use the camera button to add a first or progress photo without leaving the specimen page. A small exclamation badge indicates that this instance has no photos yet. Existing representative photos are preserved unless explicitly changed.
- Give sunshine to plant instances as a quiet appreciation/bookmark marker, then use Most sunshine or Least sunshine sorting when reviewing instance lists.
- Use Mark established on Seed, Corm, or Tissue culture specimens once they reach normal growth, choosing Mother or Propagation as the new current lifecycle type.
- Use the plant ID refresh action when the current ID no longer matches the generated ID format after type or date changes.
- Use Green Thumb assist for one focused care question per specimen per day when AI is enabled for the collection.
- Filter the instance list by Genus and Species from the linked plant definition, Location with optional child locations, Plant Tag, lifecycle type, and substrate details.
- Plant Tag filters are inherited from linked definitions; specimen cards and plant ID previews show a compact inherited tag row.
- Review quarantine status from the specimen page. Gardeners can start, update, release, or cancel quarantine records manually.
- Managers can check two or more active specimens with the same definition and choose Pot together, or start from an individual specimen. Review the survivor, current metadata sources, merge date, reason, and irreversible confirmation before completing the merge.

### Notes

- The scanner requires HTTPS for camera access and prefers the rear camera. The larger camera view uses one compact toolbar, with permission/privacy help behind its information button and Restart camera shown only for recovery. Flashlight and camera switching appear only when supported. The app remembers your camera choice, but browser/OS permission persistence cannot be forced. Closing or backgrounding the scanner stops camera capture. Allow camera permission in your browser settings if it was denied.
- Quick Care requires logger access or higher and has no general Undo. Use the detailed care workflow for fertilizer recipe and dose information; Quick Fertilize does not invent those details or record watering.
- Plant IDs are generated from the plant definition and relevant date context, then made unique inside the collection.
- Seed, Corm, and Tissue culture are transitional Plant Instance types. They describe the current physical state of one accession; parentage and origin method still belong in Propagation records.
- Seed IDs use SD, corm IDs use CO, and tissue culture IDs use TC. Blank-species cultivar names use genus+cultivar segments without inventing sp.; explicit sp. remains a separate unknown-species token.
- The Plant Definition picker only selects existing definitions. The Species step shows No species / genus-level cultivar for an intentionally blank Species and sp. - species unknown when the definition explicitly records sp.
- Plant ID links in briefings, care lists, location views, recent activity, and related-specimen sections show compact hover/focus previews with a thumbnail and key status. On touch screens, tap once to preview and use Open plant inside the card to navigate.
- Locations show stable codes and breadcrumb paths. A plant has one canonical current Location relationship.
- Active quarantine records show on specimen pages and plant cards, and their target release dates create care queue review items.
- Acquired propagation is for purchased or received cuttings, leaf props, starter plugs, and similar plants without an internal parent record. Seed, Corm, and Tissue culture specimens get type-aware lifecycle dates and establishment checks.
- Timeline v1 uses existing records and includes plant location moves plus quarantine start, update, release, and cancellation events. Dedicated label-change, restore, and sport-transition events are future data-source candidates.
- A Pot Together survivor keeps its Plant ID, QR code, URLs, and future care lifecycle. Constituent IDs remain searchable and their old QR codes open read-only historical records linked to the survivor.
- The survivor timeline combines constituent notes, photos, care, bloom, lineage, and other records in chronological order with the original Plant ID shown. Open conditions, active treatment plans, active blooms, and active quarantine records move to the survivor with origin notes; old reminders are paused.

### Warnings

- Pot Together is permanent. If a combined planting is later divided, record the resulting plants through propagation rather than trying to split the historical merge.

## Locations

Locations map rooms, cabinets, shelves, greenhouses, benches, and other spaces as a collection-scoped hierarchy.

App route: `/locations`

![Locations](../public/manual/screenshots/locations.png)

### How It Is Used

- Open Locations from the sidebar.
- Managers can create location types such as Room, Cabinet, Shelf, or Greenhouse.
- Managers can create locations from Locations or plant forms, choose a parent location, edit the hierarchy, drag/reorder/reparent locations, and archive empty locations.
- Managers can regenerate a location code after changing the location type when the current code no longer matches the type abbreviation.
- Gardeners can move plants between existing active locations one at a time, drag plants onto locations, or use batch move preview for direct-only or direct-plus-nested moves.
- Open a location detail page to see parent location, breadcrumbs, child locations, direct plants, and nested plants separately.
- Open Environment on a location to review effective inherited conditions. Managers can add local temperature, humidity, light, photoperiod, airflow, stability, equipment, and measurement details.
- Add structured environmental requirements to a plant definition husbandry guide. A specimen can override only the values that differ.
- Review the advisory compatibility panel while planning an acquisition, viewing a specimen, or moving plants. Cautions do not block a move, but AxilDB asks for acknowledgment and records it.
- Use quarantine-type locations to group isolated plants, then start plant-level quarantine records from specimen pages.
- Use QR label actions to print location labels through the existing bulk label PDF workflow.

### Notes

- Location codes are generated from the location type abbreviation and remain stable after creation.
- Location QR labels include the collection name, location name, code, type, and breadcrumb when space allows.
- Batch moves require preview and confirmation, then write one move-history row per plant.
- Blank environmental fields inherit from the nearest configured parent location. The effective profile always identifies whether a value is local or inherited and where it came from.
- Missing environmental or husbandry data is reported as Not enough information, never as a conflict. Measurements older than one year are marked stale.
- Compatibility is deterministic decision support, not an AI diagnosis or a guarantee. Seasonal changes and current measurements still need human judgment.
- Drag/drop is an enhancement. Dropdown and button controls remain available for mobile and keyboard workflows.
- Dragging a plant into a quarantine-type location prompts to start quarantine, move only, or cancel; it does not automatically create a quarantine record.
- The canonical-location migration matches unique legacy names and creates clearly marked Legacy Imported Location reconciliation records when no safe match exists.

### Warnings

- Archived locations cannot be selected for new plant moves.
- Move plants and child locations before archiving a location.

## Photos and Gallery

Photos provide visual evidence for specimens, blooms, and plant definitions. The gallery provides a collection-wide browser with full-screen viewing, while background moderation keeps unsafe uploads away from public and normal member views.

App route: `/gallery`

![Photos and Gallery](../public/manual/screenshots/gallery.png)

### How It Is Used

- Upload specimen photos from a plant instance detail page.
- Set a specimen cover photo to control list/card presentation.
- Set a specimen photo as type photo when it should represent the plant definition.
- Upload plant definition type images directly when the best representative image comes from a trusted reference source.
- Upload bloom photos from bloom records.
- Use Gallery to browse specimen, bloom, and definition images and open larger versions.
- Use photo framing controls to crop or set a center-bias point for card and preview layouts.

### Notes

- Uploads are resized to a maximum dimension to reduce storage use while preserving useful detail.
- Framing metadata is used by cards and previews so important plant details stay centered.
- Source and source URL fields help document reference images used for plant definition type images.
- When image moderation is enabled, uploads complete immediately and a background worker checks them in two layers: OpenAI Moderation for unsafe content first, then a plant-content vision check only if the safety layer passes.
- If you leave a photo caption blank, the plant-content vision check may add a short AI caption from the same analysis response. Captions you enter yourself are preserved exactly.
- Unsafe images are censored from normal users and public visitors until a server admin reviews them. Images with no detected plant content create an Account review item; uncertain plant-content images ask the uploader, “We’re not sure this image contains a plant. Continue anyway?”
- Server admins review censored images from Server Management. Uploader-facing review items remain collection-scoped and do not expose unrelated users or collections.

### Warnings

- Only use images you have rights to use. Record image source details when importing reference images.
- Image moderation sends the uploaded image and minimal classification/check prompts to OpenAI. It does not send user emails, membership data, unrelated collection records, or saved specimen history.

## Plant Husbandry

Husbandry guides capture care guidance for plant definitions and allow specimen-specific local overrides where one plant needs special treatment.

App route: `/plants`

![Plant Husbandry](../public/manual/screenshots/husbandry.png)

### How It Is Used

- Open a plant definition and use the Husbandry panel to create, link, fork, edit, or delete a guide.
- Use Care Cadences on the definition husbandry or edit page to schedule watering, fertilizing, repotting, pest inspection, general inspection, and optional pruning. Choose days, weeks, months, or years; each activity may be left unscheduled.
- Care Cadences uses compact activity tiles: select a tile to edit only that activity, or Edit all to review every interval. The grid adapts to the available width. Values stay in the units you chose; specimen tiles retain inherited, custom and disabled context.
- Fertilizing shows Recipe required until an active recipe is assigned; its tile opens the existing assignment interface. Editors support keyboard focus, Escape/Cancel, inline validation and retry without losing your draft. Single-activity edits preserve unrelated schedules.
- Magic Fill husbandry and Research now can derive missing care cadence proposals using shared botanical context. These are saved separately; existing configured cadences and specimen overrides remain authoritative. Server administrators may select Magic Fill recommendations to approve explicitly.
- Server Management → Care Cadence Research provides Research, Review and History tabs. Research Missing Cadences submits priority background jobs through AI Curator with its existing budgets and limits; progress survives refresh and container restarts. Active collections must enable AI features and AI Curator.
- The dashboard Open review items panel shows actionable Care cadence suggestions alongside AI Curator suggestions for server administrators. Counts represent individual recommendations in the current collection, sorted by backlog size. Open the cadence card to review that collection; bulk approval respects its collection filter. Blocked and resolved proposals remain in History. Unavailable counts are labeled rather than treated as zero.
- Review grouped recommendations or use the compact filtered table. Approve individually, edit the approved interval while preserving the original, or Reject. Approve All Eligible shows actual recommendation and definition counts before confirmation and rechecks every item, reporting approvals and skips separately.
- AI research and Magic Fill may recommend Not applicable for Fertilizing, Repotting and Pruning when no recurring schedule applies. A scheduled fertilizing recommendation needs an active assigned recipe; a justified N/A recommendation does not. Both kinds require approval. Insufficient-information findings stay unresolved. Resolved scheduled and N/A decisions are excluded from routine research and explicit Re-research.
- Recover previous cadence data creates reviewable proposals from retained explicit historical husbandry intervals. It skips ambiguous prose and existing configured values and labels results Recovered from previous cadence data. It does not restore backups or recreate old generic runtime guesses.
- Instances inherit current definition decisions automatically. Choose a Custom cadence, eligible Not applicable, or Not scheduled override. Reset to definition removes the override and restores live inheritance. Not applicable means no recurring schedule applies; it never prohibits logging occasional manual care.
- A complete care schedule has scheduled Watering, Pest inspection and General inspection, plus Scheduled or Not applicable decisions for Fertilizing, Repotting and Pruning. Missing decisions and disabled overrides remain unresolved. Completeness is informational and does not block saving a plant.
- Scheduled fertilizing requires an active recipe assigned directly to the plant definition, including for instance overrides. Disable all dependent fertilizing cadences before removing or archiving its final recipe.
- Next due dates use the latest completed matching care activity plus the effective cadence. Early completion starts a fresh interval; cadence edits never rewrite history. Calendar months and years clamp to the last valid day of the target month in your timezone.
- Seasonal Repotting: server admins manage named month/day windows from Server Management. Assign a primary and optional alternate on a Plant Definition. Care → Repotting Planner schedules individual instances for an annual window; the primary wins when it begins within three calendar months of the earlier alternate. Queueing handles an assessment without recording completed repotting. Use Mark Repotted only after the work is done; select substrate and actual completion details. Existing bookings retain their year when definitions change. N/A cadence still permits manual planning.
- Husbandry Repotting Interval reflects the effective care cadence, with legacy interval text preserved as guidance. Edit the cadence instead of maintaining a second interval. Curator and Magic Fill window recommendations require explicit approval, with independent primary/alternate evidence and confidence; stale assignments or window dates require new research. Partial approval is available through Advanced edit by clearing alternateWindowId.
- Scheduled care does not require a previous completion. Initial due dates use cadence activation and collection lifecycle dates; existing completed care remains the normal basis. You can still set an explicit due date in the cadence editor or Care Schedule Sync. Quiet Days and snoozes remain effective.
- Use Edit Instance and View Plant Definition in the specimen header to reach the existing editor and the definition husbandry page.
- Use Magic Fill husbandry to draft the structured care guide with one AI call when AI is enabled. Existing guide data triggers the shared Fill Missing Only / Replace All Fields choice, and generated husbandry is previewed before you explicitly save it.
- Edit individual husbandry fields inline with the edit controls next to each field instead of working through one large form.
- Use Fertilizers from the Admin sidebar to define collection-scoped fertilizer products and recipes, then assign a recipe and cadence from the plant definition husbandry panel.
- On fertilizer products, record structured guaranteed-analysis percentages for NPK, secondary nutrients, and micronutrients. Use guaranteed-analysis notes for chelated forms, unusual nutrients, or label text that does not fit a numeric field.
- Record manufacturer feed rate on the product, then use recipe dilution/strength fields for the collection’s actual mix. Product label rate and recipe strength are intentionally separate.
- Link a definition to another definition’s guide when care is identical, or make a local copy when it diverges.
- On a specimen detail page, use override controls next to inherited husbandry values for local adjustments, including specimen-level fertilizer recipe, cadence, or disabled fertilizing.

### Notes

- Quick summary fields are standardized for consistent water, light, and toxicity badges.
- Summary badges use standardized colors and icons for watering, light, and toxicity.
- Full guides are grouped by care sections so future care sheets can include only selected topics.
- Magic Fill product data can draft guaranteed analysis, label feed rate, source URL/name, and confidence from public product-label or manufacturer information. If managed fields are populated, choose whether to fill only blanks or replace the managed fields. It does not save automatically; apply the draft, review it, then save.
- Magic Fill husbandry can recommend an existing active fertilizer recipe or queue a new fertilizer recipe draft, but the recommendation is not applied until you choose it and save.

### Warnings

- Husbandry is collection-local in this version. Linked guides cannot cross collections.

## Substrates and Potting History

The Substrate Library keeps reusable components, versioned recipes, plant recommendations, current specimen substrate, and repotting history together without treating substrate as inventory.

App route: `/substrates`

### How It Is Used

- Open Substrates from the collection sidebar to browse the starter component and recipe library, create local records, and review usage.
- Use the shared color-and-pattern composition bars to scan recipes, then open Compare recipe versions to review two to four formulations side by side.
- Build a recipe draft by percentage by volume. The component total must equal exactly 100% before the version can be activated.
- Edit a component to choose its color, pattern, short label, and visual family, or reset it to its deterministic default visual.
- Create a new version when a formulation changes. Activated and historical versions remain read-only so existing plant and care records keep their exact formulation.
- On a Plant Definition, rank one or more recipe versions as Preferred, Recommended, Acceptable, or Special purpose.
- On a Plant Instance, record the current recipe version or choose Received Substrate, Custom / Unknown Mix, No Substrate, or Unknown. Each change adds a history entry.
- Use Bulk care by location for a reviewed multi-plant repot. Repotting assessments use the configured effective care cadence; seasonal scheduling does not itself record repotting.
- Use the recipe and plant-history CSV exports for formulation and Received Substrate review.

### Notes

- Each collection has its own library. Starter records can be archived or extended without changing another collection.
- Patterns supplement color across recipe, plant, search, Care Queue, and Magic Fill views and remain useful in monochrome print.
- Visual identity is presentation metadata. Editing it does not create a recipe version or change historical formulation data.
- Acquired plants default to Received Substrate when the exact seller mix is unknown.
- Magic Fill husbandry can suggest ranked existing recipes or prepare a new recipe draft, but it never assigns or activates one automatically.
- Green Thumb may consider current substrate, recent changes, and recommendations as context. It treats correlations cautiously and does not diagnose solely from substrate.

### Warnings

- Recipe percentages are horticultural formulation records, not inventory quantities or exact chemical calculations.
- Published recipe versions are immutable. Correct or refine them with a new version.

## Care Queue and Green Thumb

The Care Queue answers “what needs attention today, and why?” by combining husbandry guidance, watering history, propagation stage, open conditions, bloom follow-ups, pest checks, and manual reminders.

App route: `/care`

![Care Queue and Green Thumb](../public/manual/screenshots/care-queue.png)

### How It Is Used

- Open Care Queue from the sidebar to review today’s tasks, overdue work, watering, fertilizing, repotting, treatment plan steps, propagation checks, health issues, pest checks, bloom follow-ups, custom reminders, and completed care.
- Care due on a local calendar day is available from midnight in the configured timezone. Overdue work remains visible; explicit dates and snoozes are respected. Exact care-history timestamps are unchanged.
- The Care Queue puts actionable tasks before planning. Open Review workflow to inspect a stage or answer an evaluation. The Care forecast follows the queue.
- Open View next to Search to change grouping and location order immediately. Signed-in users can remember the last-used view or save a fixed default for each collection. Save current view as default enables that startup mode; Restore applies it now; Reset clears only this personal view. Search, category and location filters are temporary.
- Attention counts outstanding health checks and quarantine reviews, including future routine inspections and condition follow-ups. It counts tasks, not unhealthy plants, and ignores current filters. Tap the information icon for details.
- Search and View share a compact toolbar. Submit with the search icon or keyboard. View closes on an outside tap, Escape, Close or successful explicit save; success feedback disappears automatically and failed saves retain your choices.
- Complete visible care reviews the actual outstanding tasks in a filtered location group, even when collapsed. Select only care you performed, across categories; add shared or task notes and required repotting details. Treatment, condition and quarantine decisions use their task links. Batches of up to 100 tasks are atomic: a failure records no partial batch. Retry the same selection safely or refresh a stale review. Bulk care by location remains the separate proactive single-category workflow.
- The Care forecast on the dashboard and Care Queue shows today plus six days, care-type counts, overdue carryover and Quiet Days. Select a date to inspect projected work. Counts assume care is completed on time and update when actual care changes.
- Collection managers can set, remove or move Quiet Days from the forecast. Review the revised workload and scheduling conflicts before confirming. A Quiet Day tomorrow warns when watering assessments need attention today. Incomplete advanced care remains outstanding; check substrate moisture before watering.
- Use the dynamic Location chips to focus on one physical area. In All locations, work is grouped into collapsible Location sections with due, overdue, and care-type counts.
- Choose Parent grouped for room-by-room rounds, Flat paths for one section per exact Location, or Full hierarchy for an indented tree view. Use Complete visible care for a location. Start new protocols from Workflows.
- Expand a repot task to compare the current substrate with the top-ranked recommendation, then record the new recipe or explicit non-recipe substrate state when completing it.
- Complete or snooze generated care tasks from the queue. Confirmed actions respond immediately while saving in the background, so you can continue with other plants.
- If saving fails, the affected item and its form details return with a Retry message. If the result cannot be confirmed, use Check again to safely retry the same request without creating duplicate care records.
- Queue totals and location counts update immediately. Pending actions remain consistent when switching filters or navigating to the weekly checklist; the queue reconciles with saved care after requests settle.
- For condition-related queue items, use the condition actions to resolve the condition, update severity/status/follow-up details, or mark that it still needs attention with a follow-up date.
- Use Bulk care by location to record one care event per selected plant in a location, with direct-only or nested-location scope and a required review step before submit. Fertilizing bulk care can include a recipe, strength, dose, and water volume. The review shows same-day care in your configured timezone and excludes equivalent completed care by default. Expand the exclusions to see existing records, or explicitly include already-completed plants for intentional repeat care. Fertilizer matching respects the selected recipe; free-form Other care is not automatically matched. The server rechecks eligibility at submission and reports actual created and skipped counts.
- Open Bulk care from a location detail page when you want the location preselected.
- Use Care Schedule Sync from the Care Queue, Plant Instances, or a location detail page to align selected plants and care types, including fertilizing, to a new next-due date without recording completed care. Optionally sync cadence days at the same time when a group should share the same interval.
- Use per-plant overrides for individual notes, results, or skip reasons while keeping shared task details on the batch.
- Open Weekly checklist to group overdue, due, and upcoming care by location for a printable work session.
- Open a specimen to log watering, add conditions such as wilting or pests, resolve conditions, and review recent care history.
- Use Green Thumb assist on a specimen to ask one concise care question per day with plant identity, husbandry, recent care history, relevant saved collection treatments, aggregate local outcomes, and optional photo context.
- Delete a Green Thumb care note if the response was not useful.

### Notes

- Generated care tasks are dynamic; completed care is stored as care events.
- Condition actions update the linked condition record and add care-event history. Ordinary care completion does not silently resolve an open condition.
- Bulk care completes only matching due or overdue care queue items for the selected plants; unrelated queue items are left alone.
- Care Schedule Sync changes future scheduling only. By default it aligns next-due dates; when Sync cadence as well is selected, it also writes a cadence override for the selected care types. It creates an auditable batch and item record, but it does not create care events or remove historical care.
- Collection managers can define Quiet Days from Collection Settings. Restrictions apply to the location and all sublocations. Routine care can move earlier or later. Snoozes and explicit dates only move forward. When no safe date fits, review the conflict in the forecast. Missed work stays in Overdue and returns to Today’s Care on the next working day.
- Manual reminders continue to send email and are also merged into the queue when due.
- Green Thumb requests are limited per specimen and per collection to control AI usage.

### Warnings

- Green Thumb responses are care suggestions, not guaranteed diagnoses. Review the plant directly before treating pests, disease, toxicity, or severe decline.

## Treatment Management

Treatment Management keeps reusable treatment instructions, physical products, safety requirements, plans, actual applications, and observed outcomes together without replacing product labels or professional guidance.

App route: `/treatments`

### How It Is Used

- Gardeners and managers can open Treatments from the Admin sidebar to create collection-scoped treatments and products, set applicable condition types, link products, and record deterministic safety details.
- Start a treatment plan from Treatment Management, Care Queue condition actions, Green Thumb, or an open condition on a specimen. Choose generated dates or review a custom step draft before starting. Active steps can be edited, added, or skipped with a reason; photo steps require an uploaded image, and quarantine steps update the specimen quarantine record.
- Loggers can record ordinary treatment steps from the Care Queue. Advancing an enrolled regimen requires a gardener or manager with two-factor authentication. Application steps require actual amount, unit, water volume, strength, method, product, notes, and safety acknowledgement where warnings apply.
- Use Record one-off treatment when an application does not need a plan. Link it to an open condition when applicable.
- Use Batch application to filter active specimens by location and descendants, condition, severity, quarantine, or search. Enter the preparation total once. Leave individual doses blank when unknown. Choose the matching plan step for each plant you treated and confirm the actual applications. Leaving a step unselected keeps it pending.
- If an enrolled application was recorded but never occurred, a manager can open the treatment plan and choose Void an application entered in error. Verify the accession and date, explain the error and confirm. This removes one application from counts and interval checks. The original record and shared preparation remain available. Review the linked workflow before planning more work. Use a correction for a treatment that actually occurred.
- Record one or more follow-up outcomes for each application, then complete the plan with a final condition outcome and effectiveness rating after all required steps are complete.
- Closing a plan includes a linked-condition review. Resolve it, retain it with an updated severity and follow-up, and optionally create a reminder. Completed plans can be duplicated or amended with a required reason.
- Review plans and application history from each specimen. Treatment events also appear on the Plant Health Timeline.
- Use Treatment reports for usage, active work, adverse reactions, conservative outcome summaries, and CSV export with explicit units. Small samples are labeled and percentages are withheld until the sample is large enough.

### Notes

- Treatment defaults are reference values only. AxilDB stores actual application values separately and snapshots the treatment instructions and safety details so later library edits do not rewrite history.
- Care Queue treatment items point back to their plan and do not masquerade as ordinary one-click care completion.
- Treatment definitions used by active plans require explicit confirmation before archival. Existing plans and historical snapshots remain intact.
- Treatment library, plan, application, report, and search data is available only to authenticated collection members; public collection pages do not expose internal treatment records.
- Effectiveness labels summarize the collection’s completed plans and adverse-reaction records. They are descriptive local history, not scientific evidence.
- Green Thumb receives only relevant active treatment metadata and aggregate local outcomes. It may point to saved options, but it never applies or schedules a treatment automatically.
- Library changes, plan lifecycle changes, applications, and outcomes produce collection audit and domain-event history.

### Warnings

- Always verify the current product label, local regulations, compatibility, dose, PPE, ventilation, environmental conditions, and re-entry interval before application.
- Minimum-interval, quarantine, bloom, indoor-use, ventilation, and plant-tag cautions are deterministic prompts. They do not guarantee safety or suitability.
- Application and outcome records are historical. Correct mistakes with an explicit correction note rather than silently treating old records as current instructions.

## Workflows

A protocol follows each accession through its own stages. Plants in one campaign may reach the same milestone on different dates.

App route: `/workflows`

### How It Is Used

- Open Workflows and select Protocol library. A collection manager can add an example, duplicate a draft, or edit its stages.
- Review the timing anchor, actions, temporary settings and transition for every stage. Use the projected dates to check your assumptions, then save the draft. Publish creates a new revision.
- Choose Enroll accessions. Select individual plants, a location, a tag or a plant definition. Review the exact list and exclusions before activation. Later moves leave membership unchanged.
- Open a campaign heading to see distinct accessions and enrollments. Expand Stage and activation distributions to open the matching current or historical records. In History, filter by Retired to review disputed enrollments closed by a manager.
- Gardeners and managers can expand Latest reported outcome per application in a treatment campaign. Each application counts once. An unknown result means someone recorded an assessment. No outcome recorded means there is no assessment.
- Open an enrollment and expand Milestones for this visit to compare completed work with waivers and remaining tasks. Elapsed time includes pauses. Projected next milestone shows where each evaluation answer leads.
- Use the Care Queue for daily work. Record watering, inspections, movements and actual treatment applications in their normal forms. Check progress after event processing. Never repeat physical work to clear a pending task.
- Answer evaluations from the accession’s workflow. Choose Uncertain when the observation is inconclusive. Review the configured branch before submitting.
- For a treatment with a readiness check, choose Ready only after assessing the plant. The first application delay starts then. Not ready and Uncertain both schedule a new assessment. Neither records an application.
- Review the linked condition before recording an application. A closed condition needs review. A treatment without a follow-up can finish with its outcome unknown. Record recovery separately and keep quarantine in place until its own release criteria are met.
- When corrected evidence requires review, a manager can inspect the affected occurrence and later visits. Accept an eligible corrected watering date to recalculate timing. Retire a disputed enrollment to stop progression and retain the original records. Retirement does not undo a treatment.
- To delay a pending treatment, a manager can open the active accession in Workflows and choose Postpone this application. Enter a later time in the displayed time zone and a reason. Review the revised date before applying. This records a schedule change only.
- Pause removes temporary settings. Review overdue tasks before resuming. Original dates remain fixed. Cancellation ends the enrollment and retains its evidence.

### Notes

- Temporary care applies only during the owning stage. When it ends, current underlying settings take effect. Moisture guidance is qualitative.
- Published revisions stay fixed for existing enrollments. Review any proposed migration individually. Incompatible changes require continuing the original or explicitly starting over.
- Managers can review old checklists under Historical checklists. Retiring a checklist preserves the original evidence.
- A composite integration operation groups changes for one review. It does not enroll plants in a botanical Workflow. A qualifying care record from that operation can still satisfy an existing obligation.

### Warnings

- An approval or projected date cannot establish that physical work occurred. Confirm only work actually performed.
- If another open plan uses the same recipe or product, review it under Treatments. Paused and blocked plans still count. Resolve the overlap before retrying. For a group, review each accession and submit only the plants actually treated.
- Check the label, recipe, interval, product and warnings before treatment. Completing a regimen does not establish recovery. Review any corrected evidence before continuing.

## Weekly Greenhouse Checklist

The Weekly Greenhouse Checklist turns due and upcoming care queue work into a location-grouped checklist for watering, pest checks, propagation follow-ups, bloom checks, health checks, and custom reminders.

App route: `/care/checklist`

![Weekly Greenhouse Checklist](../public/manual/screenshots/weekly-checklist.png)

### How It Is Used

- Open Care Queue, then choose Weekly checklist.
- Review tasks grouped by location with photos, plant IDs, due dates, and reasons.
- Use View to open the plant record, Complete to log finished care, or Snooze to move a task forward.
- Save the checklist as a printable care sheet when you want a stable handout or PDF.

### Notes

- The checklist uses the same care engine as Care Queue, so husbandry, local overrides, recent care events, open conditions, and acquired propagation age all affect what appears.
- Saved checklists can be found in Care Sheets.

## Care Sheets and Plant Sitter Mode

Care Sheets package selected specimens, husbandry sections, photos, quick badges, and tasks into printable guides, weekly checklists, or limited plant-sitter sessions.

App route: `/care-sheets`

![Care Sheets and Plant Sitter Mode](../public/manual/screenshots/care-sheets.png)

### How It Is Used

- Open Care Sheets from the sidebar.
- Create a new care sheet, weekly checklist, or plant sitter plan.
- Select specimens, choose husbandry sections, and set print or sitter-session options.
- Open a saved care sheet to review the web view, download the PDF, copy a tokenized sitter link, revoke access, or delete the sheet.
- Use plant sitter links when someone needs limited access to selected plants and tasks without a full account.

### Notes

- Care sheets merge definition-level husbandry with plant-specific local overrides and mark local adjustments where they differ.
- Sitter links expose only the selected plants and tasks, expire automatically, and can be revoked.
- Deleting a care sheet removes that saved package; it does not delete the underlying plants, photos, husbandry, or care history.

### Warnings

- Tokenized sitter links can expose selected private collection data to anyone who has the link until the token expires or is revoked.

## Collection Exhibits

Collection Exhibits are curated, read-only public or unlisted showcase pages made from selected specimens and grouped by plant definition.

App route: `/exhibits`

![Collection Exhibits](../public/manual/screenshots/collection-exhibits.png)

### How It Is Used

- Open Collection Exhibits from the Admin section of the sidebar.
- Gardeners can create draft exhibits, edit title/intro text, choose a cover photo, and control which public-safe sections appear.
- Use the Exhibit Builder to search, sort, or group available plants, then add specimens with the plus button or by dragging them into the Exhibit Plants pane.
- Drag Exhibit Plant cards to change presentation order. Featured stars, captions, add/remove actions, and ordering save automatically as you curate.
- Wishlist definitions can be selected separately for a Planned Acquisitions section. They have their own order, featured state, and caption and do not create or impersonate specimen records.
- Managers can publish or unpublish exhibits, copy/open the public share link, review subscriber totals and subscriber status, and send manual update emails.
- Guests can view a published exhibit without an account and can subscribe to updates by confirming a double opt-in email.
- Use Print / save PDF for browser printing or Download PDF for a generated botanical booklet-style PDF.

### Notes

- Published exhibits can be public or unlisted. Unlisted links include a token and should be treated like share links.
- Sensitive specimen notes, care notes, and condition details are off by default and only appear when explicitly enabled in the exhibit editor.
- Images are filtered through public-safe moderation flags before display.
- Basics, visibility toggles, image mode, and update digest settings still use the Save exhibit button.
- Daily and weekly automatic update digests are sent by the scheduled reminders worker when public-safe selected changes are detected.
- Manual updates can include a detected-change summary since the last sent exhibit update.
- Enable Show Plant Tags when an exhibit should include them. Public exhibits include only active tags explicitly marked public by the collection.

### Warnings

- A published exhibit can expose selected private collection data to anyone with the public or unlisted link until it is unpublished, revoked, or expired.

## Propagations and Lineage Graphs

Propagation records connect parent specimens to child specimens and preserve the context for divisions, cuttings, leaves, rhizomes, seed, corm, tissue culture, sport lines, and other propagation methods.

App route: `/propagations`

![Propagations and Lineage Graphs](../public/manual/screenshots/propagations.png)

### How It Is Used

- Open Propagations and use Add propagation to record a propagation event.
- Select parent specimens, propagation method, date, resulting child instance type, status, and notes.
- Use Lineage Graphs to search for a specimen and view its connected tree.
- Select nodes in the graph to change focus and follow ancestry and descendants.
- Use Acquired propagation for starter plants or leaf props obtained from outside the collection.

### Notes

- Lineage graph connectors use different styles for propagation methods where possible.
- Seed, corm, and tissue-culture child instances still use the same parent/child propagation graph; AxilDB does not add duplicate parentage fields to Plant Instances.
- Transferred specimens preserve relevant transfer notes, but cross-collection lineage links are not created.

## Bloom Tracker

Bloom tracking records bloom starts, first bloom flags, peak dates, flower counts, closure dates, notes, and bloom photos.

App route: `/blooms`

![Bloom Tracker](../public/manual/screenshots/blooms.png)

### How It Is Used

- Open a plant instance and use Bloom tracker to open a new bloom event.
- Later, update the bloom record with peak date, flower count, closure date, notes, and photos.
- Open Bloom Tracker from the sidebar to browse bloom events as cards.

### Notes

- Bloom cards use selected bloom/specimen photos when available and placeholders otherwise.
- If a collection has no blooms yet, the Bloom Tracker shows an empty-state prompt instead of a blank page.

## Sport Review

Sport review tracks suspected mutations, candidate sport lines, reverted specimens, and stable sport evidence through propagation generations.

App route: `/sports`

![Sport Review](../public/manual/screenshots/sports.png)

### How It Is Used

- Open a plant instance and use Sport / mutation when a plant appears different from its expected cultivar or species.
- Mark suspected sports with observation notes.
- Review candidate and suspected sports from Sport Review.
- Mark descendants as propagated true, reverted, or stable as evidence accumulates.

### Notes

- Reverted status cancels a sport line for descendants that return to the original cultivar behavior.
- Stable sport workflows can create a new cultivar definition when evidence supports it.

## Search, Follows, and Reminders

Search finds collection records, follows send email updates for records you care about, and reminders create scheduled plant check-ins or other tasks.

App route: `/following`

![Search, Follows, and Reminders](../public/manual/screenshots/following.png)

### How It Is Used

- Use Search near the top of the sidebar to search plant IDs, names, aliases, locations, notes, sources, and husbandry text.
- Search by Plant Tag name or select several tags and choose Match any or Match all. Tag filtering remains scoped to the active collection.
- Use Follow buttons on plant definitions, specimens, and lineage-related records to subscribe to updates.
- Create reminders from specimen pages or the Reminders section.
- Manage followed records from Following and reminder history from Reminders.

### Notes

- Following requires active membership in the collection, even for public collections.
- Email links route back into the relevant collection and record after login.

## Plant Labels

Labels generate printable QR codes and plant IDs for specimen tags.

App route: `/labels`

![Plant Labels](../public/manual/screenshots/labels.png)

### How It Is Used

- Open Plant Labels to choose plants, locations, or both for label export.
- Choose a label format: 2.25 × 1.25 inch single labels, a legacy ganged print sheet, or Brother DK-2210 continuous labels.
- Choose portrait or landscape orientation independently of the label format.
- Scan a plant label QR code to open the specimen detail page, or a location label QR code to open the location detail page.
- Sort the plant selection list by plant ID or by the date the plant instance was added before exporting labels.

### Notes

- Plant labels show collection name, plant name including hybrid notation when recorded, QR code, and plant ID. Location labels show collection name, location name, type, breadcrumb when space allows, QR code, and location code.
- Private collection labels require sign-in before showing the specimen record.

## Collection Transfers and Definition Sharing

Transfers let connected collections share plant definitions and queue specimen transfers while preserving privacy boundaries.

App route: `/transfers`

![Collection Transfers and Definition Sharing](../public/manual/screenshots/transfers.png)

### How It Is Used

- Collection managers request a transfer connection by entering another collection slug.
- The target collection manager can allow, ignore, block, unblock, or remove the connection.
- Use Connect back to make a reciprocal connection when another collection has already connected to yours.
- Once a bidirectional connection exists, browse connected definitions and copy them into your collection.
- Use Share Definition from a plant definition to queue a specific definition for another connected collection.
- Gardeners and managers can request specimen transfers through active connections.
- Receivers review a summary, then accept or decline the transfer.

### Notes

- Specimen transfers copy the package into the receiving collection and archive the source specimen after acceptance.
- Pre-acceptance previews show summary/count information rather than full private data.
- Connection and transfer events can send email alerts to the relevant collection managers.

### Warnings

- Removing a transfer connection also removes pending transfer and definition-share requests attached to that connection.

## Taxonomic Authorities, Collection Tools, and Audit Log

Taxonomic Authorities identify the registries, societies, institutions, and agencies responsible for naming or cultivar registration. Structured scope rules let AxilDB match plant definitions consistently.

App route: `/taxonomic-authorities`

![Taxonomic Authorities, Collection Tools, and Audit Log](../public/manual/screenshots/collection-tools.png)

### How It Is Used

- Create an authority with its type and official website, registration, cultivar-search, membership, and external-directory links.
- Add structured scope rules. More specific ranks take precedence, so species beats genus, genus beats family, and family beats order.
- Add official publications and their purpose without copying registrar contact details that may become stale.
- Plant definitions use automatic matching by default. Choose an authority to create a durable manual override, or choose Continue without authority to dismiss the match without blocking save.
- Use Re-evaluate plant matches after changing scope. Manual overrides remain unchanged.
- Review diagnostics for unmatched or ambiguous definitions, manual overrides, missing scope rules, and malformed resource URLs.
- Use Collection Tools to seed demo data, run collection maintenance helpers, and review collection-only utilities.
- Use Audit Log to review changes made inside the current collection.

### Notes

- Magic Fill shows the likely scope match but does not create or assign authority records automatically.
- Shared imported authority records are read-only to collection managers. Official metadata can be refreshed later without replacing local overrides.
- No authority match is a valid state and never blocks saving a plant definition.

### Warnings

- Demo data tools should be used intentionally. They create realistic sample records in the current collection.
- Authority links are references to official sources. Verify the current official record before relying on registration guidance.

## Collection Activity and Historical Events

Collection Activity is the structured, collection-scoped history produced by the Unified Event Engine. Current plant, care, and workflow records remain authoritative; AxilDB is not event-sourced.

App route: `/activity`

### How It Is Used

- Open Collection Activity from the Dashboard to filter durable events by type, source, visibility, date, plant, actor, or correlation ID.
- Open an event to inspect its versioned summary and structured payload. Redacted payloads remain hidden while the immutable event envelope stays visible.
- Gardeners and managers can add a manual historical observation for a specimen. Choose the date, category, context, and visibility; the entry is always labeled Manual historical entry and does not change current plant state.
- Managers can record a correction from an event detail page. The original remains stored and links to the superseding correction.

### Notes

- Plant Health Timeline and Dashboard activity prefer domain events for new activity and keep de-duplicated legacy history during migration.
- Reconstructed events come from trustworthy timestamps in existing records and are labeled Reconstructed.
- Event visibility is explicit. A public collection does not make collection-member or staff events public.
- Audit Log remains a separate record of security-sensitive and administrative actions.

### Warnings

- Manual historical entries are observations only. Use normal edit and care workflows to change authoritative current state.

## Server Management

Server Management is restricted to server admins and covers sitewide users, collection creation and archival, validated definition review, image moderation, event processing, AI availability, AI access requests, collection requests, maintenance mode, backups, restore planning, health metrics, incident history, and usage statistics.

App route: `/server`

![Server Management](../public/manual/screenshots/server-management.png)

### How It Is Used

- Open Server Management from the admin nav when signed in as a server admin.
- Review server health, open incidents, collection usage, AI usage, pending collection and AI access requests, backup status, and storage estimates.
- Use Site Users to manage global roles and collection memberships.
- Use Server Collections to create, archive, restore, or permanently delete collections.
- Use Validated Definitions to review nominations and disputes, edit approved site-level reference definitions, and preserve reusable taxonomy outside any one collection.
- Use Image Moderation to review censored uploads, override false alarms, remove images, or remove an image and block the uploader.
- Use AI Curator to configure the autonomous botanical research worker, monitor daily/monthly spend, inspect queue health, resolve Waiting for Human jobs, and review suggestions grouped by plant definition.
- Open Server Management → Application Updates to view the running image revision, check the trusted release channel, review commits and run preflight. The first installation requires a separately installed host deployment agent; the web application cannot grant itself host deployment permissions.
- New migrations flagged by SQL screening can be reviewed and explicitly approved in Application Updates: expand the SQL, acknowledge the database risks and type the shown target revision. Approval is bound to the exact files and does not bypass mandatory backups, critical preflight checks or health verification. This needs a one-time host agent update; changed historical migrations and host topology changes still require host administration.
- Compare the current and target revisions. Run Preflight shows individual checks and the overall result. If the release changes, repeat preflight. Verify your recovery copy and allow for downtime before choosing Review Upgrade and confirming Start Upgrade.
- Queued means the host worker has yet to start. Phase II reports seven stages, including building before backup. Older agents report eight. The meter counts processed stages. Only a confirmed successful result means the host verified the upgrade. Use Current installation to check what is running now.
- The host keeps jobs and logs across browser closure and restarts. Recent logs appear beside progress on wide screens and underneath on narrow screens. Open Detailed deployment logs to pause auto-scroll, copy or download sanitized entries. Reconnecting preserves the last confirmed progress.
- Expand Deployment history and choose View job to inspect an earlier run. Requesters appear by current email when available. Open Technical details to copy full revisions or account and job identifiers. Return to the active job to resume monitoring.
- Storage and maintenance is at the bottom. Review build cache, scanner copies, Phase II deployment tags and legacy Docker images separately. Docker’s reclaimable total includes protected images. For legacy images, verify a recovery copy and review the exact tags before approval. Phase II is the supported recovery architecture. Retiring stopped Phase I app containers and retiring their image tags each require a new review, verified recovery copy and separate typed confirmation. The host protects infrastructure and at least three complete Phase II release sets. Check the measured change in free space after cleanup. Run preflight again afterward.
- A migration or health failure can require manual recovery. Application-only recovery is offered only after the previous images, configuration and unchanged live database schema are verified. Database backups are never automatically restored; any restore requires separate explicit authorization. See docs/APPLICATION_UPDATES.md for host installation, rollout, agent updates and recovery procedures.
- Use Incident History to search/filter open or resolved incidents, inspect clustered memory/disk graph markers, create manual incidents, and attach notes or postmortem details.
- Use Event Processing to review pending, processing, failed, and dead-letter counts; inspect processing attempts and safe payload details; retry failures; or mark an event ignored with a required reason.
- Use Maintenance Mode before planned downtime so public visitors and normal users see a maintenance screen while server admins retain access.
- Open Full Instance Migration under Backup & Restore for portable server exports, checksums, migration history, and host-side staged restore. Full exports stop all writers; normal maintenance mode alone is not a consistent snapshot. See docs/SERVER_MIGRATION.md.
- Use Backup Management to initiate sitewide backups, review recent runs and readable backup folders in one list, inspect manifests/artifact sizes/git commits, validate restore readiness, and generate the SSH-only restore command.
- Use backup deletion tools only when intentionally pruning server storage: individual deletion requires the exact folder name, and older-than cleanup starts with a dry-run preview before confirmation. Active and incomplete backups are skipped by default, and restore request history is retained.
- Use Restore History to document restore requests, validation results, generated commands, notes, and externally completed or cancelled restores. The web UI never executes a database or file restore.
- Use Orphaned Image Cleanup to scan uploaded image storage for files no longer referenced by database records, review the dry-run list, select files, and delete only after confirmation.

### Notes

- Collection managers do not see the full site user list.
- Validated definitions are site-level records; they can be linked by collection specimens without making them collection-owned.
- Image moderation is two-layered when enabled: unsafe-content moderation runs before plant-content vision analysis.
- AI availability can be toggled per collection by server admins, and collection managers can request AI access.
- If Curator jobs show the legacy database uniqueness failure, deploy the repair and use Retry database-blocked jobs under Waiting for Human. This processes matching jobs beyond the visible eight cards, recovers saved results without another AI request, and otherwise queues fresh bounded retries under the normal budget. Unrelated botanical and image-review blockers remain unchanged; busy or conflicting work is reported for a later retry.
- For invalid JSON or empty AI responses, deploy the response-handling fix and use Retry response-error jobs under Waiting for Human. Existing results are recovered or matching jobs requeued under the normal AI budget; unrelated blockers and refusals stay unchanged. New output-limit failures pause immediately: increase Service settings → Max tokens, save, then retry. The cap includes reasoning and visible output and is never raised automatically.
- Linked husbandry is treated as inherited care. Curator suppresses generic local husbandry, fertilizer and substrate recommendations; only explicit, evidence-backed local exceptions at 90% confidence or higher appear. These require manual follow-up: Accept preserves the live link. To diverge intentionally, open the definition and use Make local copy, then review the local care.
- Husbandry consolidation can compare complete, partial or missing independent guides. Research Now includes a bounded comparison of stable source guides; genus similarity alone never justifies sharing. Review the botanical evidence and side-by-side comparison in AI Curator, then Approve Link or Reject. Individual and confirmed batch approval recheck actual and pending dependencies and reject stale guides. Existing independent fields and an audit snapshot are retained. Restore preserved independent guide explicitly restores that archive; Make local copy instead forks current source care. Cadences, repotting windows, substrate assignments and instance overrides are not merged. Legacy dependency issues are reported without automatic rewriting.
- In Server Management → AI Curator → Service settings, review temporary provider storage separately for Curator, daily briefings and plant photos. Each starts off. Choose a supported Curator model before enabling background work. Research Now and cadence research can take up to eight hours plus time for the next worker check.
- In Models by task, refresh the available project models and choose a service default. Each background task can inherit that model or use its own. Interactive tools can retain deployment settings. Recommended choices favor compatible models with lower token prices. Changing a choice leaves submitted work on its original model.
- In Wishlist Watch, set a separate monthly budget, model, completion window and revisit interval. Minimum Wishlist Rating applies to automatic checks. Four stars includes four and five. All ratings includes unrated plants. The preview combines individual intervals and recent estimated usage. Manual requests still require permission and budget.
- While a daily briefing is pending, you can read the local summary. Photos receive immediate safety screening before deferred analysis. Review interrupted requests against provider usage before closing them. Closing charges the full reservation to the local budget.
- AI Curator has separate global model, budget, cadence, retry, and expiry settings from Magic Fill. Collections also need their own Curator participation switch enabled before they produce jobs.
- Incidents are durable operational records. Memory incidents open after three consecutive samples above warning or critical thresholds; disk incidents open on threshold crossing; metric incidents resolve automatically after three clear samples. Worker, SMTP, email backlog, AI, and moderation incidents are detected from durable worker/delivery records. Manual incidents remain until a server admin resolves them.
- Domain events are immutable domain history, while Audit Log remains the security and administrative accountability record. Server-admin redaction records a new redaction event and hides the original payload without silently rewriting it.
- Orphaned Image Cleanup only scans the upload image directory and re-checks database references immediately before deleting selected files.
- Backup manifests record deployment commit metadata from GIT_COMMIT, SOURCE_COMMIT, common provider commit variables, or git rev-parse when repository metadata is available.

### Warnings

- Permanent collection deletion cascades collection-owned records. Archive first and verify backups before deleting.
- Do not treat image moderation as a substitute for human review when a censored upload is disputed or unclear.
- AI Curator never silently modifies plant data. Even accepted complex suggestions may require manual follow-up when no structured apply flow exists yet.
- Back up before bulk orphaned-image deletion. Cleanup does not delete database records and does not touch labels, manuals, backups, or generated PDFs.
