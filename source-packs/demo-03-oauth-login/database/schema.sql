-- Démo 03 — mapping local facultatif entre le compte de l'application et l'identité OIDC UDCShare.
create table if not exists app_oidc_identities (
  id bigserial primary key,
  issuer text not null,
  subject text not null,
  email text,
  display_name text,
  picture_url text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (issuer, subject)
);
create index if not exists app_oidc_identities_email_idx
  on app_oidc_identities(lower(email));
-- Ne stockez pas le Client Secret ni les jetons d'accès dans cette table.
