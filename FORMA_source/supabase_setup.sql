-- FORMA cloud workspace + private music library
-- Applied to the FORMA Supabase project on 2026-12-22.
create extension if not exists pgcrypto;

create table if not exists public.forma_workspace (
  user_id uuid not null references auth.users(id) on delete cascade,
  data_key text not null,
  data_value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, data_key)
);
alter table public.forma_workspace enable row level security;
drop policy if exists "Users manage their own FORMA workspace" on public.forma_workspace;
create policy "Users manage their own FORMA workspace" on public.forma_workspace
for all to authenticated using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.forma_workspace to authenticated;

create table if not exists public.music_tracks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  storage_path text not null unique,
  mime_type text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);
alter table public.music_tracks enable row level security;
drop policy if exists "Users can view their own music tracks" on public.music_tracks;
create policy "Users can view their own music tracks" on public.music_tracks
for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can add their own music tracks" on public.music_tracks;
create policy "Users can add their own music tracks" on public.music_tracks
for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can delete their own music tracks" on public.music_tracks;
create policy "Users can delete their own music tracks" on public.music_tracks
for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, delete on public.music_tracks to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('forma-audio','forma-audio',false,52428800,
array['audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/wav','audio/ogg','audio/aac','audio/flac'])
on conflict (id) do update set public=false,file_size_limit=52428800,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists "Users can read their own FORMA audio" on storage.objects;
create policy "Users can read their own FORMA audio" on storage.objects for select to authenticated
using (bucket_id='forma-audio' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "Users can upload their own FORMA audio" on storage.objects;
create policy "Users can upload their own FORMA audio" on storage.objects for insert to authenticated
with check (bucket_id='forma-audio' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "Users can delete their own FORMA audio" on storage.objects;
create policy "Users can delete their own FORMA audio" on storage.objects for delete to authenticated
using (bucket_id='forma-audio' and (storage.foldername(name))[1]=(select auth.uid())::text);
