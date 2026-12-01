-- NOVATECH test project only.
-- Extend the public engagement registry and likes RPC from demos 1-2 to demos 1-5.
-- This migration preserves existing view and like rows.
insert into private.novatech_demos
  (slug, title, description, demo_url, preview_url, sort_order, is_active)
values
  ('oauth-login',
   'Démo 3 — Connexion et identité UDCShare',
   'OAuth 2.0 / OpenID Connect : authentifier un utilisateur UDCShare et lire les informations de profil autorisées.',
   'https://novatech-test.udcshare.com/app.html?next=%2Foauth-login.html',
   'https://novatech-test.udcshare.com/oauth-login.html',
   3, true),
  ('oauth-files',
   'Démo 4 — Connexion OAuth + API fichiers',
   'Associer une connexion OAuth à une ressource API fichiers pour lister, envoyer, télécharger et supprimer les fichiers autorisés.',
   'https://novatech-test.udcshare.com/app.html?next=%2Foauth-files.html',
   'https://novatech-test.udcshare.com/oauth-files.html',
   4, true),
  ('recrutement',
   'Démo 5 — Recrutement digital',
   'Créer des campagnes de recrutement multi-modèles, recevoir les dossiers et suivre les candidatures.',
   'https://novatech-test.udcshare.com/app.html?next=%2Fdropzone.html',
   'https://novatech-test.udcshare.com/dropzone.html',
   5, true)
on conflict (slug) do update set
  title = excluded.title,
  description = excluded.description,
  demo_url = excluded.demo_url,
  preview_url = excluded.preview_url,
  sort_order = excluded.sort_order,
  is_active = true,
  updated_at = now();

create or replace function public.novatech_demo_toggle_like(
  p_demo_slug text,
  p_liked boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  if p_demo_slug is null or not exists (
    select 1
    from private.novatech_demos d
    where d.slug = p_demo_slug and d.is_active
  ) then
    raise exception 'DEMO_NOT_FOUND' using errcode = '22023';
  end if;

  if p_liked is null then
    raise exception 'INVALID_ARGUMENT' using errcode = '22023';
  end if;

  if p_liked then
    insert into private.novatech_demo_likes (demo_slug, user_id)
    values (p_demo_slug, auth.uid())
    on conflict (demo_slug, user_id) do nothing;
  else
    delete from private.novatech_demo_likes
    where demo_slug = p_demo_slug and user_id = auth.uid();
  end if;

  return public.novatech_demo_engagement(p_demo_slug, null);
end;
$$;

revoke all on function public.novatech_demo_toggle_like(text, boolean) from public, anon;
grant execute on function public.novatech_demo_toggle_like(text, boolean) to authenticated;
