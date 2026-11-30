-- Permit each authenticated NOVATECH developer to use only their own one-time OAuth state rows.
-- The PKCE verifier remains AES-256-GCM encrypted; anonymous access and cross-user access stay denied.

alter table developer_test.userdemo_oauth_states enable row level security;

revoke all on developer_test.userdemo_oauth_states from public, anon, authenticated;
grant select, insert, delete on developer_test.userdemo_oauth_states to authenticated;

drop policy if exists userdemo_oauth_states_owner_select on developer_test.userdemo_oauth_states;
create policy userdemo_oauth_states_owner_select
  on developer_test.userdemo_oauth_states for select to authenticated
  using ((select auth.uid()) = userdemo_id);

drop policy if exists userdemo_oauth_states_owner_insert on developer_test.userdemo_oauth_states;
create policy userdemo_oauth_states_owner_insert
  on developer_test.userdemo_oauth_states for insert to authenticated
  with check ((select auth.uid()) = userdemo_id);

drop policy if exists userdemo_oauth_states_owner_delete on developer_test.userdemo_oauth_states;
create policy userdemo_oauth_states_owner_delete
  on developer_test.userdemo_oauth_states for delete to authenticated
  using ((select auth.uid()) = userdemo_id);

comment on table developer_test.userdemo_oauth_states is
  'One-time OAuth state rows. Authenticated access is owner-scoped by RLS; PKCE verifier is AES-256-GCM encrypted.';
