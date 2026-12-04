-- Initiativer og opslag. Run after schema.sql in the Supabase SQL editor.
create table if not exists public.initiatives (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    title text not null check (length(btrim(title)) between 1 and 120),
    comments text not null default '',
    estimated_budget numeric(14,2) check (estimated_budget is null or estimated_budget >= 0),
    estimated_start_date date,
    time_required text not null default '',
    deadline timestamptz not null,
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create table if not exists public.initiative_votes (
    initiative_id uuid not null references public.initiatives (id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users (id),
    choice smallint not null check (choice in (-1, 1)),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    primary key (initiative_id, user_id)
);

create table if not exists public.initiative_comments (
    id uuid primary key default gen_random_uuid(),
    initiative_id uuid not null references public.initiatives (id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    body text not null check (length(btrim(body)) between 1 and 1000),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create table if not exists public.posts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    body text not null check (length(btrim(body)) between 1 and 5000),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create table if not exists public.post_comments (
    id uuid primary key default gen_random_uuid(),
    post_id uuid not null references public.posts (id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    body text not null check (length(btrim(body)) between 1 and 1000),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create index if not exists initiative_comments_parent_idx on public.initiative_comments (initiative_id, insert_time);
create index if not exists post_comments_parent_idx on public.post_comments (post_id, insert_time);
create index if not exists posts_insert_time_idx on public.posts (insert_time desc);

create or replace function public.check_initiative_deadline() returns trigger
language plpgsql set search_path = '' as $$
begin
    if (tg_op = 'INSERT' or new.deadline is distinct from old.deadline)
       and new.deadline <= clock_timestamp() then
        raise exception 'Fristen skal ligge i fremtiden' using errcode = '22023';
    end if;
    return new;
end $$;

drop trigger if exists initiatives_deadline on public.initiatives;
create trigger initiatives_deadline before insert or update on public.initiatives
    for each row execute function public.check_initiative_deadline();

create or replace function public.check_initiative_vote_deadline() returns trigger
language plpgsql security definer set search_path = '' as $$
declare vote_deadline timestamptz;
begin
    select i.deadline into vote_deadline from public.initiatives i
        where i.id = new.initiative_id for share;
    if vote_deadline is null or vote_deadline <= clock_timestamp() then
        raise exception 'Afstemningen er afsluttet' using errcode = '22023';
    end if;
    return new;
end $$;

drop trigger if exists initiative_votes_deadline on public.initiative_votes;
create trigger initiative_votes_deadline before insert or update on public.initiative_votes
    for each row execute function public.check_initiative_vote_deadline();

drop trigger if exists initiatives_times on public.initiatives;
create trigger initiatives_times before insert or update on public.initiatives
    for each row execute function public.set_row_times();
drop trigger if exists initiative_votes_times on public.initiative_votes;
create trigger initiative_votes_times before insert or update on public.initiative_votes
    for each row execute function public.set_row_times();
drop trigger if exists initiative_comments_times on public.initiative_comments;
create trigger initiative_comments_times before insert or update on public.initiative_comments
    for each row execute function public.set_row_times();
drop trigger if exists posts_times on public.posts;
create trigger posts_times before insert or update on public.posts
    for each row execute function public.set_row_times();
drop trigger if exists post_comments_times on public.post_comments;
create trigger post_comments_times before insert or update on public.post_comments
    for each row execute function public.set_row_times();

alter table public.initiatives enable row level security;
alter table public.initiative_votes enable row level security;
alter table public.initiative_comments enable row level security;
alter table public.posts enable row level security;
alter table public.post_comments enable row level security;

revoke all on public.initiatives, public.initiative_votes, public.initiative_comments,
    public.posts, public.post_comments from anon, authenticated;
grant select on public.initiatives, public.initiative_votes, public.initiative_comments,
    public.posts, public.post_comments to authenticated;
grant insert (author_name, title, comments, estimated_budget, estimated_start_date, time_required, deadline)
    on public.initiatives to authenticated;
grant update (title, comments, estimated_budget, estimated_start_date, time_required, deadline)
    on public.initiatives to authenticated;
grant delete on public.initiatives to authenticated;
grant insert (initiative_id, choice), update (choice) on public.initiative_votes to authenticated;
grant insert (initiative_id, author_name, body) on public.initiative_comments to authenticated;
grant delete on public.initiative_comments to authenticated;
grant insert (author_name, body), update (body), delete on public.posts to authenticated;
grant insert (post_id, author_name, body) on public.post_comments to authenticated;
grant delete on public.post_comments to authenticated;

drop policy if exists initiatives_read on public.initiatives;
create policy initiatives_read on public.initiatives for select to authenticated using (true);
drop policy if exists initiatives_insert on public.initiatives;
create policy initiatives_insert on public.initiatives for insert to authenticated with check (user_id = auth.uid());
drop policy if exists initiatives_update on public.initiatives;
create policy initiatives_update on public.initiatives for update to authenticated
    using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
drop policy if exists initiatives_delete on public.initiatives;
create policy initiatives_delete on public.initiatives for delete to authenticated
    using (user_id = auth.uid() or public.is_admin());

drop policy if exists initiative_votes_read on public.initiative_votes;
create policy initiative_votes_read on public.initiative_votes for select to authenticated using (true);

-- Return display names, not authentication records or email addresses.
create or replace function public.initiative_voters()
returns table (initiative_id uuid, user_id uuid, choice smallint, voter_name text)
language sql stable security definer set search_path = '' as $$
    select v.initiative_id, v.user_id, v.choice,
        coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                 nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                 nullif(split_part(u.email, '@', 1), ''), 'Ukendt')
    from public.initiative_votes v
    join auth.users u on u.id = v.user_id
    where auth.uid() is not null
    order by v.insert_time, v.user_id
$$;
revoke all on function public.initiative_voters() from public, anon;
grant execute on function public.initiative_voters() to authenticated;

drop policy if exists initiative_votes_insert on public.initiative_votes;
create policy initiative_votes_insert on public.initiative_votes for insert to authenticated
    with check (user_id = auth.uid() and exists (
        select 1 from public.initiatives i where i.id = initiative_id and i.deadline > clock_timestamp()
    ));
drop policy if exists initiative_votes_update on public.initiative_votes;
create policy initiative_votes_update on public.initiative_votes for update to authenticated
    using (user_id = auth.uid() and exists (
        select 1 from public.initiatives i where i.id = initiative_id and i.deadline > clock_timestamp()
    ))
    with check (user_id = auth.uid() and exists (
        select 1 from public.initiatives i where i.id = initiative_id and i.deadline > clock_timestamp()
    ));

drop policy if exists initiative_comments_read on public.initiative_comments;
create policy initiative_comments_read on public.initiative_comments for select to authenticated using (true);
drop policy if exists initiative_comments_insert on public.initiative_comments;
create policy initiative_comments_insert on public.initiative_comments for insert to authenticated with check (user_id = auth.uid());
drop policy if exists initiative_comments_delete on public.initiative_comments;
create policy initiative_comments_delete on public.initiative_comments for delete to authenticated using (public.is_admin());

drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select to authenticated using (true);
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated with check (user_id = auth.uid());
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update to authenticated
    using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists post_comments_read on public.post_comments;
create policy post_comments_read on public.post_comments for select to authenticated using (true);
drop policy if exists post_comments_insert on public.post_comments;
create policy post_comments_insert on public.post_comments for insert to authenticated with check (user_id = auth.uid());
drop policy if exists post_comments_delete on public.post_comments;
create policy post_comments_delete on public.post_comments for delete to authenticated using (public.is_admin());

-- Status is computed from the database clock and votes; no scheduled task is required.
create or replace view public.initiative_results with (security_invoker = true) as
select i.*, statement_timestamp() as server_time,
    count(v.user_id) filter (where v.choice = 1) as positive_votes,
    count(v.user_id) filter (where v.choice = -1) as negative_votes,
    case when i.deadline > statement_timestamp() then 'voting'
         when count(v.user_id) filter (where v.choice = 1) > count(v.user_id) filter (where v.choice = -1)
              then 'approved'
         else 'dismissed' end as result
from public.initiatives i
left join public.initiative_votes v on v.initiative_id = i.id
group by i.id;
revoke all on public.initiative_results from public, anon;
grant select on public.initiative_results to authenticated;

-- Paths: posts/<post id>/<post or comment id>/<file>,
-- or initiatives/<initiative id>/<comment id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community-photos', 'community-photos', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists community_photos_read on storage.objects;
create policy community_photos_read on storage.objects for select to authenticated using (
    bucket_id = 'community-photos' and array_length(storage.foldername(name), 1) = 3 and (
        ((storage.foldername(name))[1] = 'posts' and exists (
            select 1 from public.posts p where p.id::text = (storage.foldername(name))[2]
              and (p.id::text = (storage.foldername(name))[3] or exists (
                  select 1 from public.post_comments c where c.post_id = p.id and c.id::text = (storage.foldername(name))[3]
              ))
        )) or
        ((storage.foldername(name))[1] = 'initiatives' and exists (
            select 1 from public.initiative_comments c
            where c.initiative_id::text = (storage.foldername(name))[2] and c.id::text = (storage.foldername(name))[3]
        ))
    )
);

drop policy if exists community_photos_insert on storage.objects;
create policy community_photos_insert on storage.objects for insert to authenticated with check (
    bucket_id = 'community-photos' and array_length(storage.foldername(name), 1) = 3 and (
        ((storage.foldername(name))[1] = 'posts' and exists (
            select 1 from public.posts p where p.id::text = (storage.foldername(name))[2] and (
                (p.id::text = (storage.foldername(name))[3] and (p.user_id = auth.uid() or public.is_admin())) or exists (
                    select 1 from public.post_comments c where c.post_id = p.id
                      and c.id::text = (storage.foldername(name))[3] and c.user_id = auth.uid()
                )
            )
        )) or
        ((storage.foldername(name))[1] = 'initiatives' and exists (
            select 1 from public.initiative_comments c
            where c.initiative_id::text = (storage.foldername(name))[2]
              and c.id::text = (storage.foldername(name))[3] and c.user_id = auth.uid()
        ))
    )
);

drop policy if exists community_photos_delete on storage.objects;
create policy community_photos_delete on storage.objects for delete to authenticated using (
    bucket_id = 'community-photos' and array_length(storage.foldername(name), 1) = 3 and (
        ((storage.foldername(name))[1] = 'posts' and exists (
            select 1 from public.posts p where p.id::text = (storage.foldername(name))[2] and (
                p.id::text = (storage.foldername(name))[3] or exists (
                    select 1 from public.post_comments c where c.post_id = p.id and c.id::text = (storage.foldername(name))[3]
                )
            ) and (p.user_id = auth.uid() or public.is_admin() or exists (
                select 1 from public.post_comments c where c.post_id = p.id
                  and c.id::text = (storage.foldername(name))[3] and c.user_id = auth.uid()
            ))
        )) or
        ((storage.foldername(name))[1] = 'initiatives' and exists (
            select 1 from public.initiative_comments c join public.initiatives i on i.id = c.initiative_id
            where c.initiative_id::text = (storage.foldername(name))[2]
              and c.id::text = (storage.foldername(name))[3]
              and (c.user_id = auth.uid() or i.user_id = auth.uid() or public.is_admin())
        ))
    )
);
