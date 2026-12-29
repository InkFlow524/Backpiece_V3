create index network_records_export on network_records(network, collection, position);
alter table media add column if not exists content_sha256 text;