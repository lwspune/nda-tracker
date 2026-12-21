-- Staff register: one row per person who works here, and who each one reports
-- to (owner, 2026-12-21). Reporting lines are assigned by hand in
-- Settings → Staff; this migration only creates the people.
--
-- Why a table of its own: the people sit in two lists that cannot hold a
-- reporting line between them. Teachers are records in
-- faculty_state.timetableTeachers (JSONB, the timetable's join key); other
-- staff are staff_members rows keyed by EIS branch + employee code, one row per
-- branch. A person here links to at most one of those: a teacher record
-- (teacher_id), or one or more staff_members rows (staff_members.person_id, so
-- someone EIS lists at both branches is one person). A person with neither is
-- allowed (a director who is in no system).
--
-- PRIVATE BY DATABASE RULES, like the Teachers page tables: superadmin
-- (app_metadata.role, never user_metadata) reads every row, nobody else reads
-- any. Nobody writes the table directly: superadmin writes through
-- staff_person_add / staff_person_update. A trigger holds the tree rules for
-- every writer, the service role included:
--   * nobody reports to themselves, and no chain of reporting lines loops;
--   * a new reporting line points at a person who exists and has not left;
--   * nobody is marked left while an active person still reports to them.
--
-- Behaviour check (rolls back, changes nothing): supabase/tests/staff_register.sql

create table public.staff_people (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null check (char_length(btrim(name)) between 1 and 120),
  designation text        check (designation is null or char_length(btrim(designation)) between 1 and 80),
  teacher_id  text        unique check (teacher_id is null or btrim(teacher_id) <> ''),
  reports_to  uuid        references public.staff_people (id),
  status      text        not null default 'active' check (status in ('active', 'left')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (reports_to is null or reports_to <> id)
);
create index staff_people_reports_to_idx on public.staff_people (reports_to);

alter table public.staff_members add column person_id uuid references public.staff_people (id);
create index staff_members_person_idx on public.staff_members (person_id);

-- ── The tree rules ─────────────────────────────────────────────────
create or replace function public.staff_people_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_mgr  public.staff_people%rowtype;
  v_hit  boolean;
  v_n    int;
begin
  -- One tree edit at a time, so two edits cannot each pass the loop check and
  -- together make a loop.
  perform pg_advisory_xact_lock(hashtext('staff_people_tree'));

  if new.reports_to is not null then
    if new.reports_to = new.id then
      raise exception 'a person cannot report to themselves' using errcode = '22023';
    end if;
    if tg_op = 'INSERT' or new.reports_to is distinct from old.reports_to
       or (new.status = 'active' and old.status <> 'active') then
      select * into v_mgr from public.staff_people where id = new.reports_to;
      if not found then
        raise exception 'the person they report to is not in the register' using errcode = '22023';
      end if;
      if new.status = 'active' and v_mgr.status <> 'active' then
        raise exception '% has left, so nobody new can report to them', v_mgr.name using errcode = '22023';
      end if;
      -- Walk up from the new manager; reaching this person would close a loop.
      with recursive up(id, depth) as (
        select new.reports_to, 1
        union all
        select p.reports_to, up.depth + 1
          from public.staff_people p join up on p.id = up.id
         where p.reports_to is not null and up.depth < 100
      )
      select exists (select 1 from up where id = new.id) into v_hit;
      if v_hit then
        raise exception 'that would make a loop: % is already above % in the chain', new.name, v_mgr.name
          using errcode = '22023';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status = 'left' and old.status <> 'left' then
    select count(*) into v_n from public.staff_people where reports_to = new.id and status = 'active';
    if v_n > 0 then
      raise exception '% still has % person(s) reporting to them: give them a new manager first', new.name, v_n
        using errcode = '22023';
    end if;
  end if;

  new.updated_at := now();
  return new;
end
$$;

create trigger staff_people_guard
  before insert or update on public.staff_people
  for each row execute function public.staff_people_guard();

-- ── Writes (superadmin only) ───────────────────────────────────────
-- Adds a person, linked to a teacher record OR to EIS staff rows (never both),
-- or to neither. Errors: 42501 not superadmin, 22023 a rule, 23505 the teacher
-- record is already in the register.
create or replace function public.staff_person_add(p_name text, p_teacher_id text default null, p_eis jsonb default '[]'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid;
  v_eis  jsonb := coalesce(p_eis, '[]'::jsonb);
  v_tid  text  := nullif(btrim(coalesce(p_teacher_id, '')), '');
  v_row  jsonb;
  v_n    int;
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin edits the staff register' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'give a name of 1 to 120 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(v_eis) <> 'array' then
    raise exception 'EIS rows must be a list' using errcode = '22023';
  end if;
  if v_tid is not null and jsonb_array_length(v_eis) > 0 then
    raise exception 'link a teacher record or EIS staff rows, not both' using errcode = '22023';
  end if;
  if v_tid is not null and not exists (
    select 1 from public.faculty_state f, jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
     where f.id = 1 and t ->> 'id' = v_tid
  ) then
    raise exception 'there is no teacher record %', v_tid using errcode = '22023';
  end if;

  insert into public.staff_people (name, teacher_id) values (btrim(p_name), v_tid) returning id into v_id;

  for v_row in select * from jsonb_array_elements(v_eis) loop
    update public.staff_members
       set person_id = v_id
     where branch = btrim(coalesce(v_row ->> 'branch', '')) and emp_code = btrim(coalesce(v_row ->> 'emp_code', ''))
       and person_id is null;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'EIS % % is not an unlinked staff row', v_row ->> 'branch', v_row ->> 'emp_code' using errcode = '22023';
    end if;
  end loop;
  return v_id;
end
$$;

-- Replaces a person's editable fields: name, designation, who they report to,
-- active or left. The tree rules are the trigger's.
create or replace function public.staff_person_update(p_id uuid, p_name text, p_designation text, p_reports_to uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin edits the staff register' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'give a name of 1 to 120 characters' using errcode = '22023';
  end if;
  if v_desig is not null and char_length(v_desig) > 80 then
    raise exception 'a designation can be at most 80 characters' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('active', 'left') then
    raise exception 'status is active or left' using errcode = '22023';
  end if;
  update public.staff_people
     set name = btrim(p_name), designation = v_desig, reports_to = p_reports_to, status = p_status
   where id = p_id;
  if not found then
    raise exception 'that person is not in the register' using errcode = '22023';
  end if;
end
$$;

-- ── Access ─────────────────────────────────────────────────────────
alter table public.staff_people enable row level security;
revoke all on public.staff_people from anon, authenticated;
grant select on public.staff_people to authenticated;
create policy staff_people_read on public.staff_people for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin');

revoke all on function public.staff_people_guard()                                   from public, anon, authenticated;
revoke all on function public.staff_person_add(text, text, jsonb)                    from public, anon;
revoke all on function public.staff_person_update(uuid, text, text, uuid, text)      from public, anon;
grant execute on function public.staff_person_add(text, text, jsonb)                 to authenticated;
grant execute on function public.staff_person_update(uuid, text, text, uuid, text)   to authenticated;

-- ── Seed: everyone already known ───────────────────────────────────
-- One person per teacher record, and one per EIS staff member, where the same
-- name (titles and dots dropped) at different branches is one person and two
-- rows of one branch are two people — the rule groupStaff()
-- (src/lib/teachers/staffGroups.js) uses on the Teachers page. The display name
-- is the group's longest. Reporting lines start empty.
insert into public.staff_people (name, teacher_id)
select coalesce(nullif(btrim(t ->> 'name'), ''), t ->> 'id'), t ->> 'id'
  from public.faculty_state f, jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
 where f.id = 1 and coalesce(btrim(t ->> 'id'), '') <> '';

do $$
declare
  g    record;
  v_id uuid;
begin
  for g in
    with s as (
      select branch, emp_code, name,
             -- normalizePersonName: lower case, dots to spaces, leading titles dropped
             regexp_replace(btrim(regexp_replace(lower(replace(name, '.', ' ')), '\s+', ' ', 'g')),
                            '^((mr|mrs|ms|miss|dr|prof|sir) )+(?=\S)', '') as k
        from public.staff_members
    ), grp as (
      select k, count(*) as n, count(distinct branch) as nb from s group by k
    ), keyed as (
      select s.*, case when grp.n = grp.nb then s.k else s.k || '|' || s.branch || '|' || s.emp_code end as gk
        from s join grp using (k)
    )
    select (array_agg(name order by char_length(name) desc, branch, emp_code))[1] as name,
           array_agg(branch) as branches, array_agg(emp_code) as codes
      from keyed group by gk
  loop
    insert into public.staff_people (name) values (btrim(g.name)) returning id into v_id;
    update public.staff_members m set person_id = v_id
      from unnest(g.branches, g.codes) as u(b, c)
     where m.branch = u.b and m.emp_code = u.c;
  end loop;
end
$$;
