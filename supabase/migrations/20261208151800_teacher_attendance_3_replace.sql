-- Teachers page, part 3 of 3: the EIS pull's write path. Separate because the
-- Supabase connector declines function bodies containing DELETE; applied in the
-- SQL editor. Parts 1-2: 20261208151717, 20261208151729.

-- ── The pull: replace one teacher's days for one branch and range ──
-- Atomic: delete what the range held, insert what EIS shows now, record the
-- range. A day EIS no longer shows therefore disappears on a re-pull.
-- p_days: [{ "date": "YYYY-MM-DD", "punches": ["HH:MM", …] }, …]
create or replace function public.teacher_attendance_replace(
  p_teacher_id text, p_branch text, p_from date, p_to date,
  p_days jsonb, p_emp_code text, p_pulled_by text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day     jsonb;
  v_date    date;
  v_punches time[];
  v_n       integer := 0;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'the range must run forwards' using errcode = '22023';
  end if;
  if coalesce(btrim(p_branch), '') = '' then
    raise exception 'branch is required' using errcode = '22023';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' then
    raise exception 'days must be a list' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.faculty_state f,
           jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
     where f.id = 1 and t ->> 'id' = p_teacher_id
  ) then
    raise exception 'no teacher record has id "%"', p_teacher_id using errcode = '22023';
  end if;

  delete from public.teacher_attendance
   where teacher_id = p_teacher_id and branch = p_branch and date between p_from and p_to;

  for v_day in select * from jsonb_array_elements(p_days) loop
    begin
      v_date := (v_day ->> 'date')::date;
      select array_agg(distinct p::time order by p::time) into v_punches
        from jsonb_array_elements_text(coalesce(v_day -> 'punches', '[]'::jsonb)) p;
    exception when others then
      raise exception 'unreadable day %', v_day using errcode = '22023';
    end;
    if v_date is null or v_date < p_from or v_date > p_to then
      raise exception 'day % is outside % – %', v_date, p_from, p_to using errcode = '22023';
    end if;
    if v_punches is null or cardinality(v_punches) = 0 then
      raise exception 'day % has no swipes', v_date using errcode = '22023';
    end if;

    insert into public.teacher_attendance
      (teacher_id, date, branch, punches, in_time, out_time, eis_status, emp_code)
    values
      (p_teacher_id, v_date, p_branch, v_punches, v_punches[1],
       case when cardinality(v_punches) > 1 then v_punches[cardinality(v_punches)] end,
       v_day ->> 'eisStatus', p_emp_code);
    v_n := v_n + 1;
  end loop;

  insert into public.teacher_attendance_pulls (teacher_id, branch, from_date, to_date, pulled_by)
  values (p_teacher_id, p_branch, p_from, p_to, p_pulled_by);

  return v_n;
end
$$;

revoke all on function public.teacher_attendance_replace(text, text, date, date, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.teacher_attendance_replace(text, text, date, date, jsonb, text, text) to service_role;
