"""Scope the web-axildb service configuration without reading host credentials."""
COMMON = 'TZ AXILDB_DEFAULT_TIMEZONE NEXT_PUBLIC_APP_URL'
DELIVERY = ('EMAIL_DELIVERY_MODE SMTP_FROM SMTP_HOST SMTP_PASSWORD SMTP_PORT SMTP_REPLY_TO '
            'SMTP_SECURE SMTP_USER VAPID_PRIVATE_KEY VAPID_SUBJECT NEXT_PUBLIC_ENABLE_WEB_PUSH '
            'NEXT_PUBLIC_VAPID_PUBLIC_KEY')
AI = 'OPENAI_API_KEY'
MODERATION = 'AXILDB_IMAGE_MODERATION_ENABLED OPENAI_IMAGE_MODERATION_MODEL OPENAI_PLANT_IMAGE_CHECK_MODEL'
REVISION = 'GIT_COMMIT SOURCE_COMMIT'
ALLOWED = {
    'app': [DELIVERY, AI, MODERATION, REVISION,
            'TOTP_ENCRYPTION_KEY AXILDB_AI_BRIEFING_ENABLED NEXT_PUBLIC_DONATE_URL '
            'NEXT_PUBLIC_GITHUB_URL NEXT_PUBLIC_MARKETING_URL OPENAI_DESCRIPTION_HOURLY_LIMIT '
            'OPENAI_DESCRIPTION_MODEL OPENAI_MAGIC_FILL_HOURLY_LIMIT OPENAI_MAGIC_FILL_MODEL OPENAI_PLANT_ID_MODEL'],
    'reminders': [DELIVERY],
    'events': [DELIVERY, 'AXILDB_EVENT_ENGINE_ENABLED EVENT_WORKER_BATCH_SIZE '
                         'EVENT_WORKER_MAX_ATTEMPTS EVENT_WORKER_STALE_MINUTES'],
    'metrics': [DELIVERY],
    'image-moderation': [AI, MODERATION, 'OPENAI_PLANT_ID_MODEL'],
    'ai-curator': [AI],
    'backups': [REVISION],
}
AGENT_CLIENTS = ('app', 'events')


def scoped_environment(name, values):
    allowed = set(' '.join([COMMON, *ALLOWED[name]]).split())
    return {k: v for k, v in values.items() if k in allowed}


def attach_fixture(config):
    """Reproduce the host's Unix permissions with disposable named volumes."""
    for name in ALLOWED:
        fixture = dict(NEXT_PUBLIC_APP_URL='https://example.test', AXILDB_DOCS_PASSWORD='unused',
                       AXILDB_DATABASE_PASSWORD='unused', AXILDB_DOCS_TOTP_SECRET='unused')
        config['services'][name]['environment'].update(scoped_environment(name, fixture))
    config['volumes'].update(agent={}, key={})
    for name in AGENT_CLIENTS:
        service = config['services'][name]
        service['group_add'] = ['982']
        service['volumes'].extend(['agent:/run/axildb-deploy:ro', 'key:/run/axildb-deploy-key:ro'])
        service['environment'].update(AXILDB_DEPLOY_AGENT_SOCKET='/run/axildb-deploy/agent.sock',
                                      AXILDB_DEPLOY_AGENT_KEY_FILE='/run/axildb-deploy-key/agent.key')
    config['services']['agent-fixture'] = dict(
        image='axil-phase2:worker', user='0:0', network_mode='none',
        volumes=['agent:/agent', 'key:/key'], read_only=True,
        command=['node','-e',"""
const fs = require('fs')
fs.writeFileSync('/key/agent.key','fixture',{mode:0o640})
fs.chownSync('/key/agent.key',0,982)
fs.chownSync('/agent',999,982)
fs.chmodSync('/agent',0o750)
process.setgroups([])
process.setgid(982)
process.setuid(999)
require('net').createServer(c=>c.end('fixture')).listen('/agent/agent.sock',()=>{
  fs.chmodSync('/agent/agent.sock',0o660)
})
"""], healthcheck=dict(test=['CMD-SHELL','test -S /agent/agent.sock'],interval='1s',retries=10))


def check_fixture(compose):
    compose('up','--wait','agent-fixture')
    for name in ALLOWED:
        compose('run','--rm','-T','--no-deps',name,'node','-e',"""
const fs=require('fs'), assert=require('assert')
const key='/run/axildb-deploy-key/agent.key', socket='/run/axildb-deploy/agent.sock'
const allowed=process.argv[1]==='yes'
assert(!Object.keys(process.env).some(k=>/^(AXILDB_DOCS_|AXILDB_DATABASE_|DATABASE_URL$)/.test(k)))
assert.equal(process.getgroups().includes(982),allowed)
assert.equal(fs.existsSync(key),allowed)
assert.equal(fs.existsSync(socket),allowed)
if(allowed){
  assert.equal(fs.readFileSync(key,'utf8'),'fixture')
  assert.throws(()=>fs.appendFileSync(key,'x'))
  const c=require('net').connect(socket)
  let reply=''
  c.setTimeout(3000,()=>process.exit(1))
  c.on('data',d=>reply+=d)
  c.on('end',()=>assert.equal(reply,'fixture'))
}
""", 'yes' if name in AGENT_CLIENTS else 'no')
