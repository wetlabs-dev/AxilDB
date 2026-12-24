# Phase VIII-D · Plan care for a new arrival

Use this when a person reports acquiring a plant and observing a condition, then asks to start a published treatment plan. Confirm what happened to each plant. A symptom alone does not establish a diagnosis. Record quarantine only when the person reports starting it. Treatment applications always require their own report.

## Prepare one review

Follow the [coordinated plan review](phase-viii-a.md) with the [purchase](phase-viii-b.md) and [plant health](phase-viii-c.md) contracts. Refresh MCP tools to see the guidance. REST and MCP use the same plan operations. Each step still requires its own reads, preview and commit permissions, collection access and any applicable wishlist or destination permissions. Check access with `account.permissions.explain` before drafting.

For an order of two plants with a reported problem on the second plant, use the following sequence in `operations.plan.preview`. Count steps and plants from one. Count every unit in purchase line order.

| Step | Operation | How to specify the plant |
| --- | --- | --- |
| 1 | `botany.purchases.orders.create.preview` | Confirm the acquisition and review both proposed accession codes. |
| 2 | `health.condition.preview` | Set `from` to `{"step":1,"accession":2}`. Include the reported observation with `record.action` set to `CREATE`. Omit `plantInstanceId`. |
| 3 | `health.quarantine.preview` | If reported, use `conditionStep: 2` and `record.action` set to `START`. Omit `plantInstanceId`. |
| 4 | `treatments.enroll.preview` | Use `conditionStep: 2` with the current published revision and reviewed parameters. Omit `targets`, `exclude`, `campaignId` and `singlePlan.conditionId`. |

Put the reference beside `input`. Never supply both references on a step. Place any care schedule changes and quarantine start before treatment enrollment. A new plant can join one botanical or treatment protocol in the plan. Review further enrollments separately after commit.

## Verify the result

Check the purchase position, projected code, report, regimen, dates and safety warnings in the browser. Confirm the acquisition, observation and any isolation separately. Approval alone does not write the records. After approval use `operations.plan.commit`. If the response is lost, check `operations.plan.receipt` using the preview ID before retrying with the same key.

The server checks the saved plant against its purchase position and rechecks the treatment review against the new records. A different target, a changed safety assessment or missing permission blocks the entire transaction. Review a fresh preview if circumstances change. Compare the receipt’s purchase position and condition ID with the saved treatment plan using `treatments.plans.read`. Enrollment neither administers a treatment nor releases quarantine.

The [local regression](../../../scripts/check-integrations-plan-intake.ts) exercises both transports with synthetic data, including a late failure and replay. Hosted ChatGPT certification remains pending.
