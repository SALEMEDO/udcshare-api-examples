-- Démo 05 — base métier d'un portail de recrutement.
-- Les fichiers binaires sont dans le Google Drive autorisé via UDCShare.
-- Cette base ne stocke que les données de candidature et les références des fichiers.
create extension if not exists pgcrypto;

create table if not exists recruitment_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 140),
  description text not null default '' check (char_length(description) <= 3000),
  template_key text not null check (template_key in ('employment','internship','marketing','spontaneous','competition','custom')),
  document_schema jsonb not null default '[]'::jsonb,
  question_schema jsonb not null default '[]'::jsonb,
  pipeline_schema jsonb not null default '["submitted","reviewing","shortlisted","assessment","interview","offer","hired","rejected"]'::jsonb,
  public_token_hash text not null unique,
  status text not null default 'active' check (status in ('active','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists recruitment_campaigns_created_idx on recruitment_campaigns(created_at desc);

create table if not exists recruitment_applications (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references recruitment_campaigns(id) on delete cascade,
  application_code text not null,
  last_name text not null,
  middle_name text not null default '',
  first_name text not null,
  email text not null,
  phone text not null,
  city text not null default '',
  answers jsonb not null default '{}'::jsonb,
  question_schema_snapshot jsonb not null default '[]'::jsonb,
  documents jsonb not null default '[]'::jsonb,
  status text not null default 'receiving' check (status in ('receiving','submitted')),
  recruitment_stage text not null default 'submitted' check (recruitment_stage in ('submitted','reviewing','shortlisted','assessment','interview','offer','hired','rejected')),
  review_score numeric(5,2) check (review_score is null or (review_score >= 0 and review_score <= 100)),
  recruiter_notes text not null default '',
  consent_accepted_at timestamptz not null,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(campaign_id,application_code)
);
create index if not exists recruitment_applications_campaign_idx on recruitment_applications(campaign_id,status,submitted_at desc);
create index if not exists recruitment_applications_stage_idx on recruitment_applications(campaign_id,recruitment_stage,submitted_at desc);
create index if not exists recruitment_applications_email_idx on recruitment_applications(campaign_id,lower(email));

-- The example assumes a single authenticated recruiter account configured
-- through environment variables. For multi-recruiter production deployments,
-- add an organization/user membership table and enforce tenant authorization.
