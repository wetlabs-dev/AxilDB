import pg from 'pg'
// Prisma DateTime columns are UTC timestamps without a PostgreSQL timezone.
pg.defaults.parseInputDatesAsUTC = true
pg.types.setTypeParser(1114, value => new Date(`${value}Z`))
import { createHash } from 'node:crypto'
export const digest = value => createHash('sha256').update(value).digest('hex')
export function adapterFactory(db, permissions) {
  return class Adapter {
    constructor(model) { this.model = model }
    async upsert(id, payload, expiresIn) {
      if (this.model === 'Client') {
        await db.query(`INSERT INTO "IntegrationClient" (id,name,type,"oauthClientId","maxPermissions","oauthMetadataJson","firstParty","registrationSource") VALUES ($1,$2,'OAUTH',$1,$3,$4,true,'DYNAMIC') ON CONFLICT (id) DO NOTHING`, [id, payload.client_name || 'Unverified OAuth client', JSON.stringify(permissions), JSON.stringify(payload)])
        return
      }
      const stored = { ...payload }; if (['AccessToken','AuthorizationCode','RefreshToken','RegistrationAccessToken'].includes(this.model)) delete stored.jti
      await db.query(`INSERT INTO "OAuthArtifact" (model,key,payload,"grantId",uid,"userCode","expiresAt") VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (model,key) DO UPDATE SET payload=EXCLUDED.payload,"grantId"=EXCLUDED."grantId",uid=EXCLUDED.uid,"expiresAt"=EXCLUDED."expiresAt"`, [this.model,digest(id),stored,payload.grantId || null,payload.uid || null,payload.userCode || null,new Date(Date.now()+(expiresIn || 2592000)*1000)])
    }
    async find(id) {
      if (this.model === 'Client') {
        const { rows } = await db.query('SELECT "oauthMetadataJson" FROM "IntegrationClient" WHERE "oauthClientId"=$1 AND enabled=true AND "firstParty"=true',[id])
        return rows[0]?.oauthMetadataJson ? JSON.parse(rows[0].oauthMetadataJson) : undefined
      }
      const { rows } = await db.query('SELECT * FROM "OAuthArtifact" WHERE model=$1 AND key=$2 AND "expiresAt">NOW()',[this.model,digest(id)])
      const row=rows[0]; if (!row) return undefined
      if (this.model === 'Grant' || ['AccessToken','RefreshToken','AuthorizationCode'].includes(this.model)) {
        const grantId=this.model==='Grant'?id:row.grantId
        const valid=await db.query(`SELECT a.id FROM "IntegrationAuthorization" a JOIN "IntegrationClient" c ON c.id=a."clientId" JOIN "User" u ON u.id=a."userId" JOIN "IntegrationPolicy" p ON p.id='default' WHERE a."oauthGrantId"=$1 AND a."revokedAt" IS NULL AND a."expiresAt">NOW() AND a."needsReauthorization"=false AND c.enabled=true AND c."firstParty"=true AND u."disabledAt" IS NULL AND p.enabled=true`,[grantId])
        if (!valid.rowCount) return undefined
      }
      return { ...row.payload, jti:id, ...(row.consumedAt?{consumed:Math.floor(row.consumedAt.getTime()/1000)}:{}) }
    }
    async findByUid(uid) {
      const { rows }=await db.query('SELECT payload,"consumedAt" FROM "OAuthArtifact" WHERE model=$1 AND uid=$2 AND "expiresAt">NOW()',[this.model,uid])
      return rows[0]?.payload
    }
    async findByUserCode(userCode) {
      const { rows }=await db.query('SELECT payload FROM "OAuthArtifact" WHERE model=$1 AND "userCode"=$2 AND "expiresAt">NOW()',[this.model,userCode])
      return rows[0]?.payload
    }
    async consume(id) {
      const result=await db.query('UPDATE "OAuthArtifact" SET "consumedAt"=NOW() WHERE model=$1 AND key=$2 AND "consumedAt" IS NULL AND "expiresAt">NOW() RETURNING "grantId"',[this.model,digest(id)])
      if (!result.rowCount) {
        const old=await db.query('SELECT "grantId" FROM "OAuthArtifact" WHERE model=$1 AND key=$2',[this.model,digest(id)])
        if(old.rows[0]?.grantId) await this.revokeByGrantId(old.rows[0].grantId)
        throw new Error('OAuth credential already consumed')
      }
    }
    async destroy(id) { await db.query('DELETE FROM "OAuthArtifact" WHERE model=$1 AND key=$2',[this.model,digest(id)]) }
    async revokeByGrantId(grantId) { await db.query('DELETE FROM "OAuthArtifact" WHERE "grantId"=$1 OR (model=\'Grant\' AND key=$2)',[grantId,digest(grantId)]) }
  }
}
