import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { operations, operationMetadata, validateRegistry } from '../lib/integrations/registry'

validateRegistry()
const policy=JSON.parse(readFileSync('docs/integrations/coverage/domains.json','utf8')) as {prefix:string;domain:string;status:string;reason:string}[]
const surfaces=readdirSync('app',{recursive:true}).map(String).filter(p=>/(?:page\.tsx|route\.ts|actions\.ts)$/.test(p)).sort().map(path=>{
  const match=policy.find(entry=>path.startsWith(entry.prefix))
  if(!match)throw new Error(`Classify application surface: ${path}`)
  return {path:`app/${path}`,...match}
})
const report={schemaVersion:1,applicationSurfaces:surfaces,operations:operations.map(operationMetadata)}
const text=JSON.stringify(report,null,2)+'\n',file='docs/integrations/coverage/inventory.json'
if(process.argv.includes('--write'))writeFileSync(file,text)
else if(readFileSync(file,'utf8')!==text)throw new Error('Integration coverage drift: review domains.json, then run npm run integrations:inventory')
console.log(`Integration coverage: ${surfaces.length} application surfaces; ${operations.length} REST/MCP operations; all new permissions default-denied.`)
