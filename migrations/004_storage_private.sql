-- Server-only receipts and exports; never merged into client projections.
create table private_files (
  id uuid primary key,
  network text not null references networks(id) on delete cascade,
  owner_id text not null,
  kind text not null,
  content bytea not null,
  created timestamptz not null default now()
);
create index private_files_owner on private_files(network, owner_id, kind);