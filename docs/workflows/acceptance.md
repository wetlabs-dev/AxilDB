# Workflow release evidence

[Source requirements](assignment.md) · SHA-256 `8e684369310676711c9ca0de86071258a63bf3ba952c2a3254bc89bbd32d4b22`

All open rows are PARTIAL until review and validation are complete. A checked row requires reviewed code, executed tests and documented limits.

| Verified | Requirement | Status | Code and documentation | Test evidence |
|---|---|---|---|---|
| ☐ | 1. Primary objective | PARTIAL | — | — |
| ☐ | 2. Authoritative product direction | PARTIAL | — | — |
| ☐ | 3. Repository baseline and discovery | PARTIAL | design.md | Baseline inspected |
| ☐ | 4. Mandatory remediation of assessed defects | PARTIAL | archive routes, legacy.ts, app/api/photos | TypeScript passed, privacy tests pending |
| ☐ | 5. Explicit feature boundaries | PARTIAL | design.md | Baseline inspected |
| ☐ | 6. Workflow types and classification | PARTIAL | definition.ts, starters.ts, simulate.ts | check-protocols.ts passed structure and projection cases |
| ☐ | 7. Logical data architecture | PARTIAL | schema.prisma, longitudinal_protocols SQL | Disposable PostgreSQL 16 migration and relational regression passed |
| ☐ | 8. Workflow template lifecycle | PARTIAL | store.ts | TypeScript passed |
| ☐ | 9. Template revisions and active enrollment migration | PARTIAL | store.ts | TypeScript passed |
| ☐ | 10. Parameterized protocols | PARTIAL | definition.ts, starters.ts, simulate.ts | check-protocols.ts passed structure and projection cases |
| ☐ | 11. Contextual domain references | PARTIAL | store.ts | TypeScript passed |
| ☐ | 12. Stage-based execution model | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 13. Supported execution primitives | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 14. Timing semantics | PARTIAL | definition.ts, starters.ts, simulate.ts | check-protocols.ts passed structure and projection cases |
| ☐ | 15. Recurring stage obligations | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 16. Stage transition policies | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 17. Evaluations and reevaluation loops | PARTIAL | definition.ts, starters.ts, simulate.ts | check-protocols.ts passed structure and projection cases |
| ☐ | 18. Enrollment campaigns and individual accession state | PARTIAL | enrollment.ts | Restricted two-accession fixture and stale location preview passed |
| ☐ | 19. Enrollment target selection | PARTIAL | enrollment.ts | Restricted two-accession fixture and stale location preview passed |
| ☐ | 20. Enrollment lifecycle | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 21. Enrollment assignment and responsibility | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 22. Concurrent Workflows | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 23. Temporary husbandry configuration | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 24. Restoration of normal care | PARTIAL | engine.ts | TypeScript passed, integration pending |
| ☐ | 25. Care queue and unified obligations | PARTIAL | inspections.ts, care-queue.ts, schedules.ts | Restricted cadence overlay and current fallback passed, task integration pending |
| ☐ | 26. Canonical domain event integration | PARTIAL | events.ts, events/process.ts | Health check replay passed, other adapters pending |
| ☐ | 27. Physical actions and factual integrity | PARTIAL | archive routes, legacy.ts, app/api/photos | TypeScript passed, privacy tests pending |
| ☐ | 28. Canonical action adapters | PARTIAL | events.ts, events/process.ts | Health check replay passed, other adapters pending |
| ☐ | 29. Treatment Workflow design | PARTIAL | — | — |
| ☐ | 30. Treatment plan interface and engine relationship | PARTIAL | — | — |
| ☐ | 31. Treatment recipe integration | PARTIAL | — | — |
| ☐ | 32. Treatment application completion | PARTIAL | — | — |
| ☐ | 33. Shared treatment preparation and batch application | PARTIAL | — | — |
| ☐ | 34. Treatment completion and outcome | PARTIAL | — | — |
| ☐ | 35. Historical corrections and reconciliation | PARTIAL | — | — |
| ☐ | 36. Background execution architecture | PARTIAL | worker.ts, process-domain-events.ts, roles.sql | Concurrent clocks passed, worker secret read denied |
| ☐ | 37. Automatic execution boundaries | PARTIAL | worker.ts, process-domain-events.ts, roles.sql | Concurrent clocks passed, worker secret read denied |
| ☐ | 38. Transactional integrity and recovery | PARTIAL | store.ts, engine.ts | Concurrent replay and downgraded membership tested |
| ☐ | 39. Progress reporting | PARTIAL | workflows/page.tsx, enroll and accessions routes | TypeScript passed, browser review pending |
| ☐ | 40. Workflow dashboard | PARTIAL | workflows/page.tsx, enroll and accessions routes | TypeScript passed, browser review pending |
| ☐ | 41. Campaign detail | PARTIAL | workflows/page.tsx, enroll and accessions routes | TypeScript passed, browser review pending |
| ☐ | 42. Accession detail integration | PARTIAL | — | — |
| ☐ | 43. Accession history integration | PARTIAL | — | — |
| ☐ | 44. Workflow editor redesign | PARTIAL | — | — |
| ☐ | 45. Protocol simulation and preview | PARTIAL | starters.ts, simulate.ts | Structure and projected timing passed, full execution pending |
| ☐ | 46. Treatment Workflow editor | PARTIAL | — | — |
| ☐ | 47. Application-wide hook and entry-point redesign | PARTIAL | — | — |
| ☐ | 48. Navigation and terminology | PARTIAL | — | — |
| ☐ | 49. Notifications and attention management | PARTIAL | — | — |
| ☐ | 50. Starter protocol library | PARTIAL | starters.ts, simulate.ts | Structure and projected timing passed, full execution pending |
| ☐ | 51. Mandatory tissue culture reference protocol | PARTIAL | starters.ts, simulate.ts | Structure and projected timing passed, full execution pending |
| ☐ | 52. Mandatory treatment reference protocol | PARTIAL | starters.ts, simulate.ts | Structure and projected timing passed, full execution pending |
| ☐ | 53. Legacy migration and retirement | PARTIAL | legacy.ts, archive routes, retirement.ts | Review and migration fixtures pending |
| ☐ | 54. Legacy authorization remediation | PARTIAL | legacy.ts, archive routes, retirement.ts | Review and migration fixtures pending |
| ☐ | 55. Accession retirement and deletion integration | PARTIAL | legacy.ts, archive routes, retirement.ts | Review and migration fixtures pending |
| ☐ | 56. Authorization model | PARTIAL | store.ts, engine.ts | Concurrent replay and downgraded membership tested |
| ☐ | 57. External REST and MCP coverage | PARTIAL | — | — |
| ☐ | 58. MCP physical event integration | PARTIAL | — | — |
| ☐ | 59. Integration authorization and approvals | PARTIAL | — | — |
| ☐ | 60. Composite operation interoperability | PARTIAL | — | — |
| ☐ | 61. AI Curator and collection intelligence | PARTIAL | — | — |
| ☐ | 62. Security threat model | PARTIAL | — | — |
| ☐ | 63. Performance and scalability | PARTIAL | — | — |
| ☐ | 64. Accessibility and responsive design | PARTIAL | — | — |
| ☐ | 65. Operational diagnostics | PARTIAL | — | — |
| ☐ | 66. Audit and provenance | PARTIAL | — | — |
| ☐ | 67. Documentation | PARTIAL | — | — |
| ☐ | 68. Database migration and deployment | PARTIAL | — | — |
| ☐ | 69. Backup, restore, and recovery | PARTIAL | — | — |
| ☐ | 70. Implementation milestones and coordination | PARTIAL | — | — |
| ☐ | 71. Mandatory end-to-end acceptance scenarios | PARTIAL | — | — |
| ☐ | A. Complete tissue culture lifecycle | PARTIAL | — | — |
| ☐ | B. Individual progression within a campaign | PARTIAL | — | — |
| ☐ | C. Treatment campaign and shared preparation | PARTIAL | — | — |
| ☐ | D. Routine care and overlapping obligations | PARTIAL | — | — |
| ☐ | E. Canonical event interoperability | PARTIAL | — | — |
| ☐ | F. Versioning and migration | PARTIAL | — | — |
| ☐ | G. Recovery and concurrency | PARTIAL | — | — |
| ☐ | H. Historical correction | PARTIAL | — | — |
| ☐ | I. Authorization and privacy | PARTIAL | — | — |
| ☐ | J. Legacy migration | PARTIAL | — | — |
| ☐ | K. UI and application-wide decluttering | PARTIAL | — | — |
| ☐ | L. Lifecycle and retirement | PARTIAL | — | — |
| ☐ | M. Simulation and safety | PARTIAL | — | — |
| ☐ | N. Operational readiness | PARTIAL | — | — |
| ☐ | 72. Automated testing and regression coverage | PARTIAL | — | — |
| ☐ | 73. Scope exclusions and architectural guardrails | PARTIAL | — | — |
| ☐ | 74. Release readiness and security review | PARTIAL | — | — |
| ☐ | 75. Required final deliverables | PARTIAL | — | — |
| ☐ | 76. Definition of done | PARTIAL | — | — |

## Execution log

- Disposable PostgreSQL 16 with restricted application and worker identities. Ran migrations, role provisioning, `node --import tsx scripts/check-protocols-db.ts` and a separate relational regression. Corrected Prisma nested create, raw query serialization retries and the missing worker read on the MFA row identifier. Worker secret read rejected. Two concurrent ticks produced one review gate per accession and closed the temporary contributions. Replayed inspection evidence remained unique.
- TypeScript passed with incremental compilation disabled. No production deployment, upgrade rehearsal, release approval or complete acceptance claimed.
- Care cadence and typography checks passed. Replacing underlying watering with eleven days while a two-day contribution was active correctly revealed eleven days on exit.
