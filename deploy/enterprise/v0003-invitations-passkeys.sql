ALTER TABLE users ADD COLUMN email_verified_at TEXT;
CREATE TABLE invitations (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE,
  grants TEXT NOT NULL CHECK(json_valid(grants)),
  issuer_id TEXT NOT NULL,
  issuer_kind TEXT NOT NULL CHECK(issuer_kind IN ('human','operator')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_by TEXT,
  revoked_at TEXT,
  delivery_status TEXT NOT NULL CHECK(delivery_status IN ('manual','pending','accepted','failed')),
  message_id TEXT,
  sent_at TEXT
);
CREATE INDEX invitations_email ON invitations(email,created_at);
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK(counter>=0),
  transports TEXT NOT NULL CHECK(json_valid(transports)),
  device_type TEXT NOT NULL,
  backed_up INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  last_use_id TEXT,
  revoked_at TEXT
);
CREATE INDEX passkeys_user ON passkeys(user_id,revoked_at);
CREATE TABLE passkey_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('registration','authentication')),
  user_id TEXT,
  binding_hash TEXT NOT NULL,
  origin TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  name TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX passkey_challenges_expiry ON passkey_challenges(expires_at);
