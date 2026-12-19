const { test } = require("node:test");
const assert = require("node:assert/strict");
const { sql } = require("drizzle-orm");
const schedule = require("@vercel/schedules");
const { POST } = require("../src/app/api/schedules/cleanup/route");
const { getDbConnection } = require("@/db");

function dispatch(name = "cleanup-expired-auth") {
  const headers = {
    [schedule.CLOUD_EVENT_SPEC_VERSION_HEADER]: "1.0",
    [schedule.CLOUD_EVENT_TYPE_HEADER]: schedule.SCHEDULE_CLOUD_EVENT_TYPE,
    [schedule.CLOUD_EVENT_SOURCE_HEADER]: "test",
    [schedule.CLOUD_EVENT_ID_HEADER]: "synthetic-event",
    [schedule.SCHEDULE_SCHEDULED_AT_HEADER]: "2026-01-01T03:00:00.000Z",
    [schedule.SCHEDULE_ID_HEADER]: "synthetic-schedule",
    [schedule.SCHEDULE_NAME_HEADER]: name,
    [schedule.SCHEDULE_NAMESPACE_HEADER]: "default",
    [schedule.SCHEDULE_SOURCE_HEADER]: "static",
    [schedule.SCHEDULE_EXPRESSION_HEADER]: "0 3 * * *",
  };
  return new Request("https://example.invalid/cleanup", { method: "POST", headers });
}

test("private cleanup rejects wrong dispatches and expires only sessions and OTPs atomically", async (t) => {
  const prior = process.env;
  process.env = { NODE_ENV: "test", VERCEL_ENV: "preview", EXAMVISION_ENV: "production" };
  t.after(() => { process.env = prior; });
  assert.equal((await POST(new Request("https://example.invalid"))).status, 400);
  await assert.rejects(POST(dispatch()), /Unexpected cleanup/);
  process.env.VERCEL_ENV = "production";
  await assert.rejects(POST(dispatch("wrong-job")), /Unexpected cleanup/);
  const { db } = await getDbConnection();
  t.after(() => db.$client.close());
  await db.$client.exec(`
    INSERT INTO users (id,name,email,password_hash) VALUES ('teacher','Test','test@example.invalid','disabled');
    INSERT INTO app_sessions VALUES
      (gen_random_uuid(),'teacher','2026-01-01 03:00Z'),
      (gen_random_uuid(),'teacher','2099-01-01');
    INSERT INTO email_otp_tokens (id,email,otp_hash,expires_at) VALUES
      ('old','test@example.invalid','test','2025-12-31'),
      ('new','test@example.invalid','test','2099-01-01');
    INSERT INTO security_limits VALUES ('keep',1,'2024-01-01');
    CREATE TABLE bookings (id int PRIMARY KEY);
    INSERT INTO bookings VALUES (1);
    CREATE FUNCTION force_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic cleanup failure'; END $$;
    CREATE TRIGGER reject_cleanup BEFORE DELETE ON email_otp_tokens
      FOR EACH ROW EXECUTE FUNCTION force_failure();
  `);
  await assert.rejects(POST(dispatch()));
  assert.equal((await db.execute(sql`select count(*)::int n from app_sessions`)).rows[0].n, 2);
  await db.$client.exec("DROP TRIGGER reject_cleanup ON email_otp_tokens");
  for (let i = 0; i < 2; i++) {
    assert.equal((await POST(dispatch())).status, 200);
    const { rows } = await db.execute(sql`
      SELECT (SELECT count(*)::int FROM app_sessions) sessions,
        (SELECT count(*)::int FROM app_sessions WHERE expires_at > now()) valid,
        (SELECT array_agg(id) FROM email_otp_tokens) otps,
        (SELECT count(*)::int FROM security_limits) limits,
        (SELECT count(*)::int FROM users) users,
        (SELECT count(*)::int FROM bookings) bookings
    `);
    assert.deepEqual(rows[0], { sessions: 1, valid: 1, otps: ["new"], limits: 1, users: 1, bookings: 1 });
  }
});
