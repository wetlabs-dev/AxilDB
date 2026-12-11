# AxilDB contributor guidance

Follow [the typographic and editorial standard](docs/design/typography.md) for human-readable copy.

- Use intended Unicode in static UI text and explicit display formatters for dynamic prose/measurements.
- Use the shared botanical renderer for scientific names; keep cultivars, ranks, hybrid signs and authorities upright.
- Keep canonical data, inputs, machine exports, commands, logs and identifiers exact. Do not rewrite stored data or scan/mutate the DOM for typography.
- Reuse existing fonts, themes, unit preferences, precision and calendar/timezone logic.
- Run `npm run check:typography`, applicable regression checks, TypeScript and production build for relevant changes. Document test limitations honestly.

## External API and MCP coverage

For application features, API contracts, permissions or shared-service changes, review and update [the integration coverage inventory](docs/integrations/coverage/README.md). Register external functionality once in `lib/integrations/registry.ts`, use shared application services, and keep every new permission default-denied. Document intentional exclusions and incomplete domain coverage honestly. Regenerate with `npm run integrations:inventory` and run `npm run check:integration-coverage`; generated metadata does not replace a semantic coverage review.
