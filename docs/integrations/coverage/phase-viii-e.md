# Phase VIII-E · Review two protocols for a new plant

Use one [coordinated plan](phase-viii-a.md) when a newly acquired plant needs both a botanical protocol and a treatment plan for a reported condition. For example, two arrivals can join an establishment campaign together while only one receives a treatment plan. Ask which individual plant was affected. Never infer symptoms, isolation or treatment from a purchase.

## Prepare the steps

Follow the [arrival health guide](phase-viii-d.md) for the purchase, report and any quarantine. Use the [botanical enrollment guide](phase-viii-b.md) for published revisions, campaign settings and values. Refresh the client’s tools for the new guidance. Both REST and MCP require the existing plan grants, the preview and commit grants for each step and the corresponding reads in the same collection.

For a two-plant purchase with a report on the second plant, submit these steps to `operations.plan.preview`. References belong beside `input`. Count from one, including every unit across order lines.

| Step | Operation | Reference and purpose |
| --- | --- | --- |
| 1 | `botany.purchases.orders.create.preview` | Record the confirmed acquisition of both plants. |
| 2 | `health.condition.preview` | Use `"from":{"step":1,"accession":2}` to create the reported condition. |
| 3 | `health.quarantine.preview` | Use `"conditionStep":2` only if isolation actually started. |
| 4 | `protocols.enroll.preview` | Use `"from":{"step":1,"accession":1,"additionalAccessions":[2]}` to enroll both plants. |
| 5 | `treatments.enroll.preview` | Use `"conditionStep":2` to enroll only the affected plant. |

The last two steps may appear in either order. Put schedule changes before either enrollment and any quarantine start before treatment. Each position can receive one enrollment of each kind. Overlapping temporary settings must agree across all stages, including stages that might start later. An inspection profile and an individual inspection interval on the same plant conflict. If the plans conflict, review the settings with the grower before proposing a new plan.

## Approve and verify

Look for the same purchase position and both step numbers on each paired enrollment. Review dates, warnings, parameters and the affected plants. Confirm reported events separately. Enrollment schedules work without recording an application. Report actual treatment separately after it occurs.

After browser approval, use `operations.plan.commit`. Check `operations.plan.receipt` before retrying with the same key. Compare the botanical step’s enrollment list and the treatment step’s condition and plan IDs with the purchase receipt. Use `protocols.progress.read` and `treatments.plans.read` for current status. Lost permission, changed safety evidence or a failed later step prevents partial writes.

The [disposable integration test](../../../scripts/check-integrations-plan-intake.ts) covers both orders, grouped purchases, conflicts, approval, rollback and replay. Hosted ChatGPT certification remains pending.
