-- Généa : schéma Supabase
-- À exécuter une fois dans le projet Supabase : SQL Editor → New query → coller ce fichier → Run.
-- Sécurité : chaque utilisateur ne voit et ne modifie que ses propres arbres et fichiers (Row Level Security).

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
