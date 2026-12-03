-- Run after schema.sql.
create table if not exists public.doodles (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    title text not null check (length(btrim(title)) between 1 and 120),
    description text not null default '' check (length(description) <= 2000),
    deadline timestamptz not null,
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

create table if not exists public.doodle_dates (
    doodle_id uuid not null references public.doodles (id) on delete cascade,
    date date not null,
    user_id uuid not null default auth.uid() references auth.users (id),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    primary key (doodle_id, date)
);

create table if not exists public.doodle_votes (
    doodle_id uuid not null,
    date date not null,
    user_id uuid not null default auth.uid() references auth.users (id),
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now(),
    primary key (doodle_id, date, user_id),
    foreign key (doodle_id, date) references public.doodle_dates (doodle_id, date) on delete cascade
);

-- Existing selections represented availability, so keep them as "can attend".
alter table public.doodle_votes
    add column if not exists choice smallint not null default 1;
alter table public.doodle_votes drop constraint if exists doodle_votes_choice_check;
alter table public.doodle_votes add constraint doodle_votes_choice_check check (choice in (-1, 0, 1));

create table if not exists public.special_events (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id),
    title text not null check (length(btrim(title)) between 1 and 120),
    description text not null default '' check (length(description) <= 2000),
    start_date date not null,
    end_date date not null check (end_date >= start_date),
    allow_booking_overlap boolean not null default true,
    insert_time timestamptz not null default now(),
    update_time timestamptz not null default now()
);

alter table public.special_events add column if not exists allow_booking_overlap boolean not null default true;

-- Serialize both sides of the check with the existing booking overlap trigger.
create or replace function public.reject_event_booking_overlap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtext('bookings_overlap'));
    if tg_table_name = 'special_events' then
        if not new.allow_booking_overlap and exists (
            select 1 from public.bookings b where b.status = 'active'
                and b.start_date <= new.end_date and b.end_date >= new.start_date
        ) then
            raise exception 'Begivenheden overlapper en eksisterende booking' using errcode = '23P01';
        end if;
    elsif new.status = 'active' and exists (
        select 1 from public.special_events e where not e.allow_booking_overlap
            and e.start_date <= new.end_date and e.end_date >= new.start_date
    ) then
        raise exception 'Datoerne overlapper en begivenhed, der ikke tillader booking' using errcode = '23P01';
    end if;
    return new;
end $$;
drop trigger if exists special_events_booking_overlap on public.special_events;
create trigger special_events_booking_overlap before insert or update on public.special_events
    for each row execute function public.reject_event_booking_overlap();
drop trigger if exists bookings_event_overlap on public.bookings;
create trigger bookings_event_overlap before insert or update on public.bookings
    for each row execute function public.reject_event_booking_overlap();

drop trigger if exists doodles_times on public.doodles;
create trigger doodles_times before insert or update on public.doodles
    for each row execute function public.set_row_times();
drop trigger if exists doodle_dates_times on public.doodle_dates;
create trigger doodle_dates_times before insert or update on public.doodle_dates
    for each row execute function public.set_row_times();
drop trigger if exists doodle_votes_times on public.doodle_votes;
create trigger doodle_votes_times before insert or update on public.doodle_votes
    for each row execute function public.set_row_times();
drop trigger if exists special_events_times on public.special_events;
create trigger special_events_times before insert or update on public.special_events
    for each row execute function public.set_row_times();

alter table public.doodles enable row level security;
alter table public.doodle_dates enable row level security;
alter table public.doodle_votes enable row level security;
alter table public.special_events enable row level security;
revoke all on public.doodles, public.doodle_dates, public.doodle_votes, public.special_events from anon, authenticated;
grant select on public.doodles, public.doodle_dates, public.doodle_votes, public.special_events to authenticated;
grant delete on public.doodles to authenticated;
grant insert (title, description, start_date, end_date, allow_booking_overlap),
    update (title, description, start_date, end_date, allow_booking_overlap),
    delete on public.special_events to authenticated;

drop policy if exists doodles_read on public.doodles;
create policy doodles_read on public.doodles for select to authenticated using (true);
drop policy if exists doodles_delete on public.doodles;
create policy doodles_delete on public.doodles for delete to authenticated using (public.is_admin());
drop policy if exists doodle_dates_read on public.doodle_dates;
create policy doodle_dates_read on public.doodle_dates for select to authenticated using (true);
drop policy if exists doodle_votes_read on public.doodle_votes;
create policy doodle_votes_read on public.doodle_votes for select to authenticated using (true);
drop policy if exists special_events_read on public.special_events;
create policy special_events_read on public.special_events for select to authenticated using (true);
drop policy if exists special_events_insert on public.special_events;
create policy special_events_insert on public.special_events for insert to authenticated
    with check (public.is_admin() and user_id = auth.uid());
drop policy if exists special_events_update on public.special_events;
create policy special_events_update on public.special_events for update to authenticated
    using (public.is_admin()) with check (public.is_admin());
drop policy if exists special_events_delete on public.special_events;
create policy special_events_delete on public.special_events for delete to authenticated using (public.is_admin());

-- A single transaction creates the poll and all its dates; only admins may call it.
create or replace function public.create_doodle(p_title text, p_description text, p_deadline timestamptz, p_dates date[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
    if auth.uid() is null or not public.is_admin() then
        raise exception 'Kun administratorer kan oprette afstemninger' using errcode = '42501';
    end if;
    if p_deadline is null or p_deadline <= clock_timestamp() then
        raise exception 'Fristen skal ligge i fremtiden' using errcode = '22023';
    end if;
    if p_dates is null or cardinality(p_dates) = 0 or array_position(p_dates, null) is not null
       or (select count(distinct d) from unnest(p_dates) as dates(d)) <> cardinality(p_dates) then
        raise exception 'Vælg mindst én dato uden gentagelser' using errcode = '22023';
    end if;
    insert into public.doodles (title, description, deadline)
        values (p_title, coalesce(p_description, ''), p_deadline) returning id into new_id;
    insert into public.doodle_dates (doodle_id, date)
        select new_id, d from unnest(p_dates) as dates(d);
    return new_id;
end $$;
revoke all on function public.create_doodle(text, text, timestamptz, date[]) from public, anon;
grant execute on function public.create_doodle(text, text, timestamptz, date[]) to authenticated;

-- Update the poll and date choices together, preserving votes on unchanged dates.
create or replace function public.update_doodle(
    p_doodle_id uuid, p_title text, p_description text, p_deadline timestamptz, p_dates date[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
    if auth.uid() is null then
        raise exception 'Login er påkrævet' using errcode = '42501';
    end if;
    select user_id into owner_id from public.doodles where id = p_doodle_id for update;
    if not found then
        raise exception 'Afstemningen findes ikke' using errcode = '22023';
    end if;
    if owner_id <> auth.uid() and not public.is_admin() then
        raise exception 'Kun opretteren eller en administrator kan redigere afstemningen' using errcode = '42501';
    end if;
    if p_deadline is null then
        raise exception 'Vælg en gyldig frist' using errcode = '22023';
    end if;
    if p_dates is null or cardinality(p_dates) = 0 or array_position(p_dates, null) is not null
       or (select count(distinct d) from unnest(p_dates) as dates(d)) <> cardinality(p_dates) then
        raise exception 'Vælg mindst én dato uden gentagelser' using errcode = '22023';
    end if;
    update public.doodles set title = p_title, description = coalesce(p_description, ''), deadline = p_deadline
        where id = p_doodle_id;
    delete from public.doodle_dates where doodle_id = p_doodle_id and not (date = any(p_dates));
    insert into public.doodle_dates (doodle_id, date)
        select p_doodle_id, d from unnest(p_dates) as dates(d)
        on conflict (doodle_id, date) do nothing;
end $$;
revoke all on function public.update_doodle(uuid, text, text, timestamptz, date[]) from public, anon;
grant execute on function public.update_doodle(uuid, text, text, timestamptz, date[]) to authenticated;

-- Lock the parent while checking its deadline so late requests cannot change a closed vote.
drop function if exists public.set_doodle_vote(uuid, date, boolean);
create or replace function public.set_doodle_vote(p_doodle_id uuid, p_date date, p_choice smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare vote_deadline timestamptz;
begin
    if auth.uid() is null then
        raise exception 'Login er påkrævet' using errcode = '42501';
    end if;
    if p_choice is not null and p_choice not in (-1, 0, 1) then
        raise exception 'Ugyldigt valg' using errcode = '22023';
    end if;
    select deadline into vote_deadline from public.doodles where id = p_doodle_id for share;
    if vote_deadline is null or vote_deadline <= clock_timestamp() then
        raise exception 'Afstemningen er afsluttet' using errcode = '22023';
    end if;
    if not exists (select 1 from public.doodle_dates where doodle_id = p_doodle_id and date = p_date) then
        raise exception 'Datoen findes ikke i afstemningen' using errcode = '22023';
    end if;
    if p_choice is not null then
        insert into public.doodle_votes (doodle_id, date, user_id, choice) values (p_doodle_id, p_date, auth.uid(), p_choice)
            on conflict (doodle_id, date, user_id) do update set choice = excluded.choice;
    else
        delete from public.doodle_votes where doodle_id = p_doodle_id and date = p_date and user_id = auth.uid();
    end if;
end $$;
revoke all on function public.set_doodle_vote(uuid, date, smallint) from public, anon;
grant execute on function public.set_doodle_vote(uuid, date, smallint) to authenticated;

-- Return display names, not authentication records or email addresses.
create or replace function public.doodle_voters()
returns table (doodle_id uuid, date date, user_id uuid, choice smallint, voter_name text)
language sql stable security definer set search_path = '' as $$
    select v.doodle_id, v.date, v.user_id, v.choice,
        coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                 nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                 nullif(split_part(u.email, '@', 1), ''), 'Ukendt')
    from public.doodle_votes v
    join auth.users u on u.id = v.user_id
    where auth.uid() is not null
    order by v.insert_time, v.user_id
$$;
revoke all on function public.doodle_voters() from public, anon;
grant execute on function public.doodle_voters() to authenticated;

create or replace view public.doodle_results with (security_invoker = true) as
select d.*, statement_timestamp() as server_time,
    case when d.deadline > statement_timestamp() then 'voting' else 'completed' end as result
from public.doodles d;
revoke all on public.doodle_results from public, anon;
grant select on public.doodle_results to authenticated;
