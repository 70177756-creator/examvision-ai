const test = require("node:test");
const assert = require("node:assert/strict");
const { mapAnswerSegments, combineConfirmedSegments } = require("../src/lib/answerMapping");
const questions = [
  { id: "a1", number: 1, sourceNumber: ["Section A", "1", "a"] },
  { id: "a1b", number: 1, sourceNumber: ["Section A", "1", "b"] },
  { id: "b1", number: 1, sourceNumber: ["Section B", "1"] },
];
test("maps exact section, question and sub-question independently of answer order", () => {
  const s = mapAnswerSegments(
    [
      { questionNumber: "1", subQuestionNumber: "b", sectionId: "Section A", text: "second" },
      { questionNumber: "1", subQuestionNumber: "a", sectionId: "Section A", text: "first" },
    ],
    questions,
    "page-1",
    1,
  );
  assert.deepEqual(
    s.map((x) => x.questionId),
    ["a1b", "a1"],
  );
  assert.ok(s.every((x) => x.mappingStatus === "mapped"));
});
test("repeated numbers without section and unnumbered answers stay ambiguous/unmapped", () => {
  const s = mapAnswerSegments(
    [{ questionNumber: "1", text: "maybe" }, { text: "unlabeled" }],
    questions,
    "p",
    2,
  );
  assert.equal(s[0].mappingStatus, "ambiguous");
  assert.deepEqual(s[0].candidateQuestionIds, ["a1", "a1b", "b1"]);
  assert.equal(s[1].mappingStatus, "unmapped");
});
test("explicit approved IDs, continuation page references and missing answers", () => {
  const s = mapAnswerSegments(
    [{ questionId: "a1", text: "part one", continuation: true }],
    questions,
    "p2",
    3,
  );
  assert.equal(s[0].pageId, "p2");
  assert.equal(s[0].continuation, true);
  assert.equal(combineConfirmedSegments(s).answers.a1, "part one");
  assert.equal(combineConfirmedSegments(s).unresolved.length, 0);
});
test("only teacher-confirmed mappings reach grading; uncertainty blocks publication", () => {
  const [s] = mapAnswerSegments(
    [{ questionId: "a1", text: "uncertain", uncertain: true }],
    questions,
    "p",
    1,
  );
  assert.equal(combineConfirmedSegments([s]).unresolved.length, 1);
  assert.deepEqual(combineConfirmedSegments([{ ...s, uncertain: false }]).answers, { a1: "uncertain" });
});

test("page-scoped IDs, unreadable blockers and exact source numbers", () => {
  const qs = [{ number: 1, id: "wrong", sourceNumber: [null, "11", null] }];
  const candidate = { questionNumber: "1", segmentId: "pending:0", unreadable: true };
  const [a, b] = ["first", "second"].map((p) => mapAnswerSegments([candidate], qs, p, 1)[0]);
  assert.equal(a.mappingStatus, "unmapped");
  assert.notEqual(a.segmentId, b.segmentId);
  assert.equal(combineConfirmedSegments([a]).unresolved.length, 1);
  assert.equal(combineConfirmedSegments([{ ...a, crossedOut: true }]).unresolved.length, 0);
});
