-- One row per day a backup was uploaded (src/lib/backup.ts). The health check reports the latest.
CREATE TABLE backup_log (
  day    TEXT PRIMARY KEY,                 -- YYYY-MM-DD (UTC)
  key    TEXT NOT NULL,                    -- object name in the bucket
  bytes  INTEGER NOT NULL,                 -- compressed size
  at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
