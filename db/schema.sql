-- Elevatr's database, for any Postgres 14 or newer. Applied with `npm run db:apply`. Safe to run again.

-- ── Accounts ─────────────────────────────────────────────────────────────────────────────────────
-- users, sessions, accounts and verifications are read and written by Better Auth (shared/auth-config.ts).
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null default '',
  image text,
  email_verified boolean not null default false,
  role text not null default 'candidate' check (role in ('candidate', 'hr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sessions_user on sessions (user_id);

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id text not null,
  provider_id text not null,
  password text,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_id, account_id)
);
create index if not exists accounts_user on accounts (user_id);

create table if not exists verifications (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists verifications_identifier on verifications (identifier);

-- ── Hiring ───────────────────────────────────────────────────────────────────────────────────────
create table if not exists pipelines (
  id uuid primary key default gen_random_uuid(),
  hr_id uuid not null references users(id) on delete cascade,
  title text not null,
  jd_text text not null,
  tags text[] not null default '{}',
  threshold int not null check (threshold between 0 and 100),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pipelines_hr on pipelines (hr_id);

create table if not exists resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  content text not null,
  file_name text,
  created_at timestamptz not null default now()
);
create index if not exists resumes_user on resumes (user_id);

create table if not exists applications (
  id uuid primary key default gen_random_uuid(),
  pipeline_id uuid not null references pipelines(id) on delete cascade,
  candidate_id uuid references users(id) on delete set null,
  resume_id uuid not null references resumes(id) on delete cascade,
  email text,
  score int not null check (score between 0 and 100),
  -- Why it got its score: matched and missing requirements, with the lines that prove them.
  screening jsonb,
  status text not null default 'screened'
    check (status in ('pending', 'screened', 'shortlisted', 'interview', 'interviewed', 'rejected', 'selected')),
  last_notified_status text,
  last_notified_at timestamptz,
  latest_interview_score int check (latest_interview_score between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists applications_once_per_candidate on applications (pipeline_id, candidate_id) where candidate_id is not null;
create index if not exists applications_candidate on applications (candidate_id);
create index if not exists applications_resume on applications (resume_id);
create index if not exists applications_recent on applications (pipeline_id, updated_at desc);

create table if not exists interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id) on delete cascade,
  token text not null unique,
  link text not null,
  config jsonb not null default '{}',
  interview_status text not null default 'pending'
    check (interview_status in ('pending', 'in_progress', 'completed', 'failed', 'cancelled')),
  -- A booked slot. Null means the candidate can start any time before expires_at.
  scheduled_at timestamptz,
  -- The latest time the interview can be started. It doesn't limit finishing.
  expires_at timestamptz not null,
  -- Set once, when the first question is asked.
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  is_used boolean not null default false,
  result_json jsonb,
  created_at timestamptz not null default now()
);
create index if not exists interviews_application on interviews (application_id, created_at desc);
-- One open interview per application, even if a recruiter double-clicks.
create unique index if not exists interviews_one_open on interviews (application_id) where not is_used and cancelled_at is null;

-- ── Files ────────────────────────────────────────────────────────────────────────────────────────
-- Kept next to the rows they belong to, so deleting a resume or an interview always deletes its files.
create table if not exists resume_files (
  resume_id uuid primary key references resumes(id) on delete cascade,
  content bytea not null
);
create table if not exists report_files (
  interview_id uuid not null references interviews(id) on delete cascade,
  audience text not null check (audience in ('hr', 'candidate')),
  content bytea not null,
  primary key (interview_id, audience)
);

-- ── Rules the database enforces itself ───────────────────────────────────────────────────────────
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;
create or replace trigger pipelines_touch before update on pipelines for each row execute function touch_updated_at();
create or replace trigger applications_touch before update on applications for each row execute function touch_updated_at();

-- A role is chosen at sign-up. Nothing in the app changes it later, so nothing should be able to.
create or replace function keep_role() returns trigger language plpgsql as $$
begin
  if new.role is distinct from old.role then
    raise exception 'The role of user % is fixed', old.id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create or replace trigger users_keep_role before update on users for each row execute function keep_role();

-- The room lock. Routes check this too, but a finished interview must stay finished even if a route
-- has a bug: it can't be reopened, moved or given a new link. Results can still be written, because
-- scoring happens after the interview ends.
create or replace function lock_finished_interviews() returns trigger language plpgsql as $$
begin
  if old.is_used and (
    not new.is_used
    or new.token is distinct from old.token
    or new.scheduled_at is distinct from old.scheduled_at
    or new.expires_at is distinct from old.expires_at
    or new.started_at is distinct from old.started_at
    or new.cancelled_at is distinct from old.cancelled_at
  ) then
    raise exception 'Interview % is finished and locked', old.id using errcode = 'check_violation';
  end if;
  -- Starting is one-way too: a restart would hand the candidate a second attempt.
  if old.started_at is not null and new.started_at is distinct from old.started_at then
    raise exception 'Interview % has already started', old.id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create or replace trigger interviews_lock before update on interviews for each row execute function lock_finished_interviews();
