import {getCurrentUser} from '@/lib/auth'
import {browserArtifact} from '@/lib/integrations/document-browser'
import {privateHeaders,enforceRate} from '@/lib/integrations/security'
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const user=await getCurrentUser()
 if(user){
 await enforceRate('artifact:'+user.id,30)
 const file=await browserArtifact(user,(await params).id,true).catch(()=>null)
 if(file&&'data' in file)return new Response(new Uint8Array(Buffer.from(file.data,'base64')),{headers:{...privateHeaders,'Content-Type':file.mimeType,'Content-Disposition':'attachment; filename="axildb.'+(file.mimeType==='text/csv'?'csv':'pdf')+'"'}})
 }
 return new Response(null,{status:404,headers:privateHeaders})
}
