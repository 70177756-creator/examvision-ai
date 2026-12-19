CREATE TABLE IF NOT EXISTS scan_pages (
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id uuid NOT NULL,
  original_document_id uuid NOT NULL REFERENCES private_documents(id) ON DELETE RESTRICT,
  corrected_document_id uuid REFERENCES private_documents(id) ON DELETE RESTRICT,
  transformations jsonb NOT NULL DEFAULT '{}'::jsonb,
  quality jsonb NOT NULL DEFAULT '{}'::jsonb,
  exact_fingerprint text NOT NULL,
  perceptual_fingerprint text NOT NULL,
  ocr_status text NOT NULL DEFAULT 'not_run' CHECK (ocr_status IN ('not_run','processing','complete','failed','stale')),
  ocr_version integer NOT NULL DEFAULT 0 CHECK (ocr_version >= 0),
  ocr_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  process_status text NOT NULL DEFAULT 'ready' CHECK (process_status IN ('ready','processing','complete','failed')),
  process_request_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,page_id)
);
CREATE INDEX IF NOT EXISTS scan_pages_owner_fingerprint_idx ON scan_pages(owner_id,perceptual_fingerprint);
