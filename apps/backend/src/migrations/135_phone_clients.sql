-- Phone clients: the phone app is a third approved-client kind and names its platform (iOS or
-- Android) so the host owner recognizes it. SQLite cannot widen a CHECK in place, so the client
-- table is rebuilt with every existing desktop and browser row, including its rowid, unchanged.
CREATE TABLE client_grants_with_phones (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('desktop', 'browser', 'phone')),
  -- Set for a phone and only for a phone.
  platform TEXT CHECK (platform IN ('ios', 'android')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'revoked')),
  secret_hash TEXT NOT NULL,
  verification_code TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  last_seen_at TEXT,
  CHECK ((kind = 'phone') = (platform IS NOT NULL))
)
-- statement-breakpoint
INSERT INTO client_grants_with_phones (rowid, id, label, kind, platform, status, secret_hash, verification_code, requested_at, decided_at, last_seen_at)
SELECT rowid, id, label, kind, NULL, status, secret_hash, verification_code, requested_at, decided_at, last_seen_at FROM client_grants ORDER BY rowid
-- statement-breakpoint
DROP TABLE client_grants
-- statement-breakpoint
ALTER TABLE client_grants_with_phones RENAME TO client_grants
-- statement-breakpoint
CREATE INDEX client_grants_status ON client_grants(status, requested_at)
