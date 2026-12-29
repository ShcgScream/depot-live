-- Flowreel schema. Everything is prefixed "flowreel_" for historical reasons; since 2026-12-29
-- it lives in its own Supabase project. No Supabase Auth is used (no rows in auth.users):
-- each device has a random secret ID kept in localStorage, and all access goes through
-- SECURITY DEFINER functions. Tables have RLS on with no policies, so they are not
-- reachable directly through the API.

create table if not exists public.flowreel_users (
  id uuid primary key,                       -- random device ID generated in the browser
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.flowreel_prompts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.flowreel_users(id) on delete cascade,
  mode text not null check (mode in ('image', 'idea')),
  prompt text not null check (length(prompt) <= 4000),
  model text not null,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.flowreel_videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.flowreel_users(id) on delete cascade,
  prompt_id uuid references public.flowreel_prompts(id) on delete set null,
  job_id text,
  model text,
  storage_path text not null,
  created_at timestamptz not null default now()
);

create index if not exists flowreel_prompts_user_idx on public.flowreel_prompts(user_id);
create index if not exists flowreel_videos_user_idx on public.flowreel_videos(user_id);
create index if not exists flowreel_videos_prompt_idx on public.flowreel_videos(prompt_id);

alter table public.flowreel_users enable row level security;
alter table public.flowreel_prompts enable row level security;
alter table public.flowreel_videos enable row level security;

-- Save one generation (user upsert + prompt + video row).
create or replace function public.flowreel_save(
  p_device uuid, p_mode text, p_prompt text, p_model text, p_settings jsonb,
  p_job_id text, p_storage_path text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_prompt uuid; v_video uuid;
begin
  if p_storage_path not like p_device::text || '/%' then
    raise exception 'invalid storage path';
  end if;
  insert into public.flowreel_users(id) values (p_device)
    on conflict (id) do update set last_seen = now();
  insert into public.flowreel_prompts(user_id, mode, prompt, model, settings)
    values (p_device, p_mode, p_prompt, p_model, coalesce(p_settings, '{}'))
    returning id into v_prompt;
  insert into public.flowreel_videos(user_id, prompt_id, job_id, model, storage_path)
    values (p_device, v_prompt, p_job_id, p_model, p_storage_path)
    returning id into v_video;
  return v_video;
end $$;

-- List a device's videos, newest first.
create or replace function public.flowreel_list(p_device uuid)
returns table(id uuid, job_id text, model text, storage_path text, prompt text, mode text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.id, v.job_id, v.model, v.storage_path, p.prompt, p.mode, v.created_at
  from public.flowreel_videos v
  left join public.flowreel_prompts p on p.id = v.prompt_id
  where v.user_id = p_device
  order by v.created_at desc
  limit 200;
$$;

revoke all on function public.flowreel_save(uuid, text, text, text, jsonb, text, text) from public;
revoke all on function public.flowreel_list(uuid) from public;
grant execute on function public.flowreel_save(uuid, text, text, text, jsonb, text, text) to anon, authenticated;
grant execute on function public.flowreel_list(uuid) to anon, authenticated;

-- Storage: public-read bucket, files at <device-id>/<job-id>.mp4 (unguessable paths).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('flowreel-videos', 'flowreel-videos', true, 104857600, array['video/mp4', 'video/webm', 'video/quicktime'])
on conflict (id) do nothing;

create policy "flowreel upload" on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'flowreel-videos'
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );
