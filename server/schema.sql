CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  nickname text COLLATE "C" NOT NULL UNIQUE CHECK (char_length(nickname) BETWEEN 2 AND 20),
  password_hash text NOT NULL,
  appearance jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_expiry_idx ON account_sessions(expires_at);

-- First slice: the authoritative gameplay snapshot includes private drops and per-player market data.
CREATE TABLE IF NOT EXISTS player_state (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  progress jsonb NOT NULL CHECK (jsonb_typeof(progress) = 'object'),
  pose jsonb NOT NULL CHECK (jsonb_typeof(pose) = 'object')
);

CREATE TABLE IF NOT EXISTS gold_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  delta bigint NOT NULL CHECK (delta <> 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL CHECK (reason <> ''),
  ref_id text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX IF NOT EXISTS gold_ledger_account_idx ON gold_ledger(account_id, id);

CREATE TABLE IF NOT EXISTS account_moderation (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  mute_until timestamptz,
  ban_until timestamptz
);

CREATE TABLE IF NOT EXISTS admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS town_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  sponsor_gold integer NOT NULL CHECK (sponsor_gold BETWEEN 1 AND 100000),
  blocked_words text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS fund_month (
  month text PRIMARY KEY CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  server_cents integer NOT NULL CHECK (server_cents BETWEEN 0 AND 100000000),
  npc_cents integer NOT NULL CHECK (npc_cents BETWEEN 0 AND 100000000)
);

CREATE TABLE IF NOT EXISTS sponsorship (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  paid_on date NOT NULL,
  anonymous boolean NOT NULL,
  note text NOT NULL DEFAULT '',
  granted_gold integer NOT NULL DEFAULT 0 CHECK (granted_gold >= 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX IF NOT EXISTS sponsorship_month_idx ON sponsorship(month, paid_on DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS sponsor_emote_owned (
  account_id uuid NOT NULL REFERENCES accounts(id),
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  PRIMARY KEY (account_id, month)
);

CREATE TABLE IF NOT EXISTS game_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind text NOT NULL,
  ref_id text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX IF NOT EXISTS game_events_account_idx ON game_events(account_id, id);

CREATE TABLE IF NOT EXISTS world_chat (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- V2: finished zero-stake Gomoku rounds. Existing player snapshots are unchanged.
CREATE TABLE IF NOT EXISTS gomoku_matches (
  id uuid PRIMARY KEY,
  table_id text NOT NULL,
  black_id uuid NOT NULL REFERENCES accounts(id),
  white_id uuid NOT NULL REFERENCES accounts(id),
  winner_id uuid REFERENCES accounts(id),
  reason text NOT NULL CHECK (reason IN ('five', 'draw', 'resign', 'disconnect', 'abandoned')),
  moves smallint[] NOT NULL CHECK (cardinality(moves) <= 225),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  CHECK (black_id <> white_id),
  CHECK ((winner_id IS NULL) = (reason IN ('draw', 'abandoned'))),
  CHECK (winner_id IS NULL OR winner_id IN (black_id, white_id))
);

-- V2: UNO results and participants only; private hands and the draw pile are not persisted.
CREATE TABLE IF NOT EXISTS uno_matches (
  id uuid PRIMARY KEY,
  table_id text NOT NULL,
  player_ids uuid[] NOT NULL CHECK (cardinality(player_ids) BETWEEN 2 AND 8),
  winner_id uuid REFERENCES accounts(id),
  reason text NOT NULL CHECK (reason IN ('empty-hand', 'last-player', 'abandoned', 'stalemate')),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  CHECK ((winner_id IS NULL) = (reason IN ('abandoned', 'stalemate'))),
  CHECK (winner_id IS NULL OR winner_id = ANY(player_ids))
);
