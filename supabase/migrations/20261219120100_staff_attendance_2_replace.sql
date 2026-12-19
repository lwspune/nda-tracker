-- Staff attendance, part 2 of 2: the EIS pull's write path (part 1:
-- 20261219114116). Separate because the Supabase connector declines function
-- bodies containing DELETE.
--
-- Atomic per employee: refresh their name/role, delete what the range held,
-- insert what EIS shows now, record the range. A day EIS no longer shows
-- therefore disappears on a re-pull. Mirrors teacher_attendance_replace.
-- p_days: [{ "date": "YYYY-MM-DD", "punches": ["HH:MM", …], "eisStatus": "P" }, …]
create or replace function public.staff_attendance_replace(
  p_branch text, p_emp_code text, p_name text, p_role text,
  p_from date, p_to date, p_days jsonb, p_pulled_by text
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
  if coalesce(btrim(p_branch), '') = '' or coalesce(btrim(p_emp_code), '') = '' then
    raise exception 'branch and employee code are required' using errcode = '22023';
  end if;
  if coalesce(btrim(p_name), '') = '' then
    raise exception 'name is required' using errcode = '22023';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' then
    raise exception 'days must be a list' using errcode = '22023';
  end if;

  insert into public.staff_members (branch, emp_code, name, role, updated_at)
  values (btrim(p_branch), btrim(p_emp_code), btrim(p_name), nullif(btrim(coalesce(p_role, '')), ''), now())
  on conflict (branch, emp_code) do update
     set name = excluded.name, role = excluded.role, updated_at = excluded.updated_at;

  delete from public.staff_attendance
   where branch = btrim(p_branch) and emp_code = btrim(p_emp_code) and date between p_from and p_to;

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
    insert into public.staff_attendance (branch, emp_code, date, punches, in_time, out_time, eis_status)
    values (btrim(p_branch), btrim(p_emp_code), v_date, v_punches, v_punches[1],
            case when cardinality(v_punches) > 1 then v_punches[cardinality(v_punches)] end,
            v_day ->> 'eisStatus');
    v_n := v_n + 1;
  end loop;

  insert into public.staff_attendance_pulls (branch, emp_code, from_date, to_date, pulled_by)
  values (btrim(p_branch), btrim(p_emp_code), p_from, p_to, p_pulled_by);
  return v_n;
end
$$;

revoke all on function public.staff_attendance_replace(text, text, text, text, date, date, jsonb, text) from public, anon, authenticated;
grant execute on function public.staff_attendance_replace(text, text, text, text, date, date, jsonb, text) to service_role;
