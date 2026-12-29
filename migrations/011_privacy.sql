-- Existing credentials and sessions remain valid; do not infer mailbox control
-- from a legacy registration or from an artist's public verification badge.
alter table accounts add column if not exists email_verified_at timestamptz;
alter table accounts add column if not exists deletion_requested_at timestamptz;
alter table accounts add column if not exists adult_confirmed_at timestamptz;

create table if not exists account_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('invite','verification','recovery','backup')),
  email text not null,
  account_id uuid references accounts(id) on delete cascade,
  created timestamptz not null default now(),
  expires timestamptz not null,
  unique (email,kind),
  check ((kind='invite') = (account_id is null))
);
create index if not exists account_tokens_expiry on account_tokens(expires);

-- A consumed bootstrap stays consumed even if the owner is later erased.
create table if not exists evaluation_owner (
  singleton boolean primary key default true check (singleton),
  account_id uuid references accounts(id) on delete set null,
  claimed_at timestamptz not null default now()
);
