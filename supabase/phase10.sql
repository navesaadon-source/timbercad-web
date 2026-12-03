-- Phase 10: one-time "install the app" invitation.
-- New clients/operators start with false; everyone who existed when this was added is marked done (not asked).
alter table public.profiles add column if not exists app_prompt_done boolean not null default false;
update public.profiles set app_prompt_done = true where created_at < now();
