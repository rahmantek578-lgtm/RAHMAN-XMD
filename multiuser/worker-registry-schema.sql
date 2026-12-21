-- Staging-only schema for distributed WhatsApp session ownership.
-- Do not apply to production until the multi-worker rollout is approved.
CREATE TABLE IF NOT EXISTS rahman_session_workers (
  worker_id TEXT PRIMARY KEY,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  internal_url TEXT NOT NULL,
  draining BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE rahman_session_workers ADD COLUMN IF NOT EXISTS internal_url TEXT;
ALTER TABLE rahman_session_workers ADD COLUMN IF NOT EXISTS draining BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS rahman_session_assignments (
  user_id UUID PRIMARY KEY REFERENCES rahman_multi_users(id) ON DELETE CASCADE,
  worker_id TEXT NOT NULL REFERENCES rahman_session_workers(worker_id),
  lease_expires_at TIMESTAMPTZ NOT NULL,
  fencing_token BIGINT NOT NULL DEFAULT 1 CHECK (fencing_token > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rahman_session_assignments_worker_lease_idx
  ON rahman_session_assignments(worker_id, lease_expires_at);
CREATE INDEX IF NOT EXISTS rahman_session_workers_heartbeat_idx
  ON rahman_session_workers(enabled, heartbeat_at);
