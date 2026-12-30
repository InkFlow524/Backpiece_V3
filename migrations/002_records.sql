-- The previous build can still write body while this migration is being
-- deployed. The first V3 transaction per network converts its latest version
-- under FOR UPDATE, then atomically retires body. Never backfill a stale copy.
alter table networks add column structured boolean not null default false;
create function guard_legacy_network_write() returns trigger language plpgsql as $$
begin
  if old.structured and (not new.structured or new.body is distinct from old.body) then
    raise exception 'Network has already been upgraded';
  end if;
  return new;
end $$;
create trigger network_version before update of structured, body on networks
  for each row execute function guard_legacy_network_write();

-- A collection's order is independent of revision. New rows can be prepended
-- or appended concurrently without rewriting their siblings or a network head.
create sequence record_order;
create sequence record_revision;
create table network_records (
  network text not null references networks(id) on delete cascade,
  collection text not null,
  parent_id text not null,
  record_id text not null,
  position bigint not null,
  revision bigint not null default nextval('record_revision'),
  payload jsonb not null,
  primary key(network, collection, parent_id, record_id)
) partition by list (collection);

create table member_profiles partition of network_records for values in ('users');
create unique index member_handle on member_profiles(network, lower(payload->>'handle'));
create table work_projects partition of network_records for values in ('projects');
create index projects_by_artist on work_projects(network, (payload->>'artist'));
create index projects_by_collector on work_projects(network, (payload->>'collector'));
create table project_appointments partition of network_records for values in ('project.appointments');
create index calendar_by_start on project_appointments(network, (payload->>'start'))
  where payload->>'status' in ('pending','scheduled');
create table project_ledger partition of network_records for values in ('project.ledger');
create index ledger_by_date on project_ledger(network, (payload->>'created'));
create table project_sessions partition of network_records for values in ('project.sessions');
create table upload_metadata partition of network_records for values in ('uploads');
create index uploads_by_owner on upload_metadata(network, (payload->>'owner'));
create table direct_messages partition of network_records for values in ('messages');
create index messages_by_sender on direct_messages(network, (payload->>'from'));
create index messages_by_recipient on direct_messages(network, (payload->>'to'));
create table social_posts partition of network_records for values in ('posts');
create index posts_by_author on social_posts(network, (payload->>'author'));
create table inbox_notifications partition of network_records for values in ('notifications');
create index notifications_by_recipient on inbox_notifications(network, (payload->>'to'));
-- Project children, boards, settings and future system adapters use the same
-- key and concurrency rules without requiring a schema change for each field.
create table domain_records partition of network_records default;

create table network_operations (
  network text not null references networks(id) on delete cascade,
  actor text not null,
  operation text not null,
  expires timestamptz,
  primary key (network, actor, operation)
);
create index operations_expiry on network_operations(expires) where expires is not null;
