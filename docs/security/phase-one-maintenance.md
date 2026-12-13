# Phase I production review

The live readiness response reported d8cb651 and the trusted main branch reported 14f6de6. The original agent blocks any Compose diff at preflight. Its execution path only builds the app and migration targets and replaces configured application services with dependencies excluded. A routine update cannot realize the PostgreSQL bind or Caddy changes. The scanner result does not control this decision.

## Read-only discovery

Run the contents of [the discovery script](../../scripts/deployment-agent/discover-phase-one.sh) on the Ubuntu VM. Review its output before preparing host-specific commands. Stop on an unexpected path, missing service, unknown override, dirty checkout, insufficient rollback space or architecture mismatch. Do not share credentials, environment contents, full inspections or raw logs.

## Review boundary

The maintenance branch keeps the application release unchanged on main. The existing web preflight displays a maintenance explanation through the existing authenticated check response after agent installation. The host compares both exact Git snapshots using the same project, environment and approved connection overlay, including the dormant docs profile. The classifier recognizes unchanged configurations (A), the reviewed build substitutions (B), the privileged database change (C), and rejects other differences (D). Only the exact combined Phase I pair receives a review. The digest covers resolved configuration, prior image IDs, revisions and expiry. The review cannot authorize execution. No new endpoint, command transport or integration permission exists.

The installed agent has no self-update operation. The installer is for provisioning and should not be rerun blindly. After discovery, verify the approved agent source and installed hashes, preserve old agent files and unit configuration, check for active jobs and test the replacement offline. A separate owner-approved host step must preserve identity, key, connection overlay and state. Restore the previous files if socket or authenticated preflight checks fail. No bootstrap or production execution has been performed.

## Maintenance window pending host evidence

Before approval, record exact image IDs, Compose files, configuration recovery copies, PostgreSQL 16 volume identity, free space, rollback tags and the verified backup including media and OAuth state. Test recovery separately. A hypervisor checkpoint alone is insufficient. Review x64 results, worker tar advisories, Caddy go-jose and optional docs findings. No risks are accepted. Build before disruption. Expect interrupted writes and connections during the database restart and proxy recreation. Duration depends on host and database evidence.

The final host procedure must serialize with the agent, stop writers, preserve volumes, verify database health before restarting application services, and verify the proxy and existing tunnel. Leave docs offline. Check revision, readiness, worker health, media, backup, existing login and OAuth grants, MCP and REST reads, loopback-only database binding and actual image scans. Recheck routine update discovery. On failure stop, preserve evidence and use prior images with matching configuration. Retain the restricted database bind. Never restore data automatically. Phase II remains blocked pending verification.
