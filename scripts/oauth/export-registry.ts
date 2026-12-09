import { writeFileSync } from 'node:fs'
import { operations } from '../../lib/integrations/registry'
writeFileSync('scripts/oauth/registry.json', JSON.stringify(operations.filter(op => op.lifecycle === 'active').map(op => op.permission)))
