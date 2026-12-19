ALTER TABLE scan_pages ADD COLUMN IF NOT EXISTS teacher_answers jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE scan_pages ADD COLUMN IF NOT EXISTS teacher_answers_revision integer NOT NULL DEFAULT 0;
