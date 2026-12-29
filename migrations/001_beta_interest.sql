create table if not exists beta_interest (
  id text primary key,
  created_at timestamptz not null default now(),
  name text not null,
  email text not null,
  role text not null,
  devices text not null,
  note text not null default ''
);

create unique index if not exists beta_interest_email_idx on beta_interest (lower(email));
