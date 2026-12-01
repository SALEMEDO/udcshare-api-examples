-- Démo 01 — schéma local facultatif.
-- Aucun fichier binaire UDCShare n'est stocké dans PostgreSQL.
create table if not exists portal_user_preferences (
  user_id text primary key,
  display_name text,
  default_sort text not null default 'created_at_desc',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists portal_activity_log (
  id bigserial primary key,
  user_id text not null,
  action text not null check (action in ('list','upload','download','delete')),
  udcshare_file_id text,
  file_name text,
  created_at timestamptz not null default now()
);

create index if not exists portal_activity_log_user_created_idx
  on portal_activity_log(user_id, created_at desc);

-- L'identifiant UDCShare est une référence. Les octets du fichier restent
-- dans le Google Drive attaché à la ressource API UDCShare.
