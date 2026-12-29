-- Operator backup metadata only; payloads live in object storage or files.
create table storage_backups (
  id uuid primary key,
  created_at timestamptz not null default now(),
  label text not null,
  schema_tag text not null,
  networks jsonb not null default '[]',
  table_counts jsonb not null default '{}'
);