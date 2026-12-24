# Phase VIII-F · Coordinate two protocols for a plant you already own

Use one review when an existing plant needs a botanical protocol and a treatment plan for a newly reported condition. A group can join a botanical campaign while only the affected plant receives treatment planning. Confirm which individual showed symptoms. For purchases, follow the [new arrival guide](phase-viii-e.md).

## Prepare one plan

Refresh the client’s tools. Resolve the exact accession IDs in the same collection and select published protocol revisions. Both REST and MCP use the existing [coordinated plan](phase-viii-a.md) operations. The caller needs the plan grants, each step’s preview and commit permissions and their required reads, including treatment safety.

For two plants, A and B, with a report on B, send the following steps to `operations.plan.preview`. Substitute real IDs. Count steps from one.

| Step | Operation | Selection |
| --- | --- | --- |
| 1 | `health.condition.preview` | Create the reported condition with B’s `plantInstanceId`. |
| 2 | `health.quarantine.preview` | If isolation actually began, use `START` with `"conditionStep":1` beside `input`. Omit the direct plant ID. |
| 3 | `protocols.enroll.preview` | List A and B in `input.enrollProtocol.plantInstanceIds`. Include the published revision, title and parameter values. |
| 4 | `treatments.enroll.preview` | Use `"conditionStep":1` beside `input`. Omit targets, exclusions, campaign ID and condition ID. |

Use the [condition and treatment guide](phase-viii-c.md) for the report and safety review. Omit step 2 if isolation was never reported. Keep any quarantine start before treatment enrollment. The two enrollment steps can appear in either order. Use explicit plant IDs for the botanical step and leave out purchase references.

## Check and commit

Find B’s accession code and both enrollment step numbers in each enrollment summary. Check the whole botanical selection separately. Only one enrollment of each kind can form a pair for each plant. Overlapping care settings must match across all proposed stages and with active temporary contributions on that plant. An inspection profile conflicts with an individual inspection interval. Resolve conflicts with the grower before submitting a revised plan.

Confirm the reported events separately in AxilDB. Enrollment records no treatment application. Report applications separately after they occur. Use `operations.plan.commit` after approval. Check `operations.plan.receipt` before retrying with the same key. Match the campaign through `protocols.progress.read` and the treatment plan and condition through `treatments.plans.read`.

The [local REST and MCP test](../../../scripts/check-integrations-plan-health.ts) exercises both orders, prior enrollments, conflicts, changed evidence, grant loss, replay and rollback after a later failure. Hosted ChatGPT certification remains pending.
