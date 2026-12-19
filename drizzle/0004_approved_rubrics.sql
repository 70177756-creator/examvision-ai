CREATE TABLE IF NOT EXISTS approved_rubrics (
  exam_id text PRIMARY KEY REFERENCES exams(id) ON DELETE RESTRICT,
  series_id uuid NOT NULL,
  UNIQUE(series_id,version),
  draft_id uuid UNIQUE NOT NULL REFERENCES exam_drafts(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payload jsonb NOT NULL,
  digest text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS draft_version_slot ON exam_drafts ((data->>'seriesId'), (data->>'rubricVersion')) WHERE data ? 'seriesId' AND data->>'lifecycle' <> 'archived';

CREATE OR REPLACE FUNCTION protect_approved_rubric() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'immutable_approved_rubric' USING ERRCODE='55000';
END $$;
DROP TRIGGER IF EXISTS frozen_rubric ON approved_rubrics;
CREATE TRIGGER frozen_rubric BEFORE UPDATE OR DELETE ON approved_rubrics FOR EACH ROW EXECUTE FUNCTION protect_approved_rubric();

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
  VALUES(p_exam||':'||(q->>'questionId'),p_exam,n,q->>'questionType',q->>'questionText',(q->>'maxMarks')::double precision,jsonb_build_object('criteria',coalesce(r,'[]'::jsonb),'correctOption',q->'correctOption','acceptedBlanks',q->'acceptedAnswers','mcqOptions',opts,'markingIncrement',q->'increment','sourceNumber',jsonb_build_array(q->'sectionId',q->'questionNumber',q->'subQuestionNumber')),q->>'officialAnswer');
 END LOOP;
 INSERT INTO approved_rubrics(series_id,exam_id,draft_id,version,owner_id,payload,digest,approved_at)
 VALUES(series,p_exam,p_draft,v,p_owner,p_payload,p_digest,coalesce((p_payload->>'approvedAt')::timestamptz,now()));
 UPDATE exam_drafts SET revision=revision+1,updated_at=now(),data=jsonb_set(jsonb_set(d.data,'{lifecycle}','"approved"'),'{approvedExamId}',to_jsonb(p_exam)) WHERE id=p_draft AND revision=p_revision;
 RETURN jsonb_build_object('examId',p_exam,'version',v,'digest',p_digest);
END $$;

-- Keep the projections used by existing grading and administration in sync with the frozen version.
CREATE OR REPLACE FUNCTION protect_approved_projection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_id text; target_id text;
BEGIN
 IF TG_TABLE_NAME='exams' THEN
   previous_id := OLD.id;
 ELSE
   IF TG_OP <> 'INSERT' THEN previous_id := OLD.exam_id; END IF;
   IF TG_OP <> 'DELETE' THEN target_id := NEW.exam_id; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM approved_rubrics WHERE exam_id IN (previous_id,target_id)) THEN
   RAISE EXCEPTION 'immutable_approved_exam' USING ERRCODE='55000';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS frozen_exam ON exams;
CREATE TRIGGER frozen_exam BEFORE UPDATE OR DELETE ON exams FOR EACH ROW EXECUTE FUNCTION protect_approved_projection();
DROP TRIGGER IF EXISTS frozen_question ON questions;
CREATE TRIGGER frozen_question BEFORE INSERT OR UPDATE OR DELETE ON questions FOR EACH ROW EXECUTE FUNCTION protect_approved_projection();

-- Record the teacher and revision of each saved correction in the same transaction.
CREATE TABLE IF NOT EXISTS rubric_edit_history (
 draft_id uuid NOT NULL REFERENCES exam_drafts(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 teacher_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 saved_at timestamptz NOT NULL DEFAULT now(),
 corrections jsonb NOT NULL,
 PRIMARY KEY (draft_id,revision)
);
CREATE OR REPLACE FUNCTION record_rubric_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO rubric_edit_history(draft_id,revision,teacher_id,corrections)
 VALUES(NEW.id,NEW.revision,NEW.owner_id,jsonb_build_object(
   'rubric',NEW.data->'rubric','matches',NEW.data->'matches',
   'totalMarks',NEW.data->'details'->'totalMarks','reviewed',NEW.data->'reviewed'));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS rubric_edit ON exam_drafts;
CREATE TRIGGER rubric_edit AFTER UPDATE ON exam_drafts FOR EACH ROW
 WHEN (OLD.data->'editedAt' IS DISTINCT FROM NEW.data->'editedAt')
 EXECUTE FUNCTION record_rubric_edit();
