-- NOVATECH public developer playground
-- Supabase PostgreSQL reference schema only. Not a dump of UDCShare production data.
-- Apply in the Supabase SQL editor or as a migration. Every row is owned by auth.uid().
-- Visitor API keys are encrypted by the NOVATECH backend; this SQL stores ciphertext only.
-- The three existing public.* tables are preserved; the Playground now uses developer_test.*.

create schema if not exists developer_test;
revoke all on schema developer_test from public, anon, authenticated;
grant usage on schema developer_test to authenticated, service_role;

create table if not exists developer_test.userdemo (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  account_status text not null default 'active' check (account_status in ('active','suspended','deleted')),
  terms_accepted_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists userdemo_email_lower_uidx on developer_test.userdemo (lower(email));

create table if not exists developer_test.userdemo_api_connections (
  id uuid primary key default gen_random_uuid(),
  userdemo_id uuid not null references developer_test.userdemo(id) on delete cascade,
  label text not null default 'Mon API',
  api_base_url text not null,
  project_id text,
  api_key_ciphertext text not null,
  api_key_iv text not null,
  api_key_tag text not null,
  encryption_version smallint not null default 1,
  is_active boolean not null default true,
  last_verified_at timestamptz,
  last_status text check (last_status is null or last_status in ('connected','invalid_key','unavailable','error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint userdemo_api_connections_label_length check (char_length(label) between 1 and 80),
  constraint userdemo_api_connections_url_https check (api_base_url ~ '^https://')
);
create index if not exists userdemo_api_connections_owner_idx on developer_test.userdemo_api_connections (userdemo_id, created_at desc);

create table if not exists developer_test.userdemo_api_test_runs (
  id uuid primary key default gen_random_uuid(),
  userdemo_id uuid not null references developer_test.userdemo(id) on delete cascade,
  connection_id uuid references developer_test.userdemo_api_connections(id) on delete set null,
  endpoint_label text not null,
  http_method text not null default 'GET' check (http_method in ('GET','POST','PUT','PATCH','DELETE')),
  success boolean not null default false,
  http_status integer check (http_status between 100 and 599),
  error_code text,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  response_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists userdemo_api_test_runs_owner_idx on developer_test.userdemo_api_test_runs (userdemo_id, created_at desc);
create index if not exists userdemo_api_test_runs_connection_idx on developer_test.userdemo_api_test_runs (connection_id, created_at desc);

alter table developer_test.userdemo enable row level security;
alter table developer_test.userdemo_api_connections enable row level security;
alter table developer_test.userdemo_api_test_runs enable row level security;
revoke all on developer_test.userdemo from public, anon, authenticated;
revoke all on developer_test.userdemo_api_connections from public, anon, authenticated;
revoke all on developer_test.userdemo_api_test_runs from public, anon, authenticated;
grant select, insert, update on developer_test.userdemo to authenticated;
grant select, insert, update, delete on developer_test.userdemo_api_connections to authenticated;
grant select, insert on developer_test.userdemo_api_test_runs to authenticated;
grant all on developer_test.userdemo to service_role;
grant all on developer_test.userdemo_api_connections to service_role;
grant all on developer_test.userdemo_api_test_runs to service_role;

drop policy if exists userdemo_owner_select on developer_test.userdemo;
create policy userdemo_owner_select on developer_test.userdemo for select to authenticated using ((select auth.uid()) = id);
drop policy if exists userdemo_owner_insert on developer_test.userdemo;
create policy userdemo_owner_insert on developer_test.userdemo for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists userdemo_owner_update on developer_test.userdemo;
create policy userdemo_owner_update on developer_test.userdemo for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists userdemo_connections_owner_select on developer_test.userdemo_api_connections;
create policy userdemo_connections_owner_select on developer_test.userdemo_api_connections for select to authenticated using ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_connections_owner_insert on developer_test.userdemo_api_connections;
create policy userdemo_connections_owner_insert on developer_test.userdemo_api_connections for insert to authenticated with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_connections_owner_update on developer_test.userdemo_api_connections;
create policy userdemo_connections_owner_update on developer_test.userdemo_api_connections for update to authenticated using ((select auth.uid()) = userdemo_id) with check ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_connections_owner_delete on developer_test.userdemo_api_connections;
create policy userdemo_connections_owner_delete on developer_test.userdemo_api_connections for delete to authenticated using ((select auth.uid()) = userdemo_id);

drop policy if exists userdemo_test_runs_owner_select on developer_test.userdemo_api_test_runs;
create policy userdemo_test_runs_owner_select on developer_test.userdemo_api_test_runs for select to authenticated using ((select auth.uid()) = userdemo_id);
drop policy if exists userdemo_test_runs_owner_insert on developer_test.userdemo_api_test_runs;
create policy userdemo_test_runs_owner_insert on developer_test.userdemo_api_test_runs for insert to authenticated with check ((select auth.uid()) = userdemo_id);


-- Recruitment demo 5: public candidate campaigns and owner-scoped applications.
-- Candidate files are stored in the connected UDCShare project Drive. This schema
-- stores applicant details, consent timestamp and the UDCShare file reference only.
create table if not exists developer_test.userdemo_dropzone_campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references developer_test.userdemo(id) on delete cascade,
  connection_id uuid not null references developer_test.userdemo_api_connections(id) on delete restrict,
  title text not null check (char_length(title) between 3 and 140),
  description text not null default '' check (char_length(description) <= 3000),
  public_token_hash text not null unique check (public_token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active' check (status in ('active','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists userdemo_dropzone_campaigns_owner_idx
  on developer_test.userdemo_dropzone_campaigns (owner_id, created_at desc);

create table if not exists developer_test.userdemo_dropzone_applications (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references developer_test.userdemo_dropzone_campaigns(id) on delete cascade,
  owner_id uuid not null references developer_test.userdemo(id) on delete cascade,
  application_code text not null,
  last_name text not null check (char_length(last_name) between 1 and 100),
  middle_name text not null default '' check (char_length(middle_name) <= 100),
  first_name text not null check (char_length(first_name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  phone text not null check (char_length(phone) between 6 and 40),
  city text not null default '' check (char_length(city) <= 120),
  status text not null default 'receiving' check (status in ('receiving','submitted')),
  udcshare_file_id text,
  file_name text,
  file_size bigint check (file_size is null or file_size >= 0),
  mime_type text,
  consent_accepted_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint userdemo_dropzone_application_code_unique unique (campaign_id, application_code)
);
alter table developer_test.userdemo_dropzone_applications
  add column if not exists consent_accepted_at timestamptz;

create index if not exists userdemo_dropzone_applications_campaign_idx
  on developer_test.userdemo_dropzone_applications (campaign_id, status, submitted_at desc);
create index if not exists userdemo_dropzone_applications_owner_idx
  on developer_test.userdemo_dropzone_applications (owner_id, submitted_at desc);
create index if not exists userdemo_dropzone_applications_email_idx
  on developer_test.userdemo_dropzone_applications (campaign_id, lower(email));

alter table developer_test.userdemo_dropzone_campaigns enable row level security;
alter table developer_test.userdemo_dropzone_applications enable row level security;

revoke all on developer_test.userdemo_dropzone_campaigns from public, anon, authenticated;
revoke all on developer_test.userdemo_dropzone_applications from public, anon, authenticated;
grant select, insert, update on developer_test.userdemo_dropzone_campaigns to authenticated;
grant select on developer_test.userdemo_dropzone_applications to authenticated;
grant all on developer_test.userdemo_dropzone_campaigns to service_role;
grant all on developer_test.userdemo_dropzone_applications to service_role;

drop policy if exists dropzone_campaigns_owner_select on developer_test.userdemo_dropzone_campaigns;
create policy dropzone_campaigns_owner_select on developer_test.userdemo_dropzone_campaigns
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists dropzone_campaigns_owner_insert on developer_test.userdemo_dropzone_campaigns;
create policy dropzone_campaigns_owner_insert on developer_test.userdemo_dropzone_campaigns
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists dropzone_campaigns_owner_update on developer_test.userdemo_dropzone_campaigns;
create policy dropzone_campaigns_owner_update on developer_test.userdemo_dropzone_campaigns
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
drop policy if exists dropzone_applications_owner_select on developer_test.userdemo_dropzone_applications;
create policy dropzone_applications_owner_select on developer_test.userdemo_dropzone_applications
  for select to authenticated using ((select auth.uid()) = owner_id);
