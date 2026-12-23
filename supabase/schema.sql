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

-- ——— Droits de chaque personne invitée ———
-- editor : lit et modifie · contributor : lit et propose des modifications à valider · reader : lit seulement
-- restricted : lit une copie où les personnes vivantes sont masquées
-- Ce bloc peut être exécuté sur une base existante : les personnes déjà invitées gardent le droit de modifier.

alter table public.tree_members add column if not exists role text not null default 'editor';
alter table public.tree_members drop constraint if exists tree_members_role;
alter table public.tree_members add constraint tree_members_role check (role in ('editor', 'contributor', 'reader', 'restricted'));
-- Boutons de téléchargement proposés ou non par l'application
alter table public.tree_members add column if not exists can_export boolean not null default true;
-- Dernière ouverture de l'arbre par cette personne
alter table public.tree_members add column if not exists seen_at timestamptz;

-- Copie sans les personnes vivantes, préparée par l'application du propriétaire ou d'une personne qui peut modifier.
-- Aucune règle d'accès direct : elle ne se lit et ne s'écrit que par les fonctions ci-dessous.
create table if not exists public.tree_copies (
  tree_id uuid primary key references public.trees (id) on delete cascade,
  -- version de l'arbre dont elle est tirée
  version integer not null,
  gedcom text not null,
  person_count integer not null default 0,
  -- documents encore cités dans la copie, les seuls ouverts à une personne au droit restreint
  files text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.tree_copies enable row level security;

-- ——— Lien public ———
-- Au plus un lien par arbre. Qui a le jeton lit, sans compte, la copie sans les personnes vivantes et les documents qu'elle cite.
-- Le propriétaire crée et supprime le lien ; le jeton est toujours tiré au sort par la base.
create table if not exists public.tree_links (
  tree_id uuid primary key references public.trees (id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.tree_links enable row level security;
revoke all on public.tree_links from anon, authenticated;
grant select, delete on public.tree_links to authenticated;
grant insert (tree_id) on public.tree_links to authenticated;

drop policy if exists "Voir son lien public" on public.tree_links;
create policy "Voir son lien public" on public.tree_links
  for select using (public.is_tree_owner(tree_id));
drop policy if exists "Créer son lien public" on public.tree_links;
create policy "Créer son lien public" on public.tree_links
  for insert with check (public.is_tree_owner(tree_id));
drop policy if exists "Supprimer son lien public" on public.tree_links;
create policy "Supprimer son lien public" on public.tree_links
  for delete using (public.is_tree_owner(tree_id));

-- L'arbre d'un lien : son nom et sa copie masquée, jamais l'arbre complet. Rien si le lien n'existe pas ou plus.
create or replace function public.open_link(k uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'owner', t.owner, 'name', t.name, 'person_count', coalesce(c.person_count, 0), 'version', coalesce(c.version, 0), 'gedcom', c.gedcom)
  from public.tree_links l join public.trees t on t.id = l.tree_id left join public.tree_copies c on c.tree_id = l.tree_id
  where l.token = k
$$;

-- Document d'un arbre ouvert par un lien : le jeton doit accompagner la demande (en-tête « x-genea-link »).
-- Sans lui, connaître ou deviner un chemin ne donne rien, et la liste des fichiers reste vide.
create or replace function public.link_opens(t uuid, file text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  k text := nullif(current_setting('request.headers', true), '')::json ->> 'x-genea-link';
begin
  if t is null or k is null then return false; end if;
  return exists (
    select 1 from public.tree_links l join public.tree_copies c on c.tree_id = l.tree_id
    where l.tree_id = t and l.token::text = lower(k) and file = any (c.files)
  );
end
$$;

create or replace function public.tree_role(t uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null else coalesce(
    (select 'owner' from public.trees where id = t and owner = auth.uid()),
    (select role from public.tree_members where tree_id = t and email = public.my_email())
  ) end
$$;

-- Accès à l'arbre complet : un droit restreint n'en fait pas partie
create or replace function public.can_access_tree(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.tree_role(t) in ('owner', 'editor', 'contributor', 'reader'), false)
$$;

create or replace function public.can_edit_tree(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.tree_role(t) in ('owner', 'editor'), false)
$$;

drop policy if exists "Modifier ses arbres" on public.trees;
create policy "Modifier ses arbres" on public.trees
  for update using (owner = auth.uid() or public.can_edit_tree(id)) with check (owner = auth.uid() or public.can_edit_tree(id));

-- Qui ne peut que lire ne voit pas les adresses des autres invités
drop policy if exists "Voir les membres" on public.tree_members;
create policy "Voir les membres" on public.tree_members
  for select using (public.can_edit_tree(tree_id) or (auth.uid() is not null and email = public.my_email()));

drop policy if exists "Changer un droit" on public.tree_members;
create policy "Changer un droit" on public.tree_members
  for update using (public.is_tree_owner(tree_id)) with check (public.is_tree_owner(tree_id));

-- Arbre auquel appartient un fichier : chemin <propriétaire>/<arbre>/…
create or replace function public.tree_of_media(path text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  parts text[] := string_to_array(path, '/');
begin
  if parts[2] is null or parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return (select id from public.trees where id = parts[2]::uuid and owner::text = parts[1]);
end
$$;

create or replace function public.can_access_media(path text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  t uuid := public.tree_of_media(path);
  r text := public.tree_role(t);
begin
  -- Documents proposés, pas encore acceptés : pour leur auteur et ceux qui valident
  if split_part(path, '/', 3) = 'propositions' then
    return coalesce(r in ('owner', 'editor') or (r = 'contributor' and split_part(path, '/', 4) = auth.uid()::text), false);
  end if;
  if r = 'restricted' then
    return exists (
      select 1 from public.tree_copies c
      where c.tree_id = t and array_to_string((string_to_array(path, '/'))[3:], '/') = any (c.files)
    );
  end if;
  return coalesce(r in ('owner', 'editor', 'contributor', 'reader'), false)
    or public.link_opens(t, array_to_string((string_to_array(path, '/'))[3:], '/'));
end
$$;

-- Un contributeur n'écrit que dans son dossier : <propriétaire>/<arbre>/propositions/<son compte>/…
create or replace function public.can_write_media(path text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    case public.tree_role(public.tree_of_media(path))
      when 'owner' then true
      when 'editor' then true
      when 'contributor' then split_part(path, '/', 3) = 'propositions' and split_part(path, '/', 4) = auth.uid()::text
    end, false)
$$;

drop policy if exists "Ajouter ses médias" on storage.objects;
create policy "Ajouter ses médias" on storage.objects
  for insert with check (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_write_media(name)));

drop policy if exists "Remplacer ses médias" on storage.objects;
create policy "Remplacer ses médias" on storage.objects
  for update using (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.can_write_media(name)));

-- Modifications proposées par les contributeurs. Au plus une proposition en attente par personne et par arbre : la suivante la remplace.
-- Lecture par son auteur et ceux qui valident ; écriture seulement par les fonctions plus bas.
create table if not exists public.tree_proposals (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references public.trees (id) on delete cascade,
  author uuid not null references auth.users (id) on delete cascade,
  author_email text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'refused')),
  -- change à chaque nouvel envoi : on ne valide que ce qu'on a relu
  revision integer not null default 1,
  -- [{ key, before, after }] : texte de chaque fiche, avant et après
  changes jsonb not null,
  message text not null default '',
  answer text not null default '',
  -- fiches retenues
  accepted text[] not null default '{}',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index if not exists tree_proposals_pending on public.tree_proposals (tree_id, author) where status = 'pending';
create index if not exists tree_proposals_tree on public.tree_proposals (tree_id, created_at);
alter table public.tree_proposals enable row level security;
revoke insert, update, delete, truncate on public.tree_proposals from anon, authenticated;
drop policy if exists "Lire les propositions" on public.tree_proposals;
create policy "Lire les propositions" on public.tree_proposals
  for select using (public.can_edit_tree(tree_id) or (author = auth.uid() and public.tree_role(tree_id) = 'contributor'));

create or replace function public.send_proposal(t uuid, body jsonb, note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.tree_proposals;
begin
  if public.tree_role(t) is distinct from 'contributor' then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if jsonb_typeof(body) <> 'array' or octet_length(body::text) > 5000000 then
    raise exception 'payload too large';
  end if;
  insert into public.tree_proposals (tree_id, author, author_email, changes, message)
  values (t, auth.uid(), public.my_email(), body, left(coalesce(note, ''), 2000))
  on conflict (tree_id, author) where status = 'pending' do update
    set changes = excluded.changes, message = excluded.message, revision = tree_proposals.revision + 1, created_at = now()
  returning * into p;
  return jsonb_build_object('id', p.id, 'revision', p.revision);
end
$$;

create or replace function public.withdraw_proposal(t uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.tree_proposals where tree_id = t and author = auth.uid() and status = 'pending'
$$;

-- Enregistre l'arbre avec les changements retenus et clôt la proposition, d'un seul coup.
-- Rien (null) si l'arbre ou la proposition a changé depuis la relecture.
create or replace function public.accept_proposal(p uuid, r integer, v integer, body text, persons integer, keys text[], note text) returns integer
language plpgsql security definer set search_path = public as $$
declare
  t uuid := (select tree_id from public.tree_proposals where id = p);
begin
  if t is null or not public.can_edit_tree(t) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  perform 1 from public.trees where id = t and version = v for update;
  if not found then return null; end if;
  update public.tree_proposals
    set status = 'accepted', accepted = coalesce(keys, '{}'), answer = left(coalesce(note, ''), 2000), decided_at = now()
    where id = p and status = 'pending' and revision = r;
  if not found then return null; end if;
  update public.trees set gedcom = body, person_count = persons, version = v + 1, updated_at = now() where id = t;
  return v + 1;
end
$$;

create or replace function public.refuse_proposal(p uuid, r integer, note text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.can_edit_tree((select tree_id from public.tree_proposals where id = p)), false) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  update public.tree_proposals set status = 'refused', answer = left(coalesce(note, ''), 2000), decided_at = now()
    where id = p and status = 'pending' and revision = r;
  return found;
end
$$;

-- Arbres ouverts à l'utilisateur (ou un seul), avec son droit sur chacun
-- (supprimée d'abord : une fonction ne peut pas changer de colonnes)
drop function if exists public.tree_list(uuid);
create function public.tree_list(t uuid default null)
returns table (
  id uuid, owner uuid, owner_email text, name text, person_count integer, version integer, updated_at timestamptz,
  role text, can_export boolean, copy_stale boolean, proposals integer
)
language sql stable security definer set search_path = public as $$
  select a.id, a.owner, a.owner_email, a.name,
    case when a.role = 'restricted' then coalesce(c.person_count, 0) else a.person_count end,
    case when a.role = 'restricted' then coalesce(c.version, 0) else a.version end,
    case when a.role = 'restricted' then coalesce(c.updated_at, a.updated_at) else a.updated_at end,
    a.role,
    a.role in ('owner', 'editor') or a.can_export,
    -- copie à refaire par qui voit l'arbre complet et peut l'écrire
    a.role in ('owner', 'editor') and c.version is distinct from a.version
      and (exists (select 1 from public.tree_members r where r.tree_id = a.id and r.role = 'restricted')
        or exists (select 1 from public.tree_links k where k.tree_id = a.id)),
    -- propositions à relire
    case when a.role in ('owner', 'editor') then (select count(*)::integer from public.tree_proposals q where q.tree_id = a.id and q.status = 'pending') else 0 end
  from (
    select x.id, x.owner, x.owner_email, x.name, x.person_count, x.version, x.updated_at, 'owner'::text as role, true as can_export
    from public.trees x where x.owner = auth.uid()
    union all
    select x.id, x.owner, x.owner_email, x.name, x.person_count, x.version, x.updated_at, m.role, m.can_export
    from public.tree_members m join public.trees x on x.id = m.tree_id
    where auth.uid() is not null and m.email = public.my_email() and x.owner <> auth.uid()
  ) a
  left join public.tree_copies c on c.tree_id = a.id
  where t is null or a.id = t
  order by 7 desc
$$;

-- Texte de l'arbre : l'original, ou la copie masquée pour un droit restreint. Rien si l'arbre n'est pas ouvert à l'utilisateur.
create or replace function public.open_tree(t uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r text := public.tree_role(t);
  body text;
  info jsonb;
begin
  if r is null then return null; end if;
  -- L'arbre ne change pas entre la lecture de sa version et celle de son texte
  perform 1 from public.trees where id = t for share;
  update public.tree_members set seen_at = now() where tree_id = t and email = public.my_email();
  if r = 'restricted' then
    select gedcom into body from public.tree_copies where tree_id = t;
  else
    select gedcom into body from public.trees where id = t;
  end if;
  select to_jsonb(l) into info from public.tree_list(t) l;
  return info || jsonb_build_object('gedcom', body);
end
$$;

-- Dépose la copie masquée de la version `v`. Ignorée si l'arbre a changé entre-temps.
create or replace function public.put_tree_copy(t uuid, v integer, body text, persons integer, documents text[]) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_tree(t) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  perform 1 from public.trees where id = t and version = v for share;
  if not found then return false; end if;
  insert into public.tree_copies (tree_id, version, gedcom, person_count, files)
  values (t, v, body, persons, coalesce(documents, '{}'))
  on conflict (tree_id) do update
    set version = excluded.version, gedcom = excluded.gedcom, person_count = excluded.person_count, files = excluded.files, updated_at = now();
  return true;
end
$$;

revoke all on public.tree_copies from anon, authenticated;
revoke execute on function public.tree_list(uuid), public.open_tree(uuid), public.put_tree_copy(uuid, integer, text, integer, text[]),
  public.send_proposal(uuid, jsonb, text), public.withdraw_proposal(uuid), public.accept_proposal(uuid, integer, integer, text, integer, text[], text),
  public.refuse_proposal(uuid, integer, text) from public, anon;
grant execute on function public.tree_list(uuid), public.open_tree(uuid), public.put_tree_copy(uuid, integer, text, integer, text[]),
  public.send_proposal(uuid, jsonb, text), public.withdraw_proposal(uuid), public.accept_proposal(uuid, integer, integer, text, integer, text[], text),
  public.refuse_proposal(uuid, integer, text) to authenticated;
revoke execute on function public.open_link(uuid) from public;
grant execute on function public.open_link(uuid) to anon, authenticated;
-- L'application voit les nouvelles colonnes et fonctions tout de suite
notify pgrst, 'reload schema';
