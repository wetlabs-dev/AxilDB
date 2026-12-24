# Phase VIII-B · Receive plants and start a botanical protocol

Use the [coordinated plan](phase-viii-a.md) when you have received an order and want to record the purchase, add notes and start monitoring specific plants. An order that has only been placed does not establish that you received the plants.

## Build the plan

1. Read the published botanical revision with `protocols.templates.read`. Check its stages and parameter values. For an existing campaign, use its exact revision, title and values.
2. Start the steps with the ordinary `botany.purchases.orders.create.preview` input. Include explicit choices for the wishlist, location and substrate. Leave the collection ID and request key at the plan level. Confirm acquisition only when the user reports it.
3. Count plants from one across the purchase lines, including quantities. If line one contains two plants and line two contains one, position three identifies the plant on line two. Use positions only within the same plan.
4. Put any base schedule changes before enrollment. A new condition, reported quarantine start, private note and private label job can each target one position. Enrollment can group multiple positions into the same campaign. Leave out all direct accession IDs and the note’s version stamp.

For example, append these two steps after a purchase of at least three plants. Substitute the published revision ID and use the exact parameter values for that protocol.

```json
[
  {
    "operation": "collection.notes.add.preview",
    "from": { "step": 1, "accession": 3 },
    "input": { "reason": "Record the label source", "note": "Original nursery tag retained." }
  },
  {
    "operation": "protocols.enroll.preview",
    "from": { "step": 1, "accession": 3, "additionalAccessions": [1] },
    "input": {
      "enrollProtocol": {
        "revisionId": "PUBLISHED_REVISION_ID",
        "title": "Establishment review",
        "values": []
      }
    }
  }
]
```

This enrolls positions three and one. Position two receives neither action. To enroll just one plant omit `additionalAccessions`. A maximum of 50 plants can be in the order. Each new plant may enter one botanical protocol and receive one private note in this review. Use a separate review for another protocol on the same plant. Treatment regimens keep their own safety and approval requirements.

## Review and recover

Use the same three plan permissions under **Core Access → Coordinated changes**. Refresh client tools for the updated schemas. Both REST and MCP require the purchase and follow-up permission pairs and their dependencies in this collection. No new grant is implied. Check the proposed steps with `account.permissions.explain` and `planOperations`. Conditional requirements such as wishlist fulfillment depend on the actual selections.

Submit `operations.plan.preview`, check the displayed codes, location, protocol revision, workload and instructions, then approve in AxilDB. Confirm each reported physical event separately. Enrollment may introduce obligations and temporary care settings. It never attests to completion. The server compares the saved plant, purchase link and resolved routine settings with the reviewed selection before activation. If the selection or configuration changes, request a new preview.

Commit once with `operations.plan.commit`. For an interruption, check `operations.plan.receipt` and retain the original commit key. The enrollment step’s `id` is the campaign ID. Its `enrollments` list gives the order position, plant ID, enrollment ID and status at commit in requested order. Use `protocols.progress.read` for current progress. A later database failure rolls back the purchase, notes, campaign, enrollment, job requests and step audits together. A queued label still renders separately after commit.

## Evidence and limits

The [onboarding fixture](../../../scripts/check-integrations-plan-acquisition.ts) covers both transports, withdrawn revisions, replay, missing grants, mixed orders, temporary care and rollback. Enable `VIB_BROWSER=1` with the disposable server on loopback port 3105 for browser approval. The [protocol fixture](../../../scripts/check-protocols-api.ts) exercises existing enrollments and treatment boundaries. Hosted ChatGPT certification remains pending. No migration, new worker or controller installation is needed.

| All | 507 | 419 | 46 | 372 | 0 | 0 | 1 | 81 | 7 | 11.0% | 99.8% | 0.0% | 0.0% | 0.2% |
