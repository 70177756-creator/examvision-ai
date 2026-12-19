-- Per-teacher idempotency cache for camera and file scan retries.
CREATE TABLE IF NOT EXISTS scan_request_results (
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  response_status integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS scan_request_results_created ON scan_request_results(created_at);
