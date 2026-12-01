-- Démo 04 — mapping local entre une identité OAuth et le profil de l'application.
create table if not exists app_udcshare_identities (
  id bigserial primary key,
  issuer text not null,
  subject text not null,
  email text,
  display_name text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (issuer,subject)
);
create table if not exists app_file_actions (
  id bigserial primary key,
  app_user_id bigint references app_udcshare_identities(id) on delete set null,
  action text not null check (action in ('list','upload','download','delete')),
  udcshare_file_id text,
  file_name text,
  created_at timestamptz not null default now()
);
-- Le contenu des fichiers reste dans le Google Drive configuré dans UDCShare.
-- Ne stockez pas le Client Secret OAuth ni la clé API dans ces tables en clair.
