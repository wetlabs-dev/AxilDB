# Sourced only by check-protocol-upgrade.sh after seeding the disposable database.
test -f "$PROTOCOL_UI_BUILD/.next/standalone/server.js"
export NEXT_PUBLIC_APP_URL=https://axildb.example.test PORT=3105 HOSTNAME=127.0.0.1
local_ready=http://127.0.0.1:3105/api/health/ready
node --input-type=module <<'CHECK'
import {createServer} from 'node:net'
for(const port of [3001,3105]){
  const listener=createServer()
  await new Promise((resolve,reject)=>listener.on('error',reject).listen(port,'127.0.0.1',resolve))
  listener.close()
}
CHECK
mkdir -p "$temp/runtime/.next"
cp "$PROTOCOL_UI_BUILD/.next/standalone/server.js" "$temp/runtime/"
cp -R "$PROTOCOL_UI_BUILD/.next/standalone/.next/." "$temp/runtime/.next/"
cp -R "$PROTOCOL_UI_BUILD/.next/static" "$temp/runtime/.next/"
ln -s "$PROTOCOL_UI_BUILD/node_modules" "$temp/runtime/node_modules"
ln -s "$PROTOCOL_UI_BUILD/scripts" "$temp/runtime/scripts"
mkdir -p "$temp/runtime/public/uploads"
mkdir -p "$temp/runtime/public/manual"
cp -R public/fonts "$temp/runtime/public/"
cp public/manual/USER_MANUAL.md "$temp/runtime/public/manual/"
for asset in manifest.webmanifest sw.js app-icon-{192,512,1024}.png; do
  cp "public/$asset" "$temp/runtime/public/"
done
(cd "$temp/runtime" && exec node scripts/oauth/start-app.mjs) &
server=$!
for _ in {1..30}; do
  kill -0 "$server"
  if curl -fs --max-time 3 "$local_ready" >/dev/null; then break; fi
  sleep 1
done
kill -0 "$server"
curl -fsS --max-time 5 "$local_ready"
node scripts/check-protocols-ui.mjs
