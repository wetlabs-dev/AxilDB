import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const name='axildb-oauth-app-validation',base='http://127.0.0.1:3110',issuer='https://oauth-validation.example.test'
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000})
const start=()=>docker('run','--rm','-d','--name',name,'-p','127.0.0.1:3110:3000','-e','DATABASE_URL=postgresql://postgres:integration-test@host.docker.internal:55445/axildb_integrations','-e',`NEXT_PUBLIC_APP_URL=${issuer}`,'axildb-oauth-validation:local')
async function status(path){try{return (await fetch(`${base}${path}`,{signal:AbortSignal.timeout(4000)})).status}catch{return 0}}
async function waitFor(path,expected){for(let i=0;i<100;i++){if(await status(path)===expected)return;await new Promise(resolve=>setTimeout(resolve,300))}assert.fail(`${path} did not return ${expected}`)}
async function stop(){docker('stop',name);for(let i=0;i<100;i++){try{docker('inspect',name)}catch{return}await new Promise(resolve=>setTimeout(resolve,100))}assert.fail('Temporary container did not finish removal')}
let started=false
try{
  start();started=true;await waitFor('/api/health/ready',200)
  const metadata=await(await fetch(`${base}/.well-known/oauth-authorization-server`)).json();assert.equal(metadata.issuer,issuer)
  const keys=await(await fetch(`${base}/oauth/jwks`)).json();assert.ok(keys.keys.length);assert.ok(keys.keys.every(key=>!key.d))
  assert.equal(await status('/api/v1/me'),401);assert.equal(await status('/mcp'),401);assert.equal(await status('/login'),200)
  docker('exec',name,'mv','/app/scripts/oauth/launch.mjs','/app/scripts/oauth/launch.disabled')
  docker('exec',name,'node','-e',"const fs=require('fs');for(const pid of fs.readdirSync('/proc').filter(x=>/^\\d+$/.test(x)&&+x!==process.pid)){try{if(fs.readFileSync('/proc/'+pid+'/cmdline','utf8').includes('scripts/oauth/launch.mjs'))process.kill(+pid,'SIGKILL')}catch{}}")
  await waitFor('/api/health/ready',503);assert.equal(await status('/login'),200,'Ordinary login survives OAuth failure')
  docker('exec',name,'mv','/app/scripts/oauth/launch.disabled','/app/scripts/oauth/launch.mjs');await waitFor('/api/health/ready',200)
  await stop();started=false;start();started=true;await waitFor('/api/health/ready',200)
  assert.deepEqual(await(await fetch(`${base}/oauth/jwks`)).json(),keys,'Container recreation preserves keys')
  console.log('Production Docker deployment passed: Node 22 startup, canonical discovery/JWKS, readiness smoke checks, unauthenticated rejection, OAuth failure isolation/recovery, container recreation and persisted keys.')
}finally{if(started)await stop()}
