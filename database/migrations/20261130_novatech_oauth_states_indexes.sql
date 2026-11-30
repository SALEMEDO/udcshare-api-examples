-- Index the owner and connection foreign keys used by NOVATECH OAuth state lookups.
create index if not exists userdemo_oauth_states_owner_idx
  on developer_test.userdemo_oauth_states (userdemo_id, expires_at desc);
create index if not exists userdemo_oauth_states_connection_idx
  on developer_test.userdemo_oauth_states (connection_id);
