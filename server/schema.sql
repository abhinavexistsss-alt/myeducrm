-- EduCRM schema. Safe to run repeatedly.
-- Three database roles, none of which can log in. The server switches role inside each transaction.
--   educrm_app      : staff requests. Row-level security applies. Cannot read contact ciphertext at all.
--   educrm_gateway  : the communication broker. Can read one contact at a time, to dial or send.
--   educrm_system   : sign-in, device checks, intake. No access to contact ciphertext.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='educrm_app') THEN CREATE ROLE educrm_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='educrm_gateway') THEN CREATE ROLE educrm_gateway NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='educrm_system') THEN CREATE ROLE educrm_system NOLOGIN; END IF;
  EXECUTE format('GRANT educrm_app, educrm_gateway, educrm_system TO %I', current_user);
END $$;

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_sandbox boolean NOT NULL DEFAULT false,
  intake_key text NOT NULL UNIQUE,
  drill_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  team_id uuid REFERENCES teams ON DELETE SET NULL,
  email text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('counsellor','lead','manager')),
  password_hash text,
  active boolean NOT NULL DEFAULT true,
  accepting boolean NOT NULL DEFAULT true,
  capacity int NOT NULL DEFAULT 25,
  programmes text[] NOT NULL DEFAULT '{}',
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  UNIQUE (tenant_id, email)
);
CREATE TABLE IF NOT EXISTS networks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  label text NOT NULL,
  cidr cidr NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  label text NOT NULL,
  public_key jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  enrolled_by uuid REFERENCES users ON DELETE SET NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz
);
CREATE TABLE IF NOT EXISTS enrolment_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  created_by uuid REFERENCES users ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS nonces (
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  nonce text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, nonce)
);
CREATE TABLE IF NOT EXISTS rate_counters (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits int NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket, window_start)
);
CREATE TABLE IF NOT EXISTS students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  team_id uuid REFERENCES teams ON DELETE SET NULL,
  owner_id uuid REFERENCES users ON DELETE SET NULL,
  name text NOT NULL,
  city text NOT NULL DEFAULT '',
  programme text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'web form',
  stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','counselling','applied','offered','enrolled','lost')),
  stage_since timestamptz NOT NULL DEFAULT now(),
  lost_reason text,
  profile jsonb NOT NULL DEFAULT '{}',
  allocation_reason text NOT NULL DEFAULT '',
  escalated boolean NOT NULL DEFAULT false,
  escalation_note text,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS students_owner ON students (tenant_id, owner_id, stage);
-- Identity data lives apart from operational data. Only the gateway role may read the ciphertext.
CREATE TABLE IF NOT EXISTS student_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('phone','email')),
  ciphertext text NOT NULL,
  blind_index text NOT NULL,
  masked text NOT NULL,
  UNIQUE (tenant_id, kind, blind_index)
);
CREATE INDEX IF NOT EXISTS contacts_student ON student_contacts (student_id);
CREATE TABLE IF NOT EXISTS interactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('call','whatsapp','sms','email','webchat','video','walkin','note')),
  direction text NOT NULL CHECK (direction IN ('in','out','internal')),
  body text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}',
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live','simulated')),
  external_id text,
  actor_id uuid REFERENCES users ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, external_id)
);
CREATE INDEX IF NOT EXISTS interactions_student ON interactions (student_id, at DESC);
-- A loop is something the institution owes a student: an unanswered question or a promised follow-up.
CREATE TABLE IF NOT EXISTS loops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('question','promise')),
  topic text NOT NULL DEFAULT 'other',
  text text NOT NULL,
  source_interaction_id uuid REFERENCES interactions ON DELETE SET NULL,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES users ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS loops_student ON loops (student_id, status);
CREATE INDEX IF NOT EXISTS loops_open ON loops (tenant_id, status, due_at);
-- Facts about a student, each tied to the words it came from.
CREATE TABLE IF NOT EXISTS facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  field text NOT NULL,
  value text NOT NULL,
  basis text NOT NULL CHECK (basis IN ('stated','inferred')),
  quote text,
  source_interaction_id uuid REFERENCES interactions ON DELETE SET NULL,
  approved_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facts_student ON facts (student_id);
CREATE TABLE IF NOT EXISTS answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  topic text NOT NULL,
  programme text NOT NULL DEFAULT '',
  title text NOT NULL,
  body text NOT NULL,
  approved_by uuid REFERENCES users ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_visitors (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Audit trail: each entry carries a keyed hash of itself and the entry before it.
CREATE TABLE IF NOT EXISTS audit_log (
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  seq bigint NOT NULL,
  at timestamptz NOT NULL,
  actor_id uuid,
  actor_name text NOT NULL,
  actor_role text NOT NULL,
  device_id uuid,
  ip text NOT NULL,
  action text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('allowed','blocked')),
  student_id uuid,
  detail jsonb NOT NULL DEFAULT '{}',
  prev_hash text NOT NULL,
  hash text NOT NULL,
  PRIMARY KEY (tenant_id, seq)
);
CREATE INDEX IF NOT EXISTS audit_student ON audit_log (tenant_id, student_id, seq DESC);
CREATE INDEX IF NOT EXISTS audit_actor ON audit_log (tenant_id, actor_id, action, at DESC);

-- The newest seal of each trail, itself sealed, so removing the last entries is noticed.
CREATE TABLE IF NOT EXISTS audit_heads (
  tenant_id uuid PRIMARY KEY REFERENCES tenants ON DELETE CASCADE,
  seq bigint NOT NULL,
  mac text NOT NULL
);
-- Added after the first security review.
ALTER TABLE chat_visitors ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE chat_visitors ADD COLUMN IF NOT EXISTS unverified boolean NOT NULL DEFAULT false;
ALTER TABLE interactions ADD COLUMN IF NOT EXISTS visitor_id uuid;
CREATE INDEX IF NOT EXISTS interactions_visitor ON interactions (visitor_id, at) WHERE visitor_id IS NOT NULL;
ALTER TABLE student_contacts ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS rules_off text[] NOT NULL DEFAULT '{}';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS swept_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_model text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS snoozed_until timestamptz;
-- A promise remembers when it was first due and how often it was moved. A trigger keeps this, so no route can forget it or hide it.
ALTER TABLE loops ADD COLUMN IF NOT EXISTS first_due timestamptz;
ALTER TABLE loops ADD COLUMN IF NOT EXISTS moves int NOT NULL DEFAULT 0;
ALTER TABLE loops ADD COLUMN IF NOT EXISTS tries int NOT NULL DEFAULT 0; -- moved because a real call was not answered
ALTER TABLE loops ADD COLUMN IF NOT EXISTS dropped boolean NOT NULL DEFAULT false; -- closed late, and nobody contacted the student
CREATE OR REPLACE FUNCTION loop_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.first_due := OLD.first_due; NEW.moves := OLD.moves; NEW.dropped := OLD.dropped;
  IF NEW.due_at > OLD.due_at THEN NEW.first_due := coalesce(OLD.first_due, OLD.due_at); NEW.moves := OLD.moves + 1; END IF;
  IF NEW.kind = 'promise' AND OLD.status = 'open' AND NEW.status = 'closed' AND (OLD.due_at < now() OR OLD.moves - OLD.tries > 1)
    THEN NEW.dropped := NOT EXISTS (SELECT 1 FROM interactions i WHERE i.student_id = OLD.student_id AND i.direction = 'out' AND i.at > now() - interval '1 day'); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS loop_moved ON loops;
CREATE TRIGGER loop_moved BEFORE UPDATE ON loops FOR EACH ROW EXECUTE FUNCTION loop_moved();
CREATE TABLE IF NOT EXISTS automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  key text NOT NULL,
  ref text NOT NULL,
  text text NOT NULL,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key, ref)
);
CREATE INDEX IF NOT EXISTS runs_recent ON automation_runs (tenant_id, at DESC);
CREATE TABLE IF NOT EXISTS student_docs (
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  doc text NOT NULL,
  marked_by uuid REFERENCES users ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, doc)
);


-- ---------- Institution, ownership and live work ----------
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS test_mode boolean NOT NULL DEFAULT false; -- messages are simulated and say so
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS activated_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS programmes text[] NOT NULL DEFAULT '{}';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stall jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS reply_minutes int NOT NULL DEFAULT 60;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS leads_approve boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS device_ai boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allocation_set boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS channels_set boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_test jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS auto_open boolean NOT NULL DEFAULT false; -- a test institution made by the server's owner: it tests its AI by itself and opens when the test passes
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_state jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_seen_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS serves_demo boolean NOT NULL DEFAULT false; -- its AI computer may also answer practice offices, which hold invented students only
ALTER TABLE teams ADD COLUMN IF NOT EXISTS programmes text[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_sealed text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_masked text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'browser' CHECK (kind IN ('browser','connector'));
ALTER TABLE enrolment_codes ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'browser' CHECK (kind IN ('browser','connector'));
ALTER TABLE students ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;
ALTER TABLE students ADD COLUMN IF NOT EXISTS changed_at timestamptz;
ALTER TABLE students ADD COLUMN IF NOT EXISTS changed_by uuid;
ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'done' CHECK (status IN ('done','failed'));

-- One-time codes that create an institution, and one-time invitations for its staff. Only hashes are kept.
CREATE TABLE IF NOT EXISTS setup_codes (code_hash text PRIMARY KEY, expires_at timestamptz NOT NULL, used_at timestamptz);
ALTER TABLE setup_codes ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES tenants ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  adds_device boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
-- Every owner a student ever had. Written by a trigger, so no route can move a student without a trace.
CREATE TABLE IF NOT EXISTS assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  from_name text, to_name text, by_name text NOT NULL, reason text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS assignments_student ON assignments (student_id, at);
-- What changed, without any words from the record. Open pages follow this list.
CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  kind text NOT NULL,
  actor_id uuid,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS events_new ON events (tenant_id, id DESC);
CREATE TABLE IF NOT EXISTS notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  kind text NOT NULL, text text NOT NULL, ref text,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), read_at timestamptz,
  UNIQUE (user_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS notices_mine ON notices (user_id, at DESC);
CREATE TABLE IF NOT EXISTS integrations (
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  provider text NOT NULL,
  account text, secret text, state_hash text, settings jsonb NOT NULL DEFAULT '{}', live boolean NOT NULL DEFAULT false,
  health_at timestamptz, health_ok boolean, error text, tested_at timestamptz, webhook_at timestamptz, last_in timestamptz, last_out timestamptz, synced_at timestamptz,
  PRIMARY KEY (tenant_id, provider)
);
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS via text; -- the service this institution chose
ALTER TABLE integrations ADD COLUMN IF NOT EXISTS keys text; -- its own credentials, sealed for this institution and channel
-- What a provider really said about one message or call.
CREATE TABLE IF NOT EXISTS deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  interaction_id uuid REFERENCES interactions ON DELETE CASCADE,
  actor_id uuid,
  provider text NOT NULL, account text, sent_to text NOT NULL DEFAULT '',
  refs text[] NOT NULL DEFAULT '{}', thread text,
  status text NOT NULL CHECK (status IN ('queued','unsure','accepted','sent','delivered','read','failed','simulated')),
  error text, seconds int, history jsonb NOT NULL DEFAULT '[]',
  at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deliveries_refs ON deliveries USING gin (refs);
CREATE INDEX IF NOT EXISTS deliveries_message ON deliveries (interaction_id);
-- Work for the institution's own AI computer. The text is sealed and is erased as soon as the answer is ready.
CREATE TABLE IF NOT EXISTS ai_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE CASCADE,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  task text NOT NULL, model text NOT NULL, work text, result text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  stage text NOT NULL DEFAULT 'queued', machine text, words int NOT NULL DEFAULT 0, done bigint NOT NULL DEFAULT 0, total bigint NOT NULL DEFAULT 0,
  error text, decided text, created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, touched_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
ALTER TABLE ai_jobs ADD COLUMN IF NOT EXISTS device_id uuid; -- the one computer that was given this work
CREATE INDEX IF NOT EXISTS ai_jobs_waiting ON ai_jobs (status, created_at);
CREATE INDEX IF NOT EXISTS ai_jobs_mine ON ai_jobs (tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION audit_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Whole demo workspaces may be expired by the owner; single entries may never change.
  IF TG_OP = 'DELETE' AND current_setting('app.purging_tenant', true) = OLD.tenant_id::text
     AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.id = OLD.tenant_id AND NOT t.is_sandbox) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
DROP TRIGGER IF EXISTS audit_guard ON audit_log;
CREATE TRIGGER audit_guard BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_is_append_only();

CREATE OR REPLACE FUNCTION app_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant', true),'')::uuid $$;
CREATE OR REPLACE FUNCTION app_user() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user', true),'')::uuid $$;
CREATE OR REPLACE FUNCTION app_team() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.team', true),'')::uuid $$;
CREATE OR REPLACE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.role', true),'') $$;


CREATE OR REPLACE FUNCTION leads_approve() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT coalesce((SELECT leads_approve FROM tenants WHERE id=app_tenant()), false) $$;
CREATE OR REPLACE FUNCTION quiet() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.quiet', true),'')='on' $$;
/* One owner, always a working counsellor of this institution, and the team always follows the owner. Whatever route is used. */
CREATE OR REPLACE FUNCTION student_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid; moved boolean := TG_OP='INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id;
BEGIN
  IF moved AND TG_OP='UPDATE' AND app_role()='counsellor' AND NOT (OLD.owner_id IS NULL AND NEW.owner_id=app_user()) THEN RAISE EXCEPTION 'a counsellor cannot change an owner' USING ERRCODE='42501'; END IF;
  -- A student who comes back after their counsellor left waits for a new one, and is counted as waiting.
  IF NOT moved AND NEW.owner_id IS NOT NULL AND OLD.stage IN ('enrolled','lost') AND NEW.stage NOT IN ('enrolled','lost') AND NOT EXISTS (SELECT 1 FROM users WHERE id=NEW.owner_id AND active) THEN
    NEW.owner_id := NULL; NEW.allocation_reason := 'Their last counsellor has left. Waiting for a new one.';
  END IF;
  IF moved AND NEW.owner_id IS NOT NULL THEN
    SELECT team_id INTO t FROM users WHERE id=NEW.owner_id AND tenant_id=NEW.tenant_id AND role='counsellor' AND active FOR SHARE; -- waits for an account that is being closed at this moment
    IF NOT FOUND THEN RAISE EXCEPTION 'the owner must be a working counsellor of this institution' USING ERRCODE='23514'; END IF;
    IF app_role()='lead' AND t IS DISTINCT FROM app_team() THEN RAISE EXCEPTION 'a team lead cannot move students out of the team' USING ERRCODE='42501'; END IF;
    NEW.team_id := t;
  END IF;
  IF TG_OP='UPDATE' THEN
    NEW.version := OLD.version; NEW.changed_at := OLD.changed_at; NEW.changed_by := OLD.changed_by;
    IF (NEW.owner_id,NEW.team_id,NEW.stage,NEW.lost_reason,NEW.programme,NEW.name,NEW.city,NEW.escalated,NEW.escalation_note) IS DISTINCT FROM (OLD.owner_id,OLD.team_id,OLD.stage,OLD.lost_reason,OLD.programme,OLD.name,OLD.city,OLD.escalated,OLD.escalation_note)
      THEN NEW.version := OLD.version+1; NEW.changed_at := now(); NEW.changed_by := app_user(); END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS student_guard ON students;
CREATE TRIGGER student_guard BEFORE INSERT OR UPDATE ON students FOR EACH ROW EXECUTE FUNCTION student_guard();
CREATE OR REPLACE FUNCTION student_log() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE me uuid := app_user(); who text := coalesce((SELECT name FROM users WHERE id=app_user()),'EduCRM'); was uuid := CASE WHEN TG_OP='UPDATE' THEN OLD.owner_id END; moved boolean; k text; told text;
BEGIN
  moved := NEW.owner_id IS DISTINCT FROM was;
  IF moved THEN
    INSERT INTO assignments (tenant_id,student_id,from_name,to_name,by_name,reason,at) VALUES (NEW.tenant_id,NEW.id,(SELECT name FROM users WHERE id=was),(SELECT name FROM users WHERE id=NEW.owner_id),who,NEW.allocation_reason,CASE WHEN TG_OP='INSERT' THEN NEW.created_at ELSE clock_timestamp() END);
  END IF;
  IF quiet() THEN RETURN NULL; END IF;
  IF moved AND NEW.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM me THEN INSERT INTO notices (tenant_id,user_id,student_id,kind,text) VALUES (NEW.tenant_id,NEW.owner_id,NEW.id,'assigned',format('%s is now your student. %s',NEW.name,NEW.allocation_reason)); END IF;
  IF moved AND was IS NOT NULL AND was IS DISTINCT FROM me THEN INSERT INTO notices (tenant_id,user_id,kind,text) VALUES (NEW.tenant_id,was,'moved',format('%s is no longer your student. %s',NEW.name,NEW.allocation_reason)); END IF;
  -- Only people who really received a notice are named here. Whoever made the change did not need one.
  told := concat_ws(' and ',(SELECT split_part(name,' ',1) FROM users WHERE id=NEW.owner_id AND active AND id IS DISTINCT FROM me),(SELECT split_part(name,' ',1) FROM users WHERE id=was AND active AND id IS DISTINCT FROM me));
  IF moved AND told<>'' THEN INSERT INTO automation_runs (tenant_id,key,ref,text,student_id) VALUES (NEW.tenant_id,'notify',gen_random_uuid()::text,format('Told %s that %s moved',told,NEW.name),NEW.id); END IF;
  IF NEW.escalated AND (TG_OP='INSERT' OR NOT OLD.escalated) THEN INSERT INTO notices (tenant_id,user_id,student_id,kind,text) SELECT NEW.tenant_id,id,NEW.id,'help',format('%s asks for help with %s: %s',who,NEW.name,NEW.escalation_note) FROM users WHERE tenant_id=NEW.tenant_id AND role='lead' AND team_id=NEW.team_id AND active AND id IS DISTINCT FROM me; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.escalated AND NOT NEW.escalated AND NEW.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM me AND NOT moved THEN INSERT INTO notices (tenant_id,user_id,student_id,kind,text) VALUES (NEW.tenant_id,NEW.owner_id,NEW.id,'solved',format('%s marked your request about %s as solved.',who,NEW.name)); END IF;
    IF NEW.version = OLD.version AND NEW.snoozed_until IS NOT DISTINCT FROM OLD.snoozed_until THEN RETURN NULL; END IF;
  END IF;
  k := CASE WHEN TG_OP='INSERT' THEN 'arrived' WHEN moved THEN 'owner' WHEN NEW.stage IS DISTINCT FROM OLD.stage THEN 'stage' WHEN NEW.escalated IS DISTINCT FROM OLD.escalated THEN 'help' ELSE 'details' END;
  INSERT INTO events (tenant_id,student_id,kind,actor_id) VALUES (NEW.tenant_id,NEW.id,k,me);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS student_log ON students;
CREATE TRIGGER student_log AFTER INSERT OR UPDATE ON students FOR EACH ROW EXECUTE FUNCTION student_log();
CREATE OR REPLACE FUNCTION work_log() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r record := CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
BEGIN
  IF quiet() OR r.student_id IS NULL OR NOT EXISTS (SELECT 1 FROM students WHERE id=r.student_id) THEN RETURN NULL; END IF;
  INSERT INTO events (tenant_id,student_id,kind,actor_id) VALUES (r.tenant_id,r.student_id,TG_ARGV[0],app_user()); RETURN NULL;
END $$;
DO $$ DECLARE x text[]; BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[['interactions','talk'],['loops','followup'],['facts','details'],['student_docs','papers'],['deliveries','delivery']] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS work_log ON %I', x[1]);
    EXECUTE format('CREATE TRIGGER work_log AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION work_log(%L)', x[1], x[2]);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION student_guard(), student_log(), work_log() FROM PUBLIC;

DO $$ DECLARE t text; p record; BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','teams','users','networks','devices','enrolment_codes','sessions','nonces','rate_counters','students','student_contacts','interactions','loops','facts','answers','chat_visitors','audit_log','audit_heads','automation_runs','student_docs','setup_codes','invites','assignments','events','notices','integrations','deliveries','ai_jobs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=t LOOP
      EXECUTE format('DROP POLICY %I ON %I', p.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, educrm_app, educrm_gateway, educrm_system', t);
  END LOOP;
END $$;
GRANT USAGE ON SCHEMA public TO educrm_app, educrm_gateway, educrm_system;

-- Staff role: record-level access decided by the database, not by the page.
CREATE POLICY app_students ON students TO educrm_app
  USING (tenant_id = app_tenant() AND (app_role()='manager' OR (app_role()='lead' AND (team_id = app_team() OR (team_id IS NULL AND owner_id IS NULL))) OR (app_role()='counsellor' AND owner_id = app_user())))
  WITH CHECK (tenant_id = app_tenant());
CREATE POLICY app_contacts ON student_contacts TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_interactions ON interactions TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)) WITH CHECK (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_loops ON loops TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)) WITH CHECK (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_facts ON facts TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)) WITH CHECK (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_answers_read ON answers FOR SELECT TO educrm_app USING (tenant_id = app_tenant());
CREATE POLICY app_answers_write ON answers FOR ALL TO educrm_app USING (tenant_id = app_tenant() AND (app_role()='manager' OR (app_role()='lead' AND leads_approve()))) WITH CHECK (tenant_id = app_tenant() AND (app_role()='manager' OR (app_role()='lead' AND leads_approve())));
CREATE POLICY app_assignments ON assignments FOR SELECT TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_events ON events FOR SELECT TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
-- A notice about a student disappears together with the right to see that student.
CREATE POLICY app_notices ON notices TO educrm_app USING (tenant_id = app_tenant() AND user_id = app_user() AND (student_id IS NULL OR EXISTS (SELECT 1 FROM students s WHERE s.id = student_id))) WITH CHECK (tenant_id = app_tenant() AND user_id = app_user());
CREATE POLICY app_deliveries ON deliveries TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)) WITH CHECK (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_users ON users FOR SELECT TO educrm_app USING (tenant_id = app_tenant());
CREATE POLICY app_users_write ON users FOR UPDATE TO educrm_app USING (tenant_id = app_tenant() AND (app_role()='manager' OR (app_role()='lead' AND team_id = app_team() AND role='counsellor')));
CREATE POLICY app_teams ON teams FOR SELECT TO educrm_app USING (tenant_id = app_tenant());
CREATE POLICY app_devices ON devices TO educrm_app USING (tenant_id = app_tenant() AND app_role()='manager') WITH CHECK (tenant_id = app_tenant() AND app_role()='manager');
CREATE POLICY app_networks ON networks TO educrm_app USING (tenant_id = app_tenant() AND app_role()='manager') WITH CHECK (tenant_id = app_tenant() AND app_role()='manager');
CREATE POLICY app_codes ON enrolment_codes TO educrm_app USING (tenant_id = app_tenant() AND app_role()='manager') WITH CHECK (tenant_id = app_tenant() AND app_role()='manager');
CREATE POLICY app_runs ON automation_runs FOR SELECT TO educrm_app USING (tenant_id = app_tenant() AND (app_role()='manager' OR EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)));
CREATE POLICY app_docs ON student_docs TO educrm_app USING (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)) WITH CHECK (tenant_id = app_tenant() AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
CREATE POLICY app_audit_read ON audit_log FOR SELECT TO educrm_app USING (tenant_id = app_tenant() AND app_role()='manager');

GRANT SELECT, INSERT ON students TO educrm_app;
GRANT UPDATE (team_id, owner_id, city, programme, stage, stage_since, lost_reason, profile, allocation_reason, escalated, escalation_note, last_outbound_at, snoozed_until) ON students TO educrm_app;
GRANT SELECT ON automation_runs TO educrm_app;
GRANT SELECT, INSERT, DELETE ON student_docs TO educrm_app;
GRANT SELECT (id, tenant_id, student_id, kind, masked) ON student_contacts TO educrm_app;
GRANT SELECT, INSERT ON interactions, facts TO educrm_app;
GRANT DELETE ON facts TO educrm_app;
GRANT SELECT, INSERT ON loops TO educrm_app;
GRANT UPDATE (status, closed_at, closed_by, due_at, tries) ON loops TO educrm_app;
GRANT SELECT, INSERT, UPDATE ON answers TO educrm_app;
GRANT SELECT (id, tenant_id, team_id, name, role, active, accepting, capacity, programmes) ON users TO educrm_app;
GRANT UPDATE (accepting, capacity) ON users TO educrm_app;
GRANT SELECT ON teams, assignments, events, deliveries, notices TO educrm_app;
GRANT UPDATE (read_at) ON notices TO educrm_app;
GRANT INSERT ON deliveries TO educrm_app;
GRANT SELECT (id, tenant_id, label, status, kind, enrolled_by, enrolled_at, last_seen_at) ON devices TO educrm_app;
GRANT UPDATE (status) ON devices TO educrm_app;
GRANT SELECT, INSERT, DELETE ON networks TO educrm_app;
GRANT INSERT ON enrolment_codes TO educrm_app;
GRANT SELECT ON audit_log TO educrm_app;

-- Broker role: reads one contact for one student, writes the resulting event.
CREATE POLICY gw_contacts ON student_contacts FOR SELECT TO educrm_gateway USING (tenant_id = app_tenant() AND student_id = nullif(current_setting('app.student', true),'')::uuid);
GRANT SELECT ON student_contacts TO educrm_gateway;

-- System role: sign-in, device checks, intake and audit writing.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','teams','users','networks','devices','enrolment_codes','sessions','nonces','rate_counters','students','student_contacts','interactions','loops','facts','answers','chat_visitors','audit_log','audit_heads','automation_runs','student_docs','setup_codes','invites','assignments','events','notices','integrations','deliveries','ai_jobs'] LOOP
    EXECUTE format('CREATE POLICY sys_all ON %I TO educrm_system USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON tenants, teams, users, networks, devices, enrolment_codes, students, interactions, loops, facts, answers TO educrm_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, nonces, rate_counters TO educrm_system;
GRANT DELETE ON networks TO educrm_system;
GRANT SELECT, INSERT ON chat_visitors, automation_runs, student_docs TO educrm_system;
GRANT INSERT ON student_contacts TO educrm_system;
GRANT SELECT (id, tenant_id, student_id, kind, blind_index, masked) ON student_contacts TO educrm_system;
GRANT SELECT, INSERT ON audit_log TO educrm_system;
GRANT SELECT, INSERT, UPDATE ON audit_heads TO educrm_system;
GRANT SELECT, INSERT, UPDATE ON setup_codes, invites, notices, integrations, deliveries, ai_jobs, events TO educrm_system;
GRANT SELECT ON assignments TO educrm_system;
GRANT DELETE ON ai_jobs, events, invites TO educrm_system;
GRANT USAGE ON SEQUENCE events_id_seq TO educrm_system;
