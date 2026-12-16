-- Fee collection staff (owner, 2026-12-16): the people who collect fees may see
-- the Fees page and log their calls. The fee tables stay superadmin-only for
-- everyone else; this adds one more reader.
--
-- Access is the "Fee collection" switch in Settings -> Teachers: feesAccess =
-- true on the teacher record in faculty_state, matched by the JWT email and
-- read from the LIVE row on every query, so switching it off takes effect at
-- once. Same shape as save_timetable's timetableAccess check. Only
-- role='teacher' (app_metadata, which a user cannot edit) qualifies: an admin
-- session carries no role and must not gain fee access through a teacher record
-- that happens to share its email.
--
-- Staff read every fee table and insert call notes in their own name. They get
-- no other write: imports run through fee_import_apply (superadmin-only), and
-- reminders are written by the send endpoint, which refuses teachers.

create or replace function public.is_fee_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'teacher'
     and lower(btrim(coalesce(auth.jwt() ->> 'email', ''))) <> ''
     and exists (
       select 1
       from public.faculty_state fs,
            jsonb_array_elements(coalesce(fs.data -> 'timetableTeachers', '[]'::jsonb)) t
       where fs.id = 1
         and lower(btrim(coalesce(t ->> 'email', ''))) = lower(btrim(auth.jwt() ->> 'email'))
         and (t -> 'feesAccess') = 'true'::jsonb
     )
$$;

comment on function public.is_fee_staff() is
  'True for a teacher whose record in faculty_state carries feesAccess = true (Settings -> Teachers -> Fee collection). Read by the fee tables'' staff policies.';

revoke all on function public.is_fee_staff() from public, anon;
grant execute on function public.is_fee_staff() to authenticated;

-- (select ...) lets Postgres evaluate the check once per query, not per row.
create policy fees_staff_read on public.fee_imports
  for select to authenticated
  using ((select public.is_fee_staff()));

create policy fees_staff_read on public.fee_dues
  for select to authenticated
  using ((select public.is_fee_staff()));

create policy fees_staff_read on public.fee_reminders
  for select to authenticated
  using ((select public.is_fee_staff()));

create policy fees_staff_read on public.fee_call_notes
  for select to authenticated
  using ((select public.is_fee_staff()));

-- A note is filed under the email of whoever wrote it, never someone else's.
create policy fees_staff_note on public.fee_call_notes
  for insert to authenticated
  with check ((select public.is_fee_staff()) and created_by = (auth.jwt() ->> 'email'));
