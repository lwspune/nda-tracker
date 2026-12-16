-- Teachers page, part 2 of 3: leave applications. See part 1
-- (20261208151717) for the tables and the access model.

-- ── Leave ──────────────────────────────────────────────────────────
-- A teacher applies for themselves only. Full days; at most 7 days back (IST);
-- at most 31 days; a reason of 3–300 characters; never overlapping their own
-- pending or approved leave. Always starts pending. Errors: 42501 not
-- permitted, 22023 a rule, 23P01 an overlap.
create or replace function public.teacher_leave_apply(p_from date, p_to date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid   text := public.current_teacher_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id    uuid;
begin
  if v_tid is null then
    raise exception 'only a teacher can apply for their own leave' using errcode = '42501';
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

  -- One applicant at a time per teacher, so two tabs cannot both pass the overlap check.
  perform pg_advisory_xact_lock(hashtext('teacher_leave:' || v_tid));
  if exists (
    select 1 from public.teacher_leaves
     where teacher_id = v_tid and status in ('pending', 'approved')
       and from_date <= p_to and to_date >= p_from
  ) then
    raise exception 'this overlaps leave you have already applied for' using errcode = '23P01';
  end if;

  insert into public.teacher_leaves (teacher_id, from_date, to_date, reason, applied_by)
  values (v_tid, p_from, p_to, btrim(p_reason), lower(btrim(auth.jwt() ->> 'email')))
  returning id into v_id;
  return v_id;
end
$$;

-- The applicant withdraws their own request while it is still pending.
create or replace function public.teacher_leave_cancel(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid text := public.current_teacher_id();
  v_row public.teacher_leaves%rowtype;
begin
  select * into v_row from public.teacher_leaves where id = p_id for update;
  if not found or v_tid is null or v_row.teacher_id <> v_tid then
    raise exception 'not your leave' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'only a pending request can be withdrawn (this one is %)', v_row.status using errcode = '22023';
  end if;
  update public.teacher_leaves set status = 'cancelled' where id = p_id;
end
$$;

-- Superadmin approves or rejects a pending request.
create or replace function public.teacher_leave_decide(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.teacher_leaves%rowtype;
begin
  if ((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'superadmin' then
    raise exception 'only superadmin decides leave' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'approve or reject' using errcode = '22023';
  end if;
  select * into v_row from public.teacher_leaves where id = p_id for update;
  if not found then
    raise exception 'no such leave' using errcode = '22023';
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

revoke all on function public.teacher_leave_apply(date, date, text)            from public, anon;
revoke all on function public.teacher_leave_cancel(uuid)                       from public, anon;
revoke all on function public.teacher_leave_decide(uuid, boolean, text)        from public, anon;
grant execute on function public.teacher_leave_apply(date, date, text)         to authenticated;
grant execute on function public.teacher_leave_cancel(uuid)                    to authenticated;
grant execute on function public.teacher_leave_decide(uuid, boolean, text)     to authenticated;
