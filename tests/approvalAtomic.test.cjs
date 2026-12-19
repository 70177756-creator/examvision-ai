const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { PGlite } = require("@electric-sql/pglite"),
  fs = require("node:fs"),
  path = require("node:path");
test("atomic approval function checks owner, revision, duplicates and rolls back", async () => {
  const p = new PGlite("memory://");
  try {
    for (const f of [
      "0000_neon_schema.sql",
      "0001_security.sql",
      "0002_grading_runs.sql",
      "0003_exam_drafts.sql",
      "0004_approved_rubrics.sql",
      "0005_approved_optional_policy.sql",
    ])
      await p.exec(fs.readFileSync(path.join("drizzle", f), "utf8"));
    for (const [id, name] of [
      ["teacher", "Teacher"],
      ["other", "Other"],
    ])
      await p.query(
        "insert into users(id,name,email,password_hash) values($1,$2,$3,'disabled')",
        [id, name, id + "@example.test"],
      );
    const draft = "11111111-1111-4111-8111-111111111111",
      exam = "22222222-2222-4222-8222-222222222222";
    const criteria = [
      {
        id: "c",
        description: "answer",
        marks: 1,
        keywords: [],
        fullCreditRequirements: "correct",
        partialCreditConditions: [],
        allowedScoreLevels: [0, 1],
        requiredFormulas: [],
        requiredUnits: [],
        errorCarriedForward: "",
        exactWording: false,
      },
    ];
    const rubric = [
      {
        questionId: "33333333-3333-4333-8333-333333333333",
        questionNumber: "1",
        questionType: "SHORT_ANSWER",
        questionText: "Q?",
        maxMarks: 1,
        officialAnswer: "A",
        criteria,
        options: [],
        optionalGroup: "synthetic-group",
        choose: 1,
      },
    ];
    const data = {
      details: {
        title: "T",
        subject: "S",
        className: "1",
        instructions: "",
        totalMarks: 1,
      },
      pages: [],
      rubric,
      lifecycle: "ready_for_approval",
    };
    const payload = {
      draftId: draft,
      version: 1,
      approvedBy: "teacher",
      questions: rubric,
    };
    await p.query(
      "insert into exam_drafts(id,owner_id,revision,data) values($1,'teacher',2,$2)",
      [draft, JSON.stringify(data)],
    );
    const call = (owner = "teacher", revision = 2, examId = exam) =>
      p.query("select approve_exam_draft($1::uuid,$2,$3,$4,$5::jsonb,'hash')", [
        draft,
        owner,
        revision,
        examId,
        JSON.stringify(payload),
      ]);
    await assert.rejects(call("other"), /draft_not_found/);
    await assert.rejects(call("teacher", 1), /draft_revision_conflict/);
    // Reject the final insert, after both exam and questions have been written.
    await p.exec(
      "alter table approved_rubrics add constraint forced_failure check (digest <> 'hash')",
    );
    await assert.rejects(call(), { code: "23514" });
    for (const name of ["exams", "questions", "approved_rubrics"])
      assert.equal(
        (await p.query("select count(*)::int n from " + name)).rows[0].n,
        0,
      );
    assert.equal(
      (await p.query("select revision from exam_drafts")).rows[0].revision,
      2,
    );
    await p.exec("alter table approved_rubrics drop constraint forced_failure");
    const approved = (await call()).rows[0].approve_exam_draft;
    assert.deepEqual(approved, { examId: exam, version: 1, digest: "hash" });
    assert.deepEqual(
      (
        await p.query(
          "select owner_id,revision,data->>'lifecycle' state from exam_drafts",
        )
      ).rows,
      [{ owner_id: "teacher", revision: 3, state: "approved" }],
    );
    assert.equal(
      (
        await p.query(
          "select count(*)::int n from questions where exam_id=$1",
          [exam],
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(
      (await p.query("select rubric_criteria->>'optionalGroup' group_name, (rubric_criteria->>'optionalChoose')::int choose from questions where id=$1", [exam + ":" + rubric[0].questionId])).rows,
      [{group_name:"synthetic-group",choose:1}],
    );
    for (const statement of [
      "update questions set prompt='changed'",
      "delete from questions",
      "update exams set title='changed'",
    ])
      await assert.rejects(p.query(statement), { code: "55000" });
    await assert.rejects(call("teacher", 3), /already_approved/);
    assert.equal(
      (await p.query("select count(*)::int n from approved_rubrics")).rows[0].n,
      1,
    );
    const draft2 = "44444444-4444-4444-8444-444444444444";
    const rubric2 = [
      { ...rubric[0], questionId: "66666666-6666-4666-8666-666666666666" },
    ];
    await p.query(
      "insert into exam_drafts(id,owner_id,revision,data) values($1,'teacher',2,$2)",
      [
        draft2,
        JSON.stringify({
          ...data,
          rubric: rubric2,
          lifecycle: "ready_for_approval",
        }),
      ],
    );
    const competing = () =>
      p.query(
        "select approve_exam_draft($1::uuid,'teacher',2,$2,$3::jsonb,'h')",
        [
          draft2,
          crypto.randomUUID(),
          JSON.stringify({ ...payload, draftId: draft2, questions: rubric2 }),
        ],
      );
    const outcomes = await Promise.allSettled([competing(), competing()]);
    assert.equal(
      outcomes.find((x) => x.status === "rejected")?.reason.code,
      "40001",
    );
    assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(
      (
        await p.query(
          "select count(*)::int n from approved_rubrics where draft_id=$1",
          [draft2],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await p.close();
  }
});
