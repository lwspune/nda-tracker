-- Who added the student, as EIS records it (Student Search export → "Added By").
-- Copied by the daily "update data" check (npm run eis:check); never typed in the tracker,
-- because the tracker's admin login is shared and cannot name a person.
-- Blank = not known: no EIS number, missing from the export, or blank in EIS.
alter table public.students add column if not exists added_by text not null default '';

comment on column public.students.added_by is
  'Staff member who added the student, copied from EIS "Added By" by npm run eis:check. Blank = unknown.';
