-- Adding ONE student by hand (Students → ➕ Add Student), and an EIS number can
-- no longer belong to two students.
--
-- 1. students_eis_reg_no_unique — a PARTIAL unique index: a real EIS number is
--    unique, a blank one may repeat (walk-ins added before the office issues one).
--    The data was already clean (344 distinct of 344 non-blank, 2026-11-23); until
--    now only mergeStudents' match order kept it so. The Excel import now fails
--    loudly on a repeated EIS instead of quietly creating a second record.
--
-- 2. add_student(p_student jsonb) → the new lws_id. The import mints the next
--    LWS-number in the browser from whatever roster it loaded, and upserts — so
--    two admins adding at once could mint the same id and the second would
--    overwrite the first. This mints under a transaction-scoped advisory lock and
--    INSERTS (a clash on the primary key fails, never overwrites), and writes the
--    student and their batches in one transaction.
--
--    SECURITY INVOKER: the students / student_batches RLS (faculty_rw) still
--    applies. Teacher accounts are refused (app_metadata — never the
--    self-editable user_metadata), matching every other admin-only door; note
--    that RLS itself does not yet stop a teacher writing these tables directly
--    (SUGGESTIONS.md, 2026-11-23).
--
--    It re-checks what the form checks (src/lib/students/newStudent.js), because
--    the database is the boundary: name, a 10-digit mobile, parent mobiles, a
--    branch and batches that exist in Settings (faculty_state), the batches'
--    branch, and real dates. Refusals raise: 42501 = not permitted, 22023 = bad
--    input, 23505 = EIS already on record. Messages are written to be shown to
--    the admin as-is.

create unique index if not exists students_eis_reg_no_unique
  on public.students (eis_reg_no)
  where eis_reg_no <> '';

create or replace function public.add_student(p_student jsonb)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_role     text := (auth.jwt() -> 'app_metadata') ->> 'role';
  v_name     text := regexp_replace(btrim(coalesce(p_student ->> 'canonical_name', '')), '\s+', ' ', 'g');
  v_mobile   text := btrim(coalesce(p_student ->> 'mobile', ''));
  v_branch   text := btrim(coalesce(p_student ->> 'branch', ''));
  v_reg      text := btrim(coalesce(p_student ->> 'registration_date', ''));
  v_dob      text := btrim(coalesce(p_student ->> 'dob', ''));
  v_eis      text := btrim(coalesce(p_student ->> 'eis_reg_no', ''));
  v_parents  text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p_student -> 'parent_mobiles', '[]'::jsonb))), '{}');
  v_batches  text[] := coalesce(array(
                         select distinct btrim(b)
                         from jsonb_array_elements_text(coalesce(p_student -> 'batches', '[]'::jsonb)) b
                         where btrim(b) <> ''), '{}');
  v_settings jsonb;
  v_holder   record;
  v_bad      text;
  v_id       text;
begin
  if v_role = 'teacher' then
    raise exception 'Only an admin can add students.' using errcode = '42501';
  end if;

  if v_name = '' then
    raise exception 'Enter the student''s name.' using errcode = '22023';
  end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Mobile must be a 10-digit number.' using errcode = '22023';
  end if;
  select p into v_bad from unnest(v_parents) p where p !~ '^[6-9][0-9]{9}$' limit 1;
  if v_bad is not null then
    raise exception 'Parent mobile % is not a 10-digit number.', v_bad using errcode = '22023';
  end if;
  -- A cast, not to_date: 2026-02-30 must be refused, and the cast raises on it
  -- (22008) where it would otherwise be a different error code from ours.
  begin
    if v_reg !~ '^\d{4}-\d{2}-\d{2}$' or v_reg::date::text <> v_reg then
      raise exception using errcode = '22008';
    end if;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'Registration date must be a real date (YYYY-MM-DD).' using errcode = '22023';
  end;
  if v_dob <> '' then
    begin
      if v_dob !~ '^\d{4}-\d{2}-\d{2}$' or v_dob::date::text <> v_dob then
        raise exception using errcode = '22008';
      end if;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception 'Date of birth must be a real date (YYYY-MM-DD).' using errcode = '22023';
    end;
  end if;

  select data into v_settings from public.faculty_state where id = 1;
  if v_branch = '' or not coalesce(v_settings -> 'branches', '[]'::jsonb) ? v_branch then
    raise exception 'Branch "%" is not in Settings.', v_branch using errcode = '22023';
  end if;
  select b into v_bad from unnest(v_batches) b
   where not coalesce(v_settings -> 'syllabusBatches', '[]'::jsonb) ? b limit 1;
  if v_bad is not null then
    raise exception 'Batch "%" is not in Settings.', v_bad using errcode = '22023';
  end if;
  select b into v_bad from unnest(v_batches) b
   where (v_settings -> 'syllabusBatchBranches' ->> b) is not null
     and (v_settings -> 'syllabusBatchBranches' ->> b) <> v_branch
   limit 1;
  if v_bad is not null then
    raise exception 'Batch "%" belongs to another branch.', v_bad using errcode = '22023';
  end if;

  -- One minting at a time. Transaction-scoped, so it is released on commit or error.
  perform pg_advisory_xact_lock(hashtext('public.add_student'));

  if v_eis <> '' then
    select lws_id, canonical_name into v_holder from public.students where eis_reg_no = v_eis;
    if found then
      raise exception 'EIS % already belongs to % (%).', v_eis, v_holder.canonical_name, v_holder.lws_id
        using errcode = '23505';
    end if;
  end if;

  select 'LWS-' || lpad((coalesce(max((regexp_match(lws_id, '^LWS-(\d+)$'))[1]::int), 0) + 1)::text, 3, '0')
    into v_id
    from public.students;

  insert into public.students (
    lws_id, canonical_name, mobile, dob, gender, email, eis_reg_no, registration_date,
    branch, account_status, coming_status, quit_date, name_variants, evalbee_roll_nos,
    match_signatures, parent_mobiles, residential, updated_at
  ) values (
    v_id, v_name, v_mobile, v_dob,
    btrim(coalesce(p_student ->> 'gender', '')),
    btrim(coalesce(p_student ->> 'email', '')),
    v_eis, v_reg, v_branch,
    coalesce(nullif(btrim(p_student ->> 'account_status'), ''), 'Active'),
    coalesce(nullif(btrim(p_student ->> 'coming_status'), ''), 'Coming'),
    '',
    -- Derived here, not taken from the caller: the same shape mergeStudents gives
    -- an imported row, so the Excel import finds this student later.
    array[v_name],
    '{}',
    array_remove(array[lower(v_name), v_mobile, nullif(v_eis, '')], null),
    array(select distinct p from unnest(v_parents) p),
    coalesce((p_student ->> 'residential')::boolean, true),
    now()
  );

  insert into public.student_batches (lws_id, batch_name)
  select v_id, b from unnest(v_batches) b;

  return v_id;
end;
$$;

revoke all on function public.add_student(jsonb) from public, anon;
grant execute on function public.add_student(jsonb) to authenticated;
