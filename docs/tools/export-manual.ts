import { writeFileSync } from 'node:fs'
import { manualMarkdown } from '../../lib/manual-markdown'

writeFileSync('docs/USER_MANUAL.md', manualMarkdown())
