-- Kept outside the shared network projection: contact information and browser
-- subscriptions must never be visible to other members (including studios).
create table notification_preferences (
  network text not null references networks(id) on delete cascade,
  actor text not null,
  version integer not null default 0,
  settings jsonb not null default '{}',
  subscription jsonb,
  updated timestamptz not null default now(),
  primary key (network,actor)
);
create unique index notification_device on notification_preferences ((subscription->>'endpoint'))
  where subscription is not null;

-- One immutable identity per event, recipient and channel. No message contents,
-- bearer tokens, phone numbers, provider responses or payment details in this log.
create table notification_events (
  id uuid primary key,
  network text not null references networks(id) on delete cascade,
  actor text not null,
  event_key text not null,
  kind text not null,
  channel text not null check (channel in ('inbox','email','sms','push')),
  route text not null,
  related text,
  starts_at timestamptz,
  due_at timestamptz not null,
  expires_at timestamptz,
  created timestamptz not null default now(),
  status text not null check (status in ('inbox','preview','queued','sending','accepted','failed','cancelled','consent')),
  seen boolean not null default false,
  attempted_at timestamptz,
  unsubscribe_hash text,
  unique(network,actor,event_key,channel)
);
create index notification_history on notification_events(network,actor,created desc);
create index notification_inbox on notification_events(network,actor,due_at desc) where status='inbox';
create index notification_dispatch on notification_events(due_at) where status='queued';
create index notification_related on notification_events(network,related) where related is not null;
create unique index notification_unsubscribe on notification_events(unsubscribe_hash) where unsubscribe_hash is not null;
