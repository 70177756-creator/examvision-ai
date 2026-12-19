-- Additive Phase 4C migration. Keep approved choose-N policy available to
-- grading after upgrading from a database created with migration 0004.
BEGIN;

-- Existing projections are frozen. Temporarily allow this metadata-only
-- backfill from each immutable approved payload, then immediately restore the
-- trigger. The approved rubric history itself is never changed.
ALTER TABLE questions DISABLE TRIGGER frozen_question;
UPDATE questions q
SET rubric_criteria = q.rubric_criteria || jsonb_build_object(
  'optionalGroup', item->'optionalGroup',
  'optionalChoose', item->'choose'
)
FROM approved_rubrics ar
CROSS JOIN LATERAL jsonb_array_elements(ar.payload->'questions') AS item
WHERE q.exam_id=ar.exam_id
  AND q.id=ar.exam_id || ':' || (item->>'questionId')
  AND (q.rubric_criteria->>'optionalGroup' IS DISTINCT FROM item->>'optionalGroup'
       OR q.rubric_criteria->>'optionalChoose' IS DISTINCT FROM item->>'choose');
ALTER TABLE questions ENABLE TRIGGER frozen_question;

-- Refresh the approval projection writer for databases whose original 0004
-- has already run. Future approvals retain the same atomic SQL operation.
CREATE OR REPLACE FUNCTION approve_exam_draft(p_draft uuid,p_owner text,p_revision integer,p_exam text,p_payload jsonb,p_digest text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d exam_drafts%ROWTYPE; q jsonb; r jsonb; n integer:=0; v integer; series uuid; opts jsonb;
BEGIN
 SELECT * INTO d FROM exam_drafts WHERE id=p_draft AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'draft_not_found' USING ERRCODE='P0002'; END IF;
 IF d.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'draft_revision_conflict' USING ERRCODE='40001'; END IF;
 IF d.data->>'lifecycle'='approved' THEN RAISE EXCEPTION 'already_approved' USING ERRCODE='23505'; END IF;
 IF coalesce(d.data->>'lifecycle','') <> 'ready_for_approval' OR d.data->'rubric' IS DISTINCT FROM p_payload->'questions' OR coalesce(jsonb_array_length(d.data->'rubric'),0)=0 THEN RAISE EXCEPTION 'draft_not_ready' USING ERRCODE='40001'; END IF;
 v:=coalesce((d.data->>'rubricVersion')::integer,1);
 series:=coalesce((d.data->>'seriesId')::uuid,p_draft);
 INSERT INTO exams(id,title,subject,grade_level,term,total_marks,created_by)
 VALUES(p_exam,d.data->'details'->>'title',d.data->'details'->>'subject',coalesce(d.data->'details'->>'className','Current'),coalesce(d.data->'details'->>'instructions',''),(d.data->'details'->>'totalMarks')::double precision,p_owner);
 FOR q IN SELECT value FROM jsonb_array_elements(d.data->'rubric') LOOP
  n:=n+1;
  SELECT jsonb_agg(c || jsonb_build_object('weight',c->'marks') ORDER BY pos) INTO r FROM jsonb_array_elements(q->'criteria') WITH ORDINALITY AS t(c,pos);
  SELECT jsonb_object_agg(chr(64+pos::integer),opt) INTO opts FROM jsonb_array_elements(q->'options') WITH ORDINALITY AS t(opt,pos);
  INSERT INTO questions(id,exam_id,question_number,type,prompt,max_marks,rubric_criteria,reference_answer)
  VALUES(p_exam||':'||(q->>'questionId'),p_exam,n,q->>'questionType',q->>'questionText',(q->>'maxMarks')::double precision,jsonb_build_object('criteria',coalesce(r,'[]'::jsonb),'correctOption',q->'correctOption','acceptedBlanks',q->'acceptedAnswers','mcqOptions',opts,'markingIncrement',q->'increment','sourceNumber',jsonb_build_array(q->'sectionId',q->'questionNumber',q->'subQuestionNumber'),'optionalGroup',q->'optionalGroup','optionalChoose',q->'choose'),q->>'officialAnswer');
 END LOOP;
 INSERT INTO approved_rubrics(series_id,exam_id,draft_id,version,owner_id,payload,digest,approved_at)
 VALUES(series,p_exam,p_draft,v,p_owner,p_payload,p_digest,coalesce((p_payload->>'approvedAt')::timestamptz,now()));
 UPDATE exam_drafts SET revision=revision+1,updated_at=now(),data=jsonb_set(jsonb_set(d.data,'{lifecycle}','"approved"'),'{approvedExamId}',to_jsonb(p_exam)) WHERE id=p_draft AND revision=p_revision;
 RETURN jsonb_build_object('examId',p_exam,'version',v,'digest',p_digest);
END $$;

COMMIT;
