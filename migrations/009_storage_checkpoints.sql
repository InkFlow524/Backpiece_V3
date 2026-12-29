create table storage_checkpoints (
  network text not null references networks(id) on delete cascade,
  checkpoint text not null,
  revision bigint not null,
  created timestamptz not null default now(),
  primary key (network, checkpoint)
);