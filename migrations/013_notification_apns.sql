-- A registration is consent for one signed-in installation, never part of
-- network projections, exports or backups. Logout / session revocation and
-- preference purges remove it automatically. Never store a token in history.
create table if not exists notification_apns_devices (
  id uuid primary key,
  network text not null default 'public' check (network='public'),
  actor text not null,
  session_hash text not null unique references sessions(token_hash) on delete cascade,
  token text not null unique check (token ~ '^([0-9a-f]{2}){16,255}$'),
  environment text not null check (environment in ('sandbox','production')),
  topic text not null,
  created timestamptz not null default now(),
  foreign key (network,actor) references notification_preferences(network,actor) on delete cascade
);
create index if not exists notification_apns_actor on notification_apns_devices(actor);

-- Keep the push channel and its existing dedupe constraint. A non-null
-- destination marks an independent APNs attempt; retain its opaque identity
-- after revocation so it can never fall back to a web subscription.
alter table notification_events add column if not exists apns_device uuid;
create index if not exists notification_apns_pending on notification_events(apns_device)
  where apns_device is not null and status='queued';
