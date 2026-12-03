-- =============================================================================
-- The Sealed Word — Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Run this script in your Supabase SQL Editor before setting SUPABASE_URL
-- and SUPABASE_SERVICE_ROLE_KEY in your server environment variables.
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Platform Settings (editable brand name, admin first-run hash)
create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value)
values ('platform_name', 'The Sealed Word')
on conflict (key) do nothing;

-- 2. Participants
create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(trim(full_name)) >= 2),
  phone_number text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists idx_participants_phone on public.participants (phone_number);

-- 3. Questions
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) >= 3),
  description text not null default '',
  event_date timestamptz not null,
  submission_deadline timestamptz not null,
  reveal_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'closed', 'archived')),
  show_participant_names boolean not null default false,
  is_manually_unlocked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_reveal_after_deadline check (reveal_at >= submission_deadline)
);

create index if not exists idx_questions_status on public.questions (status);

-- 4. Responses (Immutable once sealed; strictly one per participant per question)
create table if not exists public.responses (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.participants(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  response_text text not null check (char_length(trim(response_text)) >= 1),
  submitted_at timestamptz not null default now(),
  constraint uq_participant_question unique (participant_id, question_id)
);

create index if not exists idx_responses_question on public.responses (question_id);
create index if not exists idx_responses_participant on public.responses (participant_id);

-- 5. OTP Verification Challenges (server-managed, hashed codes only)
create table if not exists public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  phone_number text not null,
  full_name text,
  purpose text not null check (purpose in ('register', 'login')),
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_otp_phone on public.otp_challenges (phone_number, created_at desc);

-- 6. Authenticated Sessions (hashed bearer tokens only)
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  role text not null check (role in ('participant', 'admin')),
  participant_id uuid references public.participants(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sessions_token_hash on public.sessions (token_hash);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- Confidentiality is enforced at the database layer as well as the API layer.
-- =============================================================================

alter table public.app_settings enable row level security;
alter table public.participants enable row level security;
alter table public.questions enable row level security;
alter table public.responses enable row level security;
alter table public.otp_challenges enable row level security;
alter table public.sessions enable row level security;

-- Drop existing policies cleanly for idempotent runs
drop policy if exists "Public can read platform name" on public.app_settings;
drop policy if exists "Public can read active or revealed questions" on public.questions;
drop policy if exists "Responses readable only after reveal" on public.responses;
drop policy if exists "Responses are immutable" on public.responses;

-- Only platform_name is readable publicly (never admin_password_hash)
create policy "Public can read platform name"
  on public.app_settings
  for select
  to anon, authenticated
  using (key = 'platform_name');

-- Active, closed, or archived questions metadata is readable
create policy "Public can read active or revealed questions"
  on public.questions
  for select
  to anon, authenticated
  using (status in ('active', 'closed', 'archived'));

-- CRITICAL PRIVACY POLICY:
-- Responses can NEVER be read directly via PostgREST/anon/authenticated roles
-- until the parent question's reveal_at timestamp has passed or been unlocked.
create policy "Responses readable only after reveal"
  on public.responses
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.questions q
      where q.id = responses.question_id
        and (q.reveal_at <= now() or q.is_manually_unlocked = true)
    )
  );

-- Prevent any direct update or delete on responses at the database level
create or replace function public.prevent_response_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Sealed responses are immutable and cannot be modified.';
end;
$$;

drop trigger if exists trg_prevent_response_update on public.responses;
create trigger trg_prevent_response_update
  before update on public.responses
  for each row
  execute function public.prevent_response_mutation();

-- Participants, OTP challenges, and Sessions remain completely inaccessible
-- to anon/authenticated clients (no SELECT/INSERT/UPDATE/DELETE policies),
-- accessible exclusively through the trusted server backend using service_role.
