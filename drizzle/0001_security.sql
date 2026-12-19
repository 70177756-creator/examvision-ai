ALTER TABLE users ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_pages_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_reset_date TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_pages_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_reset_month TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_page_limit INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_renews_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    config JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
CREATE TABLE IF NOT EXISTS subscription_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    requested_plan TEXT NOT NULL,
    amount_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    amount_pkr DOUBLE PRECISION NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'NayaPay',
    receiving_account_id TEXT NOT NULL DEFAULT '',
    receiving_provider TEXT NOT NULL DEFAULT 'NayaPay',
    receiving_account_number TEXT NOT NULL DEFAULT '',
    auto_renew_requested BOOLEAN NOT NULL DEFAULT TRUE,
    transaction_id TEXT NOT NULL DEFAULT '',
    sender_account TEXT NOT NULL DEFAULT '',
    receipt_url TEXT NOT NULL DEFAULT '',
    organization_name TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS amount_usd DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS amount_pkr DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'NayaPay';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_account_id TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_provider TEXT NOT NULL DEFAULT 'NayaPay';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_account_number TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS auto_renew_requested BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS transaction_id TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS sender_account TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receipt_url TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS training_samples (
    id TEXT PRIMARY KEY,
    source_submission_id TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL DEFAULT '',
    question_type TEXT NOT NULL,
    question_prompt TEXT NOT NULL,
    reference_answer TEXT NOT NULL,
    sanitized_student_answer TEXT NOT NULL,
    rubric_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    awarded_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
    max_marks DOUBLE PRECISION NOT NULL DEFAULT 5,
    normalized_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    teacher_verified BOOLEAN NOT NULL DEFAULT FALSE,
    trained_in_model BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
CREATE TABLE IF NOT EXISTS email_otp_tokens (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
CREATE TABLE IF NOT EXISTS security_limits (
  bucket text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS app_sessions (
  id uuid PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS private_documents (
  id uuid PRIMARY KEY, owner_id text REFERENCES users(id) ON DELETE SET NULL,
  purpose text NOT NULL CHECK (purpose IN ('scan','receipt')),
  mime text NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE subscription_requests ALTER COLUMN receiving_account_number SET DEFAULT '';
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS annual_billing boolean NOT NULL DEFAULT false;
