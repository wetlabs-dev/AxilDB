DO $$
DECLARE credential TEXT;
BEGIN
  SELECT value->>'databasePassword' INTO credential FROM "OAuthSecret" WHERE id='runtime';
  IF credential IS NULL OR credential !~ '^[A-Za-z0-9_-]{64}$' THEN
    RAISE EXCEPTION 'OAuth database credential is not provisioned';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='axildb_oauth') THEN
    CREATE ROLE axildb_oauth LOGIN;
  END IF;
  EXECUTE format('ALTER ROLE axildb_oauth PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', credential);
END $$;
GRANT USAGE ON SCHEMA public TO axildb_oauth;
GRANT SELECT,INSERT,UPDATE,DELETE ON "OAuthArtifact" TO axildb_oauth;
GRANT SELECT ON "OAuthSecret", "IntegrationAuthorization", "IntegrationPolicy", "OAuthConsent" TO axildb_oauth;
GRANT SELECT (id,"disabledAt") ON "User" TO axildb_oauth;
GRANT SELECT,INSERT ON "IntegrationClient" TO axildb_oauth;
GRANT INSERT ON "IntegrationActivity" TO axildb_oauth;
GRANT SELECT,INSERT,UPDATE,DELETE ON "IntegrationRateWindow" TO axildb_oauth;
