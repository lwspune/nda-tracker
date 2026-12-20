-- Behaviour check for student batch moves (migration 20261220100000).
--
-- Run it against the live project. It changes NOTHING: the whole block runs in one
-- transaction that always ends by raising, so every write is rolled back. Read the
-- outcome from the error:
--
--   STUDENT_BATCH_MOVES_CHECKS_PASSED   every case behaved
--   anything else                       the first case that did not, and why
--
-- It borrows a real APJ student with exactly one APJ batch; the rollback restores them.
do $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id    text;
  v_from  text;
  v_to    text;
  v_n     int;
  v_ok    boolean;
begin
  select s.lws_id, min(b.batch_name) into v_id, v_from
    from public.students s join public.student_batches b on b.lws_id = s.lws_id
   where s.branch = 'APJ'
   group by s.lws_id having count(*) = 1 limit 1;
  select key into v_to from public.faculty_state, jsonb_each_text(data -> 'syllabusBatchBranches')
   where id = 1 and value = 'LWS Pune' limit 1;
  if v_id is null or v_to is null then raise exception 'setup: no APJ student or no LWS Pune batch'; end if;

  -- 1. A guarded move whose read is stale changes nothing: wrong branch, or a batch not held.
  if public.move_student_batch(v_id, 'LWS Pune', 'LWS Pune', array[v_from], v_to, v_today) then
    raise exception 'case 1: moved a student whose branch was not the one read';
  end if;
  if public.move_student_batch(v_id, 'APJ', 'LWS Pune', array['No_Such_Batch'], v_to, v_today) then
    raise exception 'case 1: moved a student who did not hold the batch to leave';
  end if;
  select count(*) into v_n from public.student_batch_moves where lws_id = v_id and source = 'eis';
  if v_n <> 0 then raise exception 'case 1: a refused move was logged'; end if;

  -- 2. A batch that is not on the target branch is refused.
  v_ok := false;
  begin
    perform public.move_student_batch(v_id, 'APJ', 'LWS Pune', array[v_from], v_from, v_today);
  exception when invalid_parameter_value then v_ok := true; end;
  if not v_ok then raise exception 'case 2: joined a batch of another branch'; end if;

  -- 3. The move: branch, batches and the log, together.
  if not public.move_student_batch(v_id, 'APJ', 'LWS Pune', array[v_from], v_to, date '2026-12-05') then
    raise exception 'case 3: the move was refused';
  end if;
  if (select branch from public.students where lws_id = v_id) <> 'LWS Pune' then
    raise exception 'case 3: branch not moved';
  end if;
  select count(*) into v_n from public.student_batches where lws_id = v_id and batch_name in (v_from, v_to);
  if v_n <> 1 or not exists (select 1 from public.student_batches where lws_id = v_id and batch_name = v_to) then
    raise exception 'case 3: batches not swapped';
  end if;
  if not exists (select 1 from public.student_batch_moves where lws_id = v_id and batch_name = v_to
                 and joined_on = date '2026-12-05' and left_batches = array[v_from]
                 and from_branch = 'APJ' and to_branch = 'LWS Pune' and source = 'eis') then
    raise exception 'case 3: the move was not logged as read';
  end if;

  -- 4. A browser cannot call the move; an admin logs an editor move, dated today in IST;
  --    a teacher cannot log one.
  perform set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{}}', true);
  set local role authenticated;
  v_ok := false;
  begin
    perform public.move_student_batch(v_id, 'LWS Pune', 'APJ', array[v_to], null, v_today);
  exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'case 4: a browser called move_student_batch'; end if;
  insert into public.student_batch_moves (lws_id, batch_name, source) values (v_id, v_to, 'editor');
  if not exists (select 1 from public.student_batch_moves where lws_id = v_id and source = 'editor' and joined_on = v_today) then
    raise exception 'case 4: an editor move was not dated today (IST)';
  end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"teacher"}}', true);
  v_ok := false;
  begin
    insert into public.student_batch_moves (lws_id, batch_name, source) values (v_id, v_to, 'editor');
  exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'case 4: a teacher logged a move'; end if;

  reset role;
  raise exception 'STUDENT_BATCH_MOVES_CHECKS_PASSED';
end
$$;
