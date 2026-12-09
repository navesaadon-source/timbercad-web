-- Phase 11: the work center's label size follows the user (kept on the profile until they change it).
-- Run once in the Supabase SQL editor. A user may update their own row (existing policy); profiles_guard does not block this column.
alter table public.profiles add column if not exists label_size jsonb;
