-- One network per demo browser. The shared public network is a separate row.
-- A row lock serializes the complete read/validate/mutate cycle, including claims.
create table networks (
  id text primary key,
  body jsonb not null,
  updated timestamptz not null default now()
);
create table accounts (
  id uuid primary key,
  email text not null unique,
  password_hash text not null,
  created timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  network text not null references networks on delete cascade,
  actor text not null,
  expires timestamptz not null default now() + interval '30 days'
);
create index sessions_expiry on sessions(expires);
create table media (
  id uuid primary key,
  network text not null references networks on delete cascade,
  owner_id text not null,
  content bytea not null
);
create index media_by_network on media(network,owner_id);
create table attempts (
  bucket text primary key,
  hits integer not null,
  expires timestamptz not null
);
