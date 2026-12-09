import { pruneIntegrationRecords } from '../lib/integrations/management'
import { prisma } from '../lib/prisma'
pruneIntegrationRecords().finally(() => prisma.$disconnect()).catch(() => { console.error('Integration retention cleanup failed.'); process.exitCode = 1 })
