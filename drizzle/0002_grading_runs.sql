CREATE TABLE IF NOT EXISTS grading_runs (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exam_id text NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  submission_id text REFERENCES submissions(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0,
  payload jsonb NOT NULL,
  finished boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS grading_runs_owner ON grading_runs(owner_id, finished, updated_at);
