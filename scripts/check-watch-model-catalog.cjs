// Only preload in the local production-build browser fixture. No real API calls.
const assert = require('node:assert/strict')
assert.equal(process.env.TEST_MODEL_CATALOG, 'fixture')
assert.equal(process.env.OPENAI_API_KEY, 'synthetic-credential')
assert.equal(new URL(process.env.DATABASE_URL).host, '127.0.0.1:55445')
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/axildb_integrations')
const original=globalThis.fetch
let reads=0
globalThis.fetch=async (input,init)=>{
 const url=String(input.url||input)
 if(!url.includes('openai.com'))return original(input,init)
 if(url!=='https://api.openai.com/v1/models'||(init?.method||input.method||'GET')!=='GET')throw Error('No paid requests')
 reads++;console.log('Mock catalog read',reads)
 if(reads===2)return Response.json({error:'fixture'},{status:403})
 return Response.json({data:(reads===3?[]:reads===7?['gpt-6-luna']:['gpt-6-luna','gpt-6.1-terra','gpt-5.4-mini','ignored']).map(id=>({id}))})
}
