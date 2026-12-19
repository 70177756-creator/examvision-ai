ALTER TABLE submissions ADD COLUMN IF NOT EXISTS review_revision integer NOT NULL DEFAULT 0;
