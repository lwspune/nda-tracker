-- Staff roles, per-person permissions and staff logins (owner, 2026-12-21).
--
-- Until now a permission was a boolean on the TEACHER RECORD in
-- faculty_state.timetableTeachers, switched in Settings → Teachers. Three
-- problems: only teachers could hold one; every grant was made person by
-- person; and the plain admin login, which can write faculty_state, could switch
-- them on — fee collection included, which is meant to be superadmin's alone.
--
-- Now:
--   * staff_roles — a named bundle of permissions (Teacher, Coordinator, …),
--     edited by superadmin as data, not code;
--   * staff_people.role_id + extra_permissions — one role per person plus any
--     extras; what a person holds is the union;
--   * staff_people.login_email — a sign-in for someone who is NOT a teacher
--     (accountant, managers). A teacher still signs in with their teacher
--     record's email (current_teacher_id, unchanged), so the two never collide;
--   * staff_has_permission(key) — the one check. is_fee_staff() and
--     save_timetable() now ask it instead of reading teacher-record flags.
--
-- Only superadmin writes roles and grants (functions below); every staff login
-- still carries app_metadata.role = 'teacher', because every gate in the app is
-- a deny-list on that value and a new role value would inherit admin rights.
--
-- The teacher-record flags are copied once (role Teacher + the switches that
-- were on as extras), so nobody gains or loses anything today. The flags stay
-- in faculty_state, unread, until a cleanup removes them.
--
-- The permission keys are pinned to src/lib/staffPermissions.js by
-- src/lib/__tests__/staffPermissions.test.js.
--
-- Behaviour check (rolls back): supabase/tests/staff_roles.sql

-- ── Roles ──────────────────────────────────────────────────────────
create table public.staff_roles (
  id          text        primary key check (id ~ '^[a-z][a-z0-9_]{1,30}$'),
  name        text        not null unique check (char_length(btrim(name)) between 1 and 40),
  permissions text[]      not null default '{}'
              check (permissions <@ array['hostel','timetable','reports','results','attendanceLogs','fees']::text[]),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

insert into public.staff_roles (id, name, permissions) values
  ('teacher',     'Teacher',     '{}'),
  ('coordinator', 'Coordinator', array['results','attendanceLogs','timetable']),
  ('warden',      'Warden',      array['hostel']),
  ('accountant',  'Accountant',  array['fees']),
  ('office',      'Office',      array['reports','attendanceLogs']);

alter table public.staff_roles enable row level security;
revoke all on public.staff_roles from anon, authenticated;
grant select on public.staff_roles to authenticated;
create policy staff_roles_read on public.staff_roles for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin');

-- ── Per person ─────────────────────────────────────────────────────
alter table public.staff_people
  add column role_id text references public.staff_roles (id),
  add column extra_permissions text[] not null default '{}'
    check (extra_permissions <@ array['hostel','timetable','reports','results','attendanceLogs','fees']::text[]),
  add column login_email text unique;

-- The login-email rules join the tree rules in the guard trigger, so they bind
-- the login endpoint (service role) too.
create or replace function public.staff_people_login_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.login_email is not null then
    new.login_email := nullif(lower(btrim(new.login_email)), '');
  end if;
  if new.login_email is not null and (tg_op = 'INSERT' or new.login_email is distinct from old.login_email) then
    if new.teacher_id is not null then
      raise exception 'a teacher signs in with the email on their teacher record' using errcode = '22023';
    end if;
    if new.login_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'that is not an email address' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.faculty_state f, jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
       where f.id = 1 and lower(btrim(coalesce(t ->> 'email', ''))) = new.login_email
    ) then
      raise exception 'that email belongs to a teacher record' using errcode = '22023';
    end if;
  end if;
  return new;
end
$$;

create trigger staff_people_login_guard
  before insert or update of login_email, teacher_id on public.staff_people
  for each row execute function public.staff_people_login_guard();

-- The copy: everyone with a teacher record is a Teacher, and keeps exactly the
-- switches that were on in that record.
update public.staff_people p
   set role_id = 'teacher',
       extra_permissions = coalesce((
         select array_agg(m.key order by m.key)
           from public.faculty_state f
           cross join lateral jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
           cross join (values ('hostelAccess','hostel'), ('timetableAccess','timetable'), ('reportsAccess','reports'),
                              ('resultsAccess','results'), ('attendanceLogsAccess','attendanceLogs'), ('feesAccess','fees')) m(field, key)
          where f.id = 1 and t ->> 'id' = p.teacher_id and (t -> m.field) = 'true'::jsonb), '{}')
 where p.teacher_id is not null;

-- ── Who is signed in, and what they hold ───────────────────────────
-- The signed-in staff member's person id, or NULL. Only a role='teacher' sign-in
-- (app_metadata) qualifies: a teacher through their teacher record, anyone else
-- through login_email. A no-role (admin) account never does, whatever its email.
create or replace function public.current_staff_person_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
    from public.staff_people p
   where ((auth.jwt() -> 'app_metadata') ->> 'role') = 'teacher'
     and (
       (p.teacher_id is not null and p.teacher_id = public.current_teacher_id())
       or (p.teacher_id is null and p.login_email = lower(btrim(coalesce(auth.jwt() ->> 'email', ''))))
     )
   limit 1
$$;

create or replace function public.staff_person_permissions(p_person uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select array_agg(distinct k order by k)
      from public.staff_people p
      left join public.staff_roles r on r.id = p.role_id
      cross join lateral unnest(coalesce(r.permissions, '{}') || p.extra_permissions) k
     where p.id = p_person and p.status = 'active'), '{}')
$$;

-- For the app: who am I and what may I open. NULL for anyone who is not a
-- staff sign-in. Someone who has left gets an empty list.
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
           'permissions', to_jsonb(public.staff_person_permissions(p.id)))
    from public.staff_people p
   where p.id = public.current_staff_person_id()
$$;

create or replace function public.staff_has_permission(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_key = any (public.staff_person_permissions(public.current_staff_person_id())), false)
$$;

-- ── Writes (superadmin only) ───────────────────────────────────────
create or replace function public.staff_role_save(p_id text, p_name text, p_permissions text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_perms text[];
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin edits roles' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^[a-z][a-z0-9_]{1,30}$' then
    raise exception 'a role id is 2 to 31 lower-case letters, digits or _' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 40 then
    raise exception 'give a role name of 1 to 40 characters' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct k order by k), '{}') into v_perms from unnest(coalesce(p_permissions, '{}')) k;
  if not (v_perms <@ array['hostel','timetable','reports','results','attendanceLogs','fees']::text[]) then
    raise exception 'unknown permission in %', v_perms using errcode = '22023';
  end if;
  insert into public.staff_roles (id, name, permissions) values (p_id, btrim(p_name), v_perms)
  on conflict (id) do update set name = excluded.name, permissions = excluded.permissions, updated_at = now();
exception when unique_violation then
  raise exception 'another role is already called %', btrim(p_name) using errcode = '22023';
end
$$;

create or replace function public.staff_role_delete(p_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin edits roles' using errcode = '42501';
  end if;
  select count(*) into v_n from public.staff_people where role_id = p_id;
  if v_n > 0 then
    raise exception '% person(s) have this role: give them another first', v_n using errcode = '22023';
  end if;
  delete from public.staff_roles where id = p_id;
end
$$;

create or replace function public.staff_person_set_access(p_id uuid, p_role_id text, p_extras text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_extras text[];
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin grants permissions' using errcode = '42501';
  end if;
  if p_role_id is not null and not exists (select 1 from public.staff_roles where id = p_role_id) then
    raise exception 'there is no role %', p_role_id using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct k order by k), '{}') into v_extras from unnest(coalesce(p_extras, '{}')) k;
  if not (v_extras <@ array['hostel','timetable','reports','results','attendanceLogs','fees']::text[]) then
    raise exception 'unknown permission in %', v_extras using errcode = '22023';
  end if;
  update public.staff_people set role_id = p_role_id, extra_permissions = v_extras where id = p_id;
  if not found then
    raise exception 'that person is not in the register' using errcode = '22023';
  end if;
end
$$;

-- ── Grants ─────────────────────────────────────────────────────────
revoke all on function public.staff_people_login_guard()                       from public, anon, authenticated;
revoke all on function public.current_staff_person_id()                        from public, anon;
revoke all on function public.staff_person_permissions(uuid)                   from public, anon, authenticated;
revoke all on function public.my_staff_access()                                from public, anon;
revoke all on function public.staff_has_permission(text)                       from public, anon;
revoke all on function public.staff_role_save(text, text, text[])              from public, anon;
revoke all on function public.staff_role_delete(text)                          from public, anon;
revoke all on function public.staff_person_set_access(uuid, text, text[])      from public, anon;
grant execute on function public.current_staff_person_id()                     to authenticated;
grant execute on function public.my_staff_access()                             to authenticated;
grant execute on function public.staff_has_permission(text)                    to authenticated;
grant execute on function public.staff_role_save(text, text, text[])           to authenticated;
grant execute on function public.staff_role_delete(text)                       to authenticated;
grant execute on function public.staff_person_set_access(uuid, text, text[])   to authenticated;

-- ── The two existing checks now ask staff_has_permission ───────────
create or replace function public.is_fee_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.staff_has_permission('fees')
$$;

comment on function public.is_fee_staff() is
  'True for a staff sign-in (app_metadata.role = teacher) whose role or extras include fees. Read by the fee tables'' staff policies.';

-- save_timetable: unchanged from 20261008064944_create_save_timetable.sql except
-- the permission check, which reads staff_has_permission('timetable') instead of
-- timetableAccess on the teacher record.
create or replace function public.save_timetable(p_patch jsonb, p_known_version timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed constant text[] := array['timetables','timetableMappings','examSchedules'];
  v_claims  jsonb := auth.jwt();
  v_role    text  := (v_claims -> 'app_metadata') ->> 'role';
  v_email   text  := lower(btrim(coalesce(v_claims ->> 'email', '')));
  v_row     public.faculty_state%rowtype;
  v_old_tt  jsonb;
  v_new_tt  jsonb;
  v_new     jsonb;
  v_key     text;
  v_version timestamptz;
begin
  if v_role is distinct from 'teacher' or v_email = '' then
    raise exception 'save_timetable is only for teacher accounts with timetable access'
      using errcode = '42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be a JSON object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then
      raise exception '"%" cannot be changed from a teacher account', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(p_patch -> v_key) <> 'array' then
      raise exception '"%" must be a list', v_key using errcode = '22023';
    end if;
  end loop;

  select * into v_row from public.faculty_state where id = 1 for update;
  if not found then
    raise exception 'faculty_state row is missing' using errcode = '22023';
  end if;

  -- The timetable permission, from the caller's role or extras (staff_roles).
  if not public.staff_has_permission('timetable') then
    raise exception 'this account does not have timetable access' using errcode = '42501';
  end if;

  -- Lost race (or never loaded): the caller's copy is stale. Checked before the
  -- structural rules so a stale tab is told to reload, not that its edit is invalid.
  if p_known_version is null or v_row.updated_at is distinct from p_known_version then
    return null;
  end if;

  if p_patch ? 'timetables' then
    v_old_tt := coalesce(v_row.data -> 'timetables', '[]'::jsonb);
    v_new_tt := p_patch -> 'timetables';

    -- Same timetables, in any order (reordering batch tabs is allowed).
    if (select coalesce(array_agg(t ->> 'id' order by t ->> 'id'), '{}') from jsonb_array_elements(v_old_tt) t)
       is distinct from
       (select coalesce(array_agg(t ->> 'id' order by t ->> 'id'), '{}') from jsonb_array_elements(v_new_tt) t)
    then
      raise exception 'timetables can only be created or deleted by an admin' using errcode = '22023';
    end if;

    -- batchName is the join key for exam schedules, student batches and exams;
    -- a rename must cascade, which only the admin path does.
    if exists (
      select 1
      from jsonb_array_elements(v_old_tt) o
      join jsonb_array_elements(v_new_tt) n on n ->> 'id' = o ->> 'id'
      where (n -> 'branch') is distinct from (o -> 'branch')
         or (n -> 'batchName') is distinct from (o -> 'batchName')
    ) then
      raise exception 'a timetable''s branch or batch can only be changed by an admin' using errcode = '22023';
    end if;

    -- Every existing slot must survive with its times unchanged. New slots are fine.
    if exists (
      select 1
      from jsonb_array_elements(v_old_tt) o,
           jsonb_array_elements(coalesce(o -> 'timeSlots', '[]'::jsonb)) os
      where not exists (
        select 1
        from jsonb_array_elements(v_new_tt) n,
             jsonb_array_elements(coalesce(n -> 'timeSlots', '[]'::jsonb)) ns
        where n ->> 'id' = o ->> 'id'
          and ns ->> 'id' = os ->> 'id'
          and (ns -> 'startTime') is not distinct from (os -> 'startTime')
          and (ns -> 'endTime')   is not distinct from (os -> 'endTime')
      )
    ) then
      raise exception 'existing time slots can only be retimed or deleted by an admin' using errcode = '22023';
    end if;
  end if;

  v_new := v_row.data || p_patch;
  if v_new = v_row.data then
    return v_row.updated_at;
  end if;

  -- clock_timestamp, not now(): now() is fixed for the whole transaction, so two
  -- writes inside one would share a version and the second could not be told apart.
  update public.faculty_state
     set data = v_new, updated_at = clock_timestamp()
   where id = 1
  returning updated_at into v_version;
  return v_version;
end;
$$;

revoke all on function public.save_timetable(jsonb, timestamptz) from public, anon;
grant execute on function public.save_timetable(jsonb, timestamptz) to authenticated;
