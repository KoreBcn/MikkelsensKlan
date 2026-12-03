-- MikkelsensKlan: calendar bookings. Run in the Supabase SQL editor (safe to re-run).

create table if not exists public.bookings (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    booker_name text not null check (length(btrim(booker_name)) > 0),
    start_date date not null,
    end_date date not null,
    comment text not null default '',
    status text not null default 'active' check (status in ('active', 'cancelled')),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    cancelled_time timestamptz,
    constraint bookings_dates_ordered check (end_date >= start_date),
    -- Stays occupy nights [start, end): one may check out the morning another checks in, nothing more.
    constraint bookings_no_overlap exclude using gist (
        daterange(start_date, case when end_date > start_date then end_date else start_date + 1 end, '[)') with &&
    ) where (status = 'active')
);

-- Upgrade for databases created with the older inclusive rule.
alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap exclude using gist (
    daterange(start_date, case when end_date > start_date then end_date else start_date + 1 end, '[)') with &&
) where (status = 'active');

create index if not exists bookings_start_date_idx on public.bookings (start_date);

-- Server-managed timestamps: clients cannot set or alter them.
create or replace function public.bookings_set_times() returns trigger
language plpgsql as $$
begin
    if tg_op = 'INSERT' then
        new.insert_time := now();
        new.update_time := now();
        new.cancelled_time := null;
    else
        new.insert_time := old.insert_time;
        new.user_id := old.user_id;
        new.update_time := now();
        if new.status = 'cancelled' and old.status = 'active' then
            new.cancelled_time := now();
        elsif old.status = 'cancelled' then
            raise exception 'A cancelled booking cannot be changed';
        end if;
    end if;
    return new;
end $$;

drop trigger if exists bookings_set_times on public.bookings;
create trigger bookings_set_times
    before insert or update on public.bookings
    for each row execute function public.bookings_set_times();

-- Second line of defence (also covers concurrent inserts): reject any active stay that shares a night
-- with another active one. Hand-over days (check-out morning / check-in afternoon) are allowed.
create or replace function public.bookings_reject_overlap() returns trigger
language plpgsql as $$
begin
    if new.status <> 'active' then
        return new;
    end if;
    perform pg_advisory_xact_lock(hashtext('bookings_overlap'));
    if exists (
        select 1 from public.bookings b
        where b.status = 'active' and b.id <> new.id
          and daterange(b.start_date, case when b.end_date > b.start_date then b.end_date else b.start_date + 1 end, '[)')
           && daterange(new.start_date, case when new.end_date > new.start_date then new.end_date else new.start_date + 1 end, '[)')
    ) then
        raise exception 'Those days overlap another booking' using errcode = '23P01';
    end if;
    return new;
end $$;

drop trigger if exists bookings_reject_overlap on public.bookings;
create trigger bookings_reject_overlap
    before insert or update on public.bookings
    for each row execute function public.bookings_reject_overlap();

-- Notification outbox. Only created / cancelled / date-changed events are recorded,
-- so comment-only edits never email anyone.
create table if not exists public.booking_events (
    id uuid primary key default gen_random_uuid(),
    booking_id uuid not null references public.bookings (id),
    event_type text not null check (event_type in ('created', 'cancelled', 'dates_changed')),
    booker_name text not null,
    start_date date not null,
    end_date date not null,
    old_start_date date,
    old_end_date date,
    comment text not null default '',
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    claimed_at timestamptz,
    sent_at timestamptz,
    error text
);

create index if not exists booking_events_pending_idx
    on public.booking_events (insert_time) where sent_at is null;

create or replace function public.bookings_record_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    kind text;
begin
    if tg_op = 'INSERT' then
        kind := 'created';
    elsif old.status = 'active' and new.status = 'cancelled' then
        kind := 'cancelled';
    elsif new.status = 'active'
        and (old.start_date <> new.start_date or old.end_date <> new.end_date) then
        kind := 'dates_changed';
    else
        return new;
    end if;

    insert into public.booking_events (
        booking_id, event_type, booker_name, start_date, end_date,
        old_start_date, old_end_date, comment
    ) values (
        new.id, kind, new.booker_name, new.start_date, new.end_date,
        case when tg_op = 'UPDATE' then old.start_date end,
        case when tg_op = 'UPDATE' then old.end_date end,
        new.comment
    );
    return new;
end $$;

drop trigger if exists bookings_record_event on public.bookings;
create trigger bookings_record_event
    after insert or update on public.bookings
    for each row execute function public.bookings_record_event();

-- Row level security: every signed-in user sees all bookings; only the owner (or an admin) changes them.
-- Rows are never deleted: cancelling sets status = 'cancelled'.
-- Admins are identified by their verified sign-in email. Keep this list in sync with docs/calendar-utils.js.
create or replace function public.is_admin() returns boolean
language sql stable as $$
    select lower(coalesce(auth.jwt() ->> 'email', '')) in
        ('anna.k.mikkelsen@gmail.com', 'carlosmiquel88@gmail.com')
$$;

alter table public.bookings enable row level security;
alter table public.booking_events enable row level security;

revoke all on public.bookings from anon, authenticated;
revoke all on public.booking_events from anon, authenticated;
grant select on public.bookings to authenticated;
grant insert (booker_name, start_date, end_date, comment) on public.bookings to authenticated;
grant update (start_date, end_date, comment, status) on public.bookings to authenticated;

drop policy if exists bookings_read on public.bookings;
create policy bookings_read on public.bookings
    for select to authenticated using (true);

drop policy if exists bookings_insert_own on public.bookings;
create policy bookings_insert_own on public.bookings
    for insert to authenticated with check (user_id = auth.uid());

drop policy if exists bookings_update_own on public.bookings;
create policy bookings_update_own on public.bookings
    for update to authenticated
    using ((user_id = auth.uid() or public.is_admin()) and status = 'active')
    with check (user_id = auth.uid() or public.is_admin());
-- booking_events has no policies: only the service role (edge function) reads it.

-- =====================================================================
-- Projects: ideas, one vote per user per idea, and comment history.
-- =====================================================================

-- Shared by the tables below: every one has user_id, insert_time and update_time.
create or replace function public.set_row_times() returns trigger
language plpgsql as $$
begin
    if tg_op = 'INSERT' then
        new.insert_time := now();
        new.update_time := now();
    else
        new.insert_time := old.insert_time;
        new.user_id := old.user_id;
        new.update_time := now();
    end if;
    return new;
end $$;

create table if not exists public.ideas (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    title text not null check (length(btrim(title)) between 1 and 120),
    comments text not null default '',
    estimated_budget numeric(14, 2) check (estimated_budget is null or estimated_budget >= 0),
    estimated_start_date date,
    time_required text not null default '',
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

-- Lifecycle status; added separately so databases created earlier are upgraded too.
alter table public.ideas add column if not exists status text not null default 'Idea';
alter table public.ideas drop constraint if exists ideas_status_check;
alter table public.ideas add constraint ideas_status_check
    check (status in ('Idea', 'Planning', 'Approved', 'Implementing', 'Done'));

create table if not exists public.idea_votes (
    idea_id uuid not null references public.ideas (id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users (id),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    primary key (idea_id, user_id) -- one vote per user per idea
);

create table if not exists public.idea_comments (
    id uuid primary key default gen_random_uuid(),
    idea_id uuid not null references public.ideas (id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users (id),
    author_name text not null check (length(btrim(author_name)) > 0),
    body text not null check (length(btrim(body)) between 1 and 1000),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create index if not exists idea_comments_idea_idx on public.idea_comments (idea_id, insert_time);

drop trigger if exists ideas_set_times on public.ideas;
create trigger ideas_set_times before insert or update on public.ideas
    for each row execute function public.set_row_times();
drop trigger if exists idea_votes_set_times on public.idea_votes;
create trigger idea_votes_set_times before insert or update on public.idea_votes
    for each row execute function public.set_row_times();
drop trigger if exists idea_comments_set_times on public.idea_comments;
create trigger idea_comments_set_times before insert or update on public.idea_comments
    for each row execute function public.set_row_times();

alter table public.ideas enable row level security;
alter table public.idea_votes enable row level security;
alter table public.idea_comments enable row level security;

revoke all on public.ideas, public.idea_votes, public.idea_comments from anon, authenticated;
grant select on public.ideas, public.idea_votes, public.idea_comments to authenticated;
grant insert (author_name, title, comments, estimated_budget, estimated_start_date, time_required, status)
    on public.ideas to authenticated;
grant update (title, comments, estimated_budget, estimated_start_date, time_required, status)
    on public.ideas to authenticated;
grant delete on public.ideas to authenticated;
grant insert (idea_id) on public.idea_votes to authenticated;
grant delete on public.idea_votes to authenticated;
grant insert (idea_id, author_name, body) on public.idea_comments to authenticated;
grant delete on public.idea_comments to authenticated;

drop policy if exists ideas_read on public.ideas;
create policy ideas_read on public.ideas for select to authenticated using (true);
drop policy if exists ideas_insert_own on public.ideas;
create policy ideas_insert_own on public.ideas for insert to authenticated with check (user_id = auth.uid());
drop policy if exists ideas_update_own on public.ideas;
create policy ideas_update_own on public.ideas for update to authenticated
    using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
drop policy if exists ideas_delete_own on public.ideas;
create policy ideas_delete_own on public.ideas for delete to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists idea_votes_read on public.idea_votes;
create policy idea_votes_read on public.idea_votes for select to authenticated using (true);
drop policy if exists idea_votes_insert_own on public.idea_votes;
create policy idea_votes_insert_own on public.idea_votes for insert to authenticated with check (user_id = auth.uid());
drop policy if exists idea_votes_delete_own on public.idea_votes;
create policy idea_votes_delete_own on public.idea_votes for delete to authenticated using (user_id = auth.uid() or public.is_admin());

-- Expose only the display name for users who have voted, never their auth records.
create or replace function public.idea_voters()
returns table (idea_id uuid, user_id uuid, voter_name text)
language sql stable security definer
set search_path = ''
as $$
    select v.idea_id, v.user_id,
        coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                 nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                 nullif(split_part(u.email, '@', 1), ''), 'Unknown')
    from public.idea_votes v
    join auth.users u on u.id = v.user_id
    where auth.uid() is not null
    order by v.insert_time, v.user_id
$$;
revoke all on function public.idea_voters() from public, anon;
grant execute on function public.idea_voters() to authenticated;

drop policy if exists idea_comments_read on public.idea_comments;
create policy idea_comments_read on public.idea_comments for select to authenticated using (true);
drop policy if exists idea_comments_insert_own on public.idea_comments;
create policy idea_comments_insert_own on public.idea_comments for insert to authenticated with check (user_id = auth.uid());
-- Only admins may remove a comment.
drop policy if exists idea_comments_delete_admin on public.idea_comments;
create policy idea_comments_delete_admin on public.idea_comments for delete to authenticated using (public.is_admin());

-- Comment photos are private. Their paths are <idea id>/<comment id>/<random file name>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('idea-photos', 'idea-photos', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists idea_photos_read on storage.objects;
create policy idea_photos_read on storage.objects for select to authenticated
    using (bucket_id = 'idea-photos' and array_length(storage.foldername(name), 1) = 2 and exists (
        select 1 from public.idea_comments c
        where c.idea_id::text = (storage.foldername(name))[1]
          and c.id::text = (storage.foldername(name))[2]
    ));

drop policy if exists idea_photos_insert on storage.objects;
create policy idea_photos_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'idea-photos' and array_length(storage.foldername(name), 1) = 2 and exists (
        select 1 from public.idea_comments c
        where c.idea_id::text = (storage.foldername(name))[1]
          and c.id::text = (storage.foldername(name))[2]
          and c.user_id = auth.uid()
    ));

drop policy if exists idea_photos_delete on storage.objects;
create policy idea_photos_delete on storage.objects for delete to authenticated
    using (bucket_id = 'idea-photos' and array_length(storage.foldername(name), 1) = 2 and exists (
        select 1 from public.idea_comments c
        join public.ideas i on i.id = c.idea_id
        where c.idea_id::text = (storage.foldername(name))[1]
          and c.id::text = (storage.foldername(name))[2]
          and (c.user_id = auth.uid() or i.user_id = auth.uid() or public.is_admin())
    ));
