import { createOAuthServer } from './server.mjs'
const config=JSON.parse(process.env.AXILDB_OAUTH_RUNTIME||'{}')
delete process.env.AXILDB_OAUTH_RUNTIME
createOAuthServer(config).catch(()=>{console.error('OAuth service startup failed.');process.exit(1)})
