-- Teams: leave for every staff member, and managers who approve their direct
-- reports' leave and see their whole team (owner, 2026-12-21).
--
-- Until now only a teacher could apply for leave (teacher_leaves keyed on the
-- teacher record) and only superadmin could decide it. Managers saw nothing
-- about their people.
--
-- Now:
--   * teacher_leaves.person_id — every request belongs to a person in the staff
--     register, teacher or not. teacher_id is still filled for a teacher, so the
--     teacher screens keep reading it; for anyone else it is NULL. The table
--     keeps its name (renaming it would break every reader for no gain).
--   * teacher_leave_decide — superadmin (the owner's override) OR the person's
--     DIRECT manager. Nobody decides their own leave.
--   * A manager reads leave and in/out times for everyone below them in the
--     chain, through definer functions: the register table itself stays
--     superadmin-only.
--   * my_team() — the people below the caller, for the My Team page.
--   * my_staff_access() — also the caller's direct reports, team size, and own
--     EIS codes (a non-teacher's own in/out times on My Page).
--
-- Behaviour check (rolls back): supabase/tests/staff_teams.sql

-- ── Leave belongs to a person ──────────────────────────────────────
alter table public.teacher_leaves add column person_id uuid references public.staff_people (id);
update public.teacher_leaves l set person_id = p.id from public.staff_people p where p.teacher_id = l.teacher_id;
-- Fails loudly if any request has no person (none did on 2026-12-21: the table was empty).
alter table public.teacher_leaves alter column person_id set not null;
-- Only teacher_leave_apply writes rows, and it copies teacher_id from the person.
alter table public.teacher_leaves alter column teacher_id drop not null;
create index teacher_leaves_person_idx on public.teacher_leaves (person_id);

-- ── Who is below whom ──────────────────────────────────────────────
-- Everyone below a person, at any depth, the person excluded. UNION (not UNION
-- ALL) ends the walk even if a loop ever got past staff_people_guard.
create or replace function public.staff_team_below(p_person uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with recursive below(id) as (
    select id from public.staff_people where reports_to = p_person
    union
    select p.id from public.staff_people p join below b on p.reports_to = b.id
  )
  select id from below where id <> p_person
$$;

-- The signed-in staff member's team: ids, teacher ids, and EIS codes (their own
-- included, so a non-teacher reads their own swipes). Used by the row policies.
create or replace function public.my_team_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select public.staff_team_below(public.current_staff_person_id())
$$;

create or replace function public.my_team_teacher_ids()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select p.teacher_id from public.staff_people p
   where p.teacher_id is not null and p.id in (select public.my_team_ids())
$$;

create or replace function public.my_staff_codes()
returns table (branch text, emp_code text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.branch, m.emp_code from public.staff_members m
   where m.person_id is not null
     and (m.person_id = public.current_staff_person_id() or m.person_id in (select public.my_team_ids()))
$$;

-- For the My Team page: the active people below the caller, each with whether
-- they report to the caller directly, and their EIS codes. [] when none.
create or replace function public.my_team()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'name', p.name,
           'designation', p.designation,
           'teacherId', p.teacher_id,
           'reportsTo', p.reports_to,
           'direct', p.reports_to = public.current_staff_person_id(),
           'members', coalesce((select jsonb_agg(jsonb_build_object('branch', m.branch, 'empCode', m.emp_code)
                                                 order by m.branch, m.emp_code)
                                  from public.staff_members m where m.person_id = p.id), '[]'::jsonb))
           order by p.name), '[]'::jsonb)
    from public.staff_people p
   where p.status = 'active' and p.id in (select public.my_team_ids())
$$;

-- Same as 20261221120000_staff_roles.sql, plus directReports, teamSize, members.
create or replace function public.my_staff_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'personId', p.id,
           'teacherId', p.teacher_id,
           'name', p.name,
           'status', p.status,
           'permissions', to_jsonb(public.staff_person_permissions(p.id)),
           'directReports', (select count(*) from public.staff_people d where d.reports_to = p.id and d.status = 'active'),
           'teamSize', (select count(*) from public.staff_people d
                         where d.status = 'active' and d.id in (select public.staff_team_below(p.id))),
           'members', coalesce((select jsonb_agg(jsonb_build_object('branch', m.branch, 'empCode', m.emp_code)
                                                 order by m.branch, m.emp_code)
                                  from public.staff_members m where m.person_id = p.id), '[]'::jsonb))
    from public.staff_people p
   where p.id = public.current_staff_person_id()
$$;

-- ── Leave: apply, withdraw, decide ─────────────────────────────────
create or replace function public.teacher_leave_apply(p_from date, p_to date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid   uuid := public.current_staff_person_id();
  v_me    public.staff_people%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id    uuid;
begin
  select * into v_me from public.staff_people where id = v_pid;
  if v_pid is null then
    raise exception 'only staff can apply for their own leave (is your sign-in on the Staff page?)' using errcode = '42501';
  end if;
  if v_me.status <> 'active' then
    raise exception 'someone who has left cannot apply for leave' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'the first day must be on or before the last day' using errcode = '22023';
  end if;
  if p_from < v_today - 7 then
    raise exception 'leave can start at most 7 days ago' using errcode = '22023';
  end if;
  if p_to - p_from >= 31 then
    raise exception 'one request can cover at most 31 days' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then
    raise exception 'give a reason of 3 to 300 characters' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('staff_leave:' || v_pid::text));
  if exists (
    select 1 from public.teacher_leaves
     where person_id = v_pid and status in ('pending', 'approved')
       and from_date <= p_to and to_date >= p_from
  ) then
    raise exception 'this overlaps leave you have already applied for' using errcode = '23P01';
  end if;

  insert into public.teacher_leaves (person_id, teacher_id, from_date, to_date, reason, applied_by)
  values (v_pid, v_me.teacher_id, p_from, p_to, btrim(p_reason), lower(btrim(auth.jwt() ->> 'email')))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.teacher_leave_cancel(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.current_staff_person_id();
  v_row public.teacher_leaves%rowtype;
begin
  select * into v_row from public.teacher_leaves where id = p_id for update;
  if not found or v_pid is null or v_row.person_id <> v_pid then
    raise exception 'not your leave' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'only a pending request can be withdrawn (this one is %)', v_row.status using errcode = '22023';
  end if;
  update public.teacher_leaves set status = 'cancelled' where id = p_id;
end
$$;

create or replace function public.teacher_leave_decide(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.teacher_leaves%rowtype;
  v_me  uuid := public.current_staff_person_id();
  v_superadmin boolean := ((auth.jwt() -> 'app_metadata') ->> 'role') is not distinct from 'superadmin';
begin
  if p_approve is null then
    raise exception 'approve or reject' using errcode = '22023';
  end if;
  select * into v_row from public.teacher_leaves where id = p_id for update;
  if not found then
    raise exception 'no such leave' using errcode = '22023';
  end if;
  -- Superadmin decides anyone's (the override). Otherwise only the person's
  -- direct manager, who is an active staff sign-in and not the person.
  if not v_superadmin and not (
    v_me is not null and v_me <> v_row.person_id
    and exists (select 1 from public.staff_people me where me.id = v_me and me.status = 'active')
    and exists (select 1 from public.staff_people p where p.id = v_row.person_id and p.reports_to = v_me)
  ) then
    raise exception 'only their manager or the superadmin decides this leave' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'this request is already %', v_row.status using errcode = '22023';
  end if;
  update public.teacher_leaves
     set status        = case when p_approve then 'approved' else 'rejected' end,
         decided_by    = lower(btrim(coalesce(auth.jwt() ->> 'email', ''))),
         decided_at    = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_id;
end
$$;

-- ── Who reads what ─────────────────────────────────────────────────
drop policy teacher_leaves_read on public.teacher_leaves;
create policy teacher_leaves_read on public.teacher_leaves for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or person_id = public.current_staff_person_id()
         or person_id in (select public.my_team_ids()));

drop policy teacher_attendance_read on public.teacher_attendance;
create policy teacher_attendance_read on public.teacher_attendance for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or teacher_id = public.current_teacher_id()
         or teacher_id in (select public.my_team_teacher_ids()));

drop policy teacher_attendance_pulls_read on public.teacher_attendance_pulls;
create policy teacher_attendance_pulls_read on public.teacher_attendance_pulls for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or teacher_id = public.current_teacher_id()
         or teacher_id in (select public.my_team_teacher_ids()));

drop policy staff_attendance_read on public.staff_attendance;
create policy staff_attendance_read on public.staff_attendance for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or (branch, emp_code) in (select c.branch, c.emp_code from public.my_staff_codes() c));

drop policy staff_attendance_pulls_read on public.staff_attendance_pulls;
create policy staff_attendance_pulls_read on public.staff_attendance_pulls for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or (branch, emp_code) in (select c.branch, c.emp_code from public.my_staff_codes() c));

-- ── Grants ─────────────────────────────────────────────────────────
revoke all on function public.staff_team_below(uuid)    from public, anon, authenticated;
revoke all on function public.my_team_ids()             from public, anon;
revoke all on function public.my_team_teacher_ids()     from public, anon;
revoke all on function public.my_staff_codes()          from public, anon;
revoke all on function public.my_team()                 from public, anon;
grant execute on function public.my_team_ids()          to authenticated;
grant execute on function public.my_team_teacher_ids()  to authenticated;
grant execute on function public.my_staff_codes()       to authenticated;
grant execute on function public.my_team()              to authenticated;
