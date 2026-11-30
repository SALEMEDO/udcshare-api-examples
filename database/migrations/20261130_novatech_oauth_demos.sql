-- NOVATECH public OAuth demos 3 and 4.
-- Additive only. Apply ONLY to the UDCShare Test project (aptsndwskxgzadmkylmm).
-- Demo 1/2 API-only tables remain untouched; no production schema is targeted.

create table if not exists developer_test.userdemo_oauth_connections (
  id uuid primary key default gen_random_uuid(),
  userdemo_id uuid not null references developer_test.userdemo(id) on delete cascade,
  demo_slug text not null check (demo_slug in ('oauth-only', 'oauth-api')),
  label text not null default 'Application OAuth',
  client_id text not null check (char_length(client_id) between 8 and 255),
  oauth_client_secret_ciphertext text not null,
  oauth_client_secret_iv text not null,
  oauth_client_secret_tag text not null,
  redirect_uri text not null check (redirect_uri ~ '^https://'),
  scopes text[] not null,
  environment_mode text not null default 'sandbox',
  api_base_url text,
  api_client_id text,
  api_key_ciphertext text,
  api_key_iv text,
  api_key_tag text,
  encryption_version smallint not null default 1,
  is_active boolean not null default true,
  last_connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint userdemo_oauth_connections_owner_demo_unique unique (userdemo_id, demo_slug),
  constraint userdemo_oauth_connections_scopes_check check (
    (demo_slug = 'oauth-only' and scopes = array['openid','profile','email']::text[])
    or
    (demo_slug = 'oauth-api' and scopes = array['openid','profile','email','files:read','files:write','files:delete']::text[])
  ),
  constraint userdemo_oauth_connections_api_credentials_check check (
    (demo_slug = 'oauth-only' and api_base_url is null and api_client_id is null
      and api_key_ciphertext is null and api_key_iv is null and api_key_tag is null)
    or
    (demo_slug = 'oauth-api' and api_base_url ~ '^https://' and api_client_id is not null
      and api_key_ciphertext is not null and api_key_iv is not null and api_key_tag is not null)
  )
);

create index if not exists userdemo_oauth_connections_owner_idx
  on developer_test.userdemo_oauth_connections (userdemo_id, created_at desc);

create table if not exists developer_test.userdemo_oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  userdemo_id uuid not null references developer_test.userdemo(id) on delete cascade,
  connection_id uuid not null references developer_test.userdemo_oauth_connections(id) on delete cascade,
  demo_slug text not null check (demo_slug in ('oauth-only', 'oauth-api')),
  session_token_hash text not null unique check (session_token_hash ~ '^[0-9a-f]{64}$'),
  access_token_hash text not null check (access_token_hash ~ '^[0-9a-f]{64}$'),
  refresh_token_hash text check (refresh_token_hash is null or refresh_token_hash ~ '^[0-9a-f]{64}$'),
  access_token_ciphertext text not null,
  access_token_iv text not null,
  access_token_tag text not null,
  refresh_token_ciphertext text,
  refresh_token_iv text,
  refresh_token_tag text,
  scopes text[] not null,
  identity jsonb not null default '{}'::jsonb,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint userdemo_oauth_tokens_demo_connection_fk check (demo_slug in ('oauth-only', 'oauth-api')),
  constraint userdemo_oauth_tokens_refresh_cipher_check check (
    (refresh_token_ciphertext is null and refresh_token_iv is null and refresh_token_tag is null)
    or
    (refresh_token_ciphertext is not null and refresh_token_iv is not null and refresh_token_tag is not null)
  )
);

create index if not exists userdemo_oauth_tokens_owner_demo_idx
  on developer_test.userdemo_oauth_tokens (userdemo_id, demo_slug, created_at desc);
create index if not exists userdemo_oauth_tokens_connection_idx
  on developer_test.userdemo_oauth_tokens (connection_id, access_expires_at desc);

alter table developer_test.userdemo_oauth_connections enable row level security;
alter table developer_test.userdemo_oauth_tokens enable row level security;

revoke all on developer_test.userdemo_oauth_connections from public, anon, authenticated;
revoke all on developer_test.userdemo_oauth_tokens from public, anon, authenticated;
grant select, insert, update, delete on developer_test.userdemo_oauth_connections to authenticated;
grant select, insert, update, delete on developer_test.userdemo_oauth_tokens to authenticated;
grant all on developer_test.userdemo_oauth_connections to service_role;
grant all on developer_test.userdemo_oauth_tokens to service_role;

drop policy if exists userdemo_oauth_connections_owner_select on developer_test.userdemo_oauth_connections;
create policy userdemo_oauth_connections_owner_select
  on developer_test.userdemo_oauth_connections for select to authenticated
  using ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_connections_owner_insert on developer_test.userdemo_oauth_connections;
create policy userdemo_oauth_connections_owner_insert
  on developer_test.userdemo_oauth_connections for insert to authenticated
  with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_connections_owner_update on developer_test.userdemo_oauth_connections;
create policy userdemo_oauth_connections_owner_update
  on developer_test.userdemo_oauth_connections for update to authenticated
  using ((select auth.uid()) = userdemo_id)
  with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_connections_owner_delete on developer_test.userdemo_oauth_connections;
create policy userdemo_oauth_connections_owner_delete
  on developer_test.userdemo_oauth_connections for delete to authenticated
  using ((select auth.uid()) = userdemo_id);

drop policy if exists userdemo_oauth_tokens_owner_select on developer_test.userdemo_oauth_tokens;
create policy userdemo_oauth_tokens_owner_select
  on developer_test.userdemo_oauth_tokens for select to authenticated
  using ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_tokens_owner_insert on developer_test.userdemo_oauth_tokens;
create policy userdemo_oauth_tokens_owner_insert
  on developer_test.userdemo_oauth_tokens for insert to authenticated
  with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_tokens_owner_update on developer_test.userdemo_oauth_tokens;
create policy userdemo_oauth_tokens_owner_update
  on developer_test.userdemo_oauth_tokens for update to authenticated
  using ((select auth.uid()) = userdemo_id)
  with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_oauth_tokens_owner_delete on developer_test.userdemo_oauth_tokens;
create policy userdemo_oauth_tokens_owner_delete
  on developer_test.userdemo_oauth_tokens for delete to authenticated
  using ((select auth.uid()) = userdemo_id);

comment on table developer_test.userdemo_oauth_connections is
  'NOVATECH OAuth demo credentials; secrets are AES-256-GCM encrypted and separated by demo.';
comment on table developer_test.userdemo_oauth_tokens is
  'NOVATECH OAuth demo sessions; bearer/refresh tokens are encrypted at rest and also SHA-256 fingerprinted.';

-- OAuth authorization state is one-time, short-lived and server-only.
create table if not exists developer_test.userdemo_oauth_states (
  state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  userdemo_id uuid not null references developer_test.userdemo(id) on delete cascade,
  connection_id uuid not null references developer_test.userdemo_oauth_connections(id) on delete cascade,
  demo_slug text not null check (demo_slug in ('oauth-only', 'oauth-api')),
  verifier_ciphertext text not null,
  verifier_iv text not null,
  verifier_tag text not null,
  nonce_hash text not null check (nonce_hash ~ '^[0-9a-f]{64}$'),
  redirect_uri text not null check (redirect_uri ~ '^https://'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists userdemo_oauth_states_expiry_idx
  on developer_test.userdemo_oauth_states (expires_at);
alter table developer_test.userdemo_oauth_states enable row level security;
revoke all on developer_test.userdemo_oauth_states from public, anon, authenticated;
grant all on developer_test.userdemo_oauth_states to service_role;
