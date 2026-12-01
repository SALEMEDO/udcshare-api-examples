-- NOVATECH OAuth application branding retrieved from a verified UDCShare client.
-- Applies to the isolated developer_test namespace only.
ALTER TABLE developer_test.userdemo_oauth_connections
  ADD COLUMN IF NOT EXISTS application_name text,
  ADD COLUMN IF NOT EXISTS application_logo_url text;

COMMENT ON COLUMN developer_test.userdemo_oauth_connections.application_name
  IS 'Public display name returned by the verified UDCShare OAuth client.';
COMMENT ON COLUMN developer_test.userdemo_oauth_connections.application_logo_url
  IS 'Validated public UDCShare OAuth application logo URL; never an OAuth credential.';
