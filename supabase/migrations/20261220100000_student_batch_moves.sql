-- Student batch moves (owner, 2026-12-20): when a student joined a batch they moved
-- into, so their "missed papers" count only from that day, and the daily EIS check's
-- atomic branch/batch move.
--
-- Why a log and not a column on student_batches: several writers (the Excel import's
-- bulk save, batch rename, merge, the Students page editor) delete and re-insert a
-- student's batch rows on every save, so a join date there would not survive one edit.
-- No row for a batch = in it since registration, which the registration date bounds.
--
-- Writers: the daily EIS check (move_student_batch, service role), the Students page
-- editor and Bulk assign (browser insert, source 'editor' / 'bulk'). Readers: the
-- student list load and api/student-login.js (latest joined_on per batch).
--
-- Behaviour check (rolls back, changes nothing): supabase/tests/student_batch_moves.sql

create table public.student_batch_moves (
  id           bigint generated always as identity primary key,
  lws_id       text        not null references public.students(lws_id) on delete cascade,
  batch_name   text        not null check (btrim(batch_name) <> ''),
  joined_on    date        not null default ((now() at time zone 'Asia/Kolkata')::date),
  left_batches text[]      not null default '{}',
  from_branch  text        not null default '',
  to_branch    text        not null default '',
  source       text        not null check (source in ('eis', 'editor', 'bulk', 'backfill')),
  created_at   timestamptz not null default now()
);

create index student_batch_moves_lws_id_idx on public.student_batch_moves (lws_id);

comment on table public.student_batch_moves is
  'When a student joined a batch they moved into; bounds their missed papers. Latest joined_on per (lws_id, batch_name) counts.';

alter table public.student_batch_moves enable row level security;

-- Faculty read; faculty (never a teacher) write, as the Students page does.
create policy student_batch_moves_read on public.student_batch_moves
  for select to authenticated using (true);
create policy student_batch_moves_insert on public.student_batch_moves
  for insert to authenticated
  with check (((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'teacher');
create policy student_batch_moves_update on public.student_batch_moves
  for update to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'teacher')
  with check (((auth.jwt() -> 'app_metadata') ->> 'role') is distinct from 'teacher');

-- The daily EIS check's move, in one transaction: set the branch, drop the
-- other-branch batches, join the batch EIS names, log the join. Guarded: returns false
-- and changes nothing when the student's branch or batches are no longer what the
-- check read (someone edited them since). Refuses a batch not on the target branch.
create or replace function public.move_student_batch(
  p_lws_id text, p_from_branch text, p_to_branch text,
  p_leave text[], p_join text, p_joined_on date
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_branch text;
  v_leave  text[] := coalesce(p_leave, '{}');
  v_held   int;
begin
  if coalesce(btrim(p_to_branch), '') = '' then
    raise exception 'the branch to move to is required' using errcode = '22023';
  end if;
  if p_joined_on is null then
    raise exception 'the move date is required' using errcode = '22023';
  end if;
  if p_join is not null and coalesce(
       (select data -> 'syllabusBatchBranches' ->> p_join from public.faculty_state where id = 1), ''
     ) <> p_to_branch then
    raise exception 'batch % is not a % batch', p_join, p_to_branch using errcode = '22023';
  end if;

  select coalesce(branch, '') into v_branch from public.students where lws_id = p_lws_id for update;
  if not found then
    raise exception 'no student %', p_lws_id using errcode = '22023';
  end if;
  if v_branch <> coalesce(p_from_branch, '') then
    return false;
  end if;
  select count(distinct batch_name) into v_held from public.student_batches
   where lws_id = p_lws_id and batch_name = any(v_leave);
  if v_held <> (select count(distinct x) from unnest(v_leave) x) then
    return false;
  end if;

  update public.students set branch = p_to_branch, updated_at = now() where lws_id = p_lws_id;
  delete from public.student_batches where lws_id = p_lws_id and batch_name = any(v_leave);
  if p_join is not null then
    insert into public.student_batches (lws_id, batch_name) values (p_lws_id, p_join)
    on conflict do nothing;
    insert into public.student_batch_moves (lws_id, batch_name, joined_on, left_batches, from_branch, to_branch, source)
    values (p_lws_id, p_join, p_joined_on, v_leave, v_branch, p_to_branch, 'eis');
  end if;
  return true;
end
$$;

revoke all on function public.move_student_batch(text, text, text, text[], text, date) from public, anon, authenticated;
grant execute on function public.move_student_batch(text, text, text, text[], text, date) to service_role;
