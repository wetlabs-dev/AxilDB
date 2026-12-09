process.env.NODE_ENV='development'
import pg from 'pg'
import {createOAuthServer} from './server.mjs'
const db=new pg.Client({connectionString:process.env.DATABASE_URL});await db.connect()
const {rows}=await db.query('SELECT value FROM "OAuthSecret" WHERE id=\'runtime\'');await db.end()
const url=new URL(process.env.DATABASE_URL);url.username='axildb_oauth';url.password=rows[0].value.databasePassword
await createOAuthServer({connectionString:url.toString(),baseUrl:process.env.NEXT_PUBLIC_APP_URL})
