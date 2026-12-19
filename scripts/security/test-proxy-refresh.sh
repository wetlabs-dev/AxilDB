#!/bin/sh
# Use only container loopback, a fresh local CA and synthetic endpoint bodies.
set -eu
image=${1:-axildb-security-caddy:ci}
node=${2:-axildb-security-app:ci}
proxy=
upstream=
cleanup() {
  if [ -n "$upstream" ]; then docker rm -f "$upstream" >/dev/null; fi
  if [ -n "$proxy" ]; then docker rm -fv "$proxy" >/dev/null; fi
}
trap cleanup EXIT
proxy=$(docker run -d --platform linux/amd64 --network none --add-host app:127.0.0.1 \
  -v "$PWD/Caddyfile:/etc/caddy/routes:ro" --entrypoint sh "$image" -ec '
  printf "{\n local_certs\n admin off\n}\n" >/tmp/Caddyfile
  cat /etc/caddy/routes >>/tmp/Caddyfile
  exec caddy run --config /tmp/Caddyfile --adapter caddyfile')
upstream=$(docker run -d --platform linux/amd64 --network "container:$proxy" --entrypoint node "$node" -e '
  require("node:http").createServer((req,res)=>{
    res.setHeader("content-type","application/json")
    res.end(JSON.stringify([req.method,req.url,req.headers.host,req.headers["x-forwarded-proto"]]))
  }).listen(3000,"127.0.0.1")')
for unused in $(seq 1 20); do
  if docker exec "$proxy" test -s /data/caddy/pki/authorities/local/root.crt; then break; fi
  sleep 1
done
docker exec "$proxy" cat /data/caddy/pki/authorities/local/root.crt | docker exec -i "$upstream" node -e '
  const ca=require("node:fs").readFileSync(0), https=require("node:https")
  const hostname="app.axildb.com"
  const check = (method,path) => new Promise((resolve,reject) => {
    const request = https.request({hostname,method,path,ca,agent:false,
      lookup:(host,opts,cb)=>cb(null,opts.all?[{address:"127.0.0.1",family:4}]:"127.0.0.1",4)}, res=>{
      let body=""
      res.on("data",d=>body+=d)
      res.on("end",()=> res.statusCode===200 && body===JSON.stringify([method,path,hostname,"https"]) ?
        resolve():reject(Error("Route mismatch "+path+" "+res.statusCode)))
    })
    request.on("error",reject)
    request.setTimeout(5000,()=>request.destroy(Error("Proxy timeout")))
    request.end()
  })
  async function main(){
    for (let i=0;i<15;i++) {
      try { await check("GET","/api/health/ready"); break }
      catch(e){if(i===14)throw e;await new Promise(r=>setTimeout(r,1000))}
    }
    await check("GET","/.well-known/oauth-authorization-server")
    await check("POST","/mcp")
    console.log("Isolated HTTPS, forwarded host and scheme, readiness, OAuth and MCP routing passed")
  }
  main().catch(e=>{ console.error(e); process.exitCode=1 })
'
