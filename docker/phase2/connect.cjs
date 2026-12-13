// Loaded only by Phase II containers. Never print the credential or URI.
const fs = require('node:fs')
const role = process.env.AXILDB_ROLE
const secret = fs.readFileSync('/run/secrets/database', 'utf8')
if (!/^axil_(app|worker|backup|migrate)$/.test(role) || !/^[a-f0-9]{64}$/.test(secret))
  throw Error('Invalid database provisioning')
process.env.DATABASE_URL = 'postgresql://' + role + ':' + secret + '@db:5432/axildb?schema=public'
