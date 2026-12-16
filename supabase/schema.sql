-- Généa : schéma Supabase
-- À exécuter une fois dans le projet Supabase : SQL Editor → New query → coller ce fichier → Run.
-- Sécurité : chaque utilisateur ne voit et ne modifie que ses propres arbres et fichiers, et ceux qu'on a partagés avec lui
-- (Row Level Security, voir « Partage » en fin de fichier).

-- ——— Arbres ———
-- L'arbre est stocké tel quel en texte GEDCOM : c'est le format que l'application lit et exporte.
create table if not exists public.trees (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  gedcom text not null,
  person_count integer not null default 0,
  -- incrémentée à chaque enregistrement : détecte les modifications faites sur un autre appareil
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists trees_owner_updated on public.trees (owner, updated_at desc);

alter table public.trees enable row level security;

drop policy if exists "Lire ses arbres" on public.trees;
create policy "Lire ses arbres" on public.trees
  for select using (owner = auth.uid());

drop policy if exists "Créer ses arbres" on public.trees;
create policy "Créer ses arbres" on public.trees
  for insert with check (owner = auth.uid());

drop policy if exists "Modifier ses arbres" on public.trees;
create policy "Modifier ses arbres" on public.trees
  for update using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists "Supprimer ses arbres" on public.trees;
create policy "Supprimer ses arbres" on public.trees
  for delete using (owner = auth.uid());

-- ——— Médias ———
-- Bucket privé ; chemin des fichiers : <id utilisateur>/<id arbre>/medias/<fichier>
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

drop policy if exists "Lire ses médias" on storage.objects;
create policy "Lire ses médias" on storage.objects
  for select using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Ajouter ses médias" on storage.objects;
create policy "Ajouter ses médias" on storage.objects
  for insert with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Remplacer ses médias" on storage.objects;
create policy "Remplacer ses médias" on storage.objects
  for update using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Supprimer ses médias" on storage.objects;
create policy "Supprimer ses médias" on storage.objects
  for delete using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- ——— Partage d'un arbre entre comptes ———
-- Le propriétaire invite d'autres personnes par leur adresse e-mail : elles peuvent lire et modifier l'arbre et ses médias
-- (mais pas le supprimer). L'invitation vaut aussi pour une adresse qui n'a pas encore de compte.
-- Ce bloc peut être exécuté sur une base existante : il complète les règles ci-dessus.

alter table public.trees add column if not exists owner_email text default lower(auth.jwt() ->> 'email');
update public.trees t set owner_email = lower(u.email) from auth.users u where u.id = t.owner and t.owner_email is null;

create table if not exists public.tree_members (
  tree_id uuid not null references public.trees (id) on delete cascade,
  email text not null check (email = lower(email)),
  added_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (tree_id, email)
);
create index if not exists tree_members_email on public.tree_members (email);
alter table public.tree_members enable row level security;

-- Adresse (vérifiée) de l'utilisateur connecté
create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- Fonctions « security definer » : évitent que les règles de trees et tree_members se citent l'une l'autre en boucle
create or replace function public.is_tree_owner(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trees where id = t and owner = auth.uid())
$$;

create or replace function public.can_access_tree(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trees where id = t and owner = auth.uid())
      or exists (select 1 from public.tree_members where tree_id = t and email = public.my_email())
$$;

-- Médias d'un arbre partagé : chemin <propriétaire>/<arbre>/…, accessible à qui a accès à l'arbre
create or replace function public.can_access_media(path text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  parts text[] := storage.foldername(path);
begin
  if parts[2] is null or parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (select 1 from public.trees where id = parts[2]::uuid and owner::text = parts[1])
     and public.can_access_tree(parts[2]::uuid);
end
$$;

drop policy if exists "Lire ses arbres" on public.trees;
-- Le propriétaire est reconnu directement sur la ligne : à la création d'un arbre, la fonction
-- can_access_tree ne voit pas encore la ligne en cours d'insertion (INSERT … RETURNING serait refusé).
create policy "Lire ses arbres" on public.trees
  for select using (owner = auth.uid() or public.can_access_tree(id));

drop policy if exists "Modifier ses arbres" on public.trees;
create policy "Modifier ses arbres" on public.trees
  for update using (owner = auth.uid() or public.can_access_tree(id)) with check (owner = auth.uid() or public.can_access_tree(id));

-- Personne ne peut changer le propriétaire d'un arbre
create or replace function public.keep_tree_owner() returns trigger
language plpgsql as $$
begin
  new.owner := old.owner;
  new.owner_email := coalesce(old.owner_email, new.owner_email);
  return new;
end
$$;
drop trigger if exists trees_keep_owner on public.trees;
create trigger trees_keep_owner before update on public.trees
  for each row execute function public.keep_tree_owner();

drop policy if exists "Voir les membres" on public.tree_members;
create policy "Voir les membres" on public.tree_members
  for select using (public.can_access_tree(tree_id));

drop policy if exists "Inviter" on public.tree_members;
create policy "Inviter" on public.tree_members
  for insert with check (public.is_tree_owner(tree_id));

-- Le propriétaire retire un membre ; un membre peut quitter l'arbre
drop policy if exists "Retirer un membre" on public.tree_members;
create policy "Retirer un membre" on public.tree_members
  for delete using (public.is_tree_owner(tree_id) or email = public.my_email());

drop policy if exists "Lire ses médias" on storage.objects;
create policy "Lire ses médias" on storage.objects
  for select using (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_access_media(name)));

drop policy if exists "Ajouter ses médias" on storage.objects;
create policy "Ajouter ses médias" on storage.objects
  for insert with check (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_access_media(name)));

drop policy if exists "Remplacer ses médias" on storage.objects;
create policy "Remplacer ses médias" on storage.objects
  for update using (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_access_media(name)));
