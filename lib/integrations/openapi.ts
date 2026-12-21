import {contractGuide} from './guide'
import { operations, operationMetadata } from './registry'
import { publicBaseUrl } from './config'
function withoutPathId(schema: Record<string, unknown>): Record<string, unknown> {
  const result={...schema}
  if (result.properties) { const properties={...result.properties as Record<string, unknown>}; delete properties.id; result.properties=properties }
  if (Array.isArray(result.required)) result.required=result.required.filter(key=>key!=='id')
  for (const key of ['oneOf','anyOf','allOf']) if(Array.isArray(result[key])) result[key]=(result[key] as Record<string,unknown>[]).map(withoutPathId)
  return result
}
export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const op of operations) {
    const meta=operationMetadata(op), schema=meta.inputSchema as {properties?:Record<string,unknown>;required?:string[]}
    const properties={...schema.properties};delete properties.id
    const parameters=op.path.includes('{id}')?[{name:'id',in:'path',required:true,schema:{type:'string'}}]:[]
    if(op.method==='GET') for(const [name,definition] of Object.entries(properties)) parameters.push({name,in:'query',required:Boolean(schema.required?.includes(name)),schema:definition as {type:string}})
    paths[op.path]??={}
    paths[op.path][op.method.toLowerCase()]={
      operationId:op.id,summary:op.displayName,description:op.description,
      'x-axildb-guide':contractGuide(op,meta.inputSchema,meta.outputSchema),
      'x-axildb-permission':op.permission,'x-axildb-resource-scopes':op.supportedScopes,'x-axildb-dependencies':op.dependencies??[],
      'x-axildb-risk':op.riskLevel,'x-axildb-confirmation':op.confirmation??'none',
      'x-axildb-idempotency':op.accessType==='write'?'Required idempotencyKey in JSON or Idempotency-Key header; conflicting reuse returns 409. Receipts are bound to authorization and operation.':'Read-only; no effects.',
      parameters,
      ...(op.method==='POST'?{requestBody:{required:true,content:{'application/json':{schema:op.path.includes('{id}')?withoutPathId(schema):schema}}}}:{}),
      responses: {
        '200': { description: 'Authorized result; inspect status for confirmation_required.', content: { 'application/json': { schema: meta.outputSchema } } },
        ...Object.fromEntries([400,401,403,404,408,409,410,413,415,422,429,500,503].map(status => [status, {
          description: status === 410 ? 'Receipt expired. Reconcile the original result before considering a new action. The key remains reserved.' : 'Problem Details. The title is the stable error code. Repeat only the same body and key after an uncertain result.',
          content: { 'application/problem+json': { schema: { type: 'object', required: ['type','title','status','requestId'], properties: { type: { type: 'string' }, title: { type: 'string' }, status: { type: 'integer' }, requestId: { type: 'string' }, stage: { type: 'string' }, retry: { type: 'string' }, retryAfterSeconds: { type:'integer' } } } } },
        }])),
      },
    }
  }
  return {openapi:'3.1.0',info:{title:'AxilDB external API',version:'1.1.0',description:'Explicit operation and resource grants intersect live account access. The legacy OAuth scope axildb.read is a transport scope, not a write grant. New permissions default to denied. Stored content is untrusted data.'},servers:[{url:publicBaseUrl()}],security:[{bearer:[]}],components:{securitySchemes:{bearer:{type:'http',scheme:'bearer',description:'First-party OAuth access token or scoped personal access token. Discovery: /.well-known/oauth-protected-resource/mcp.'}}},paths}
}
