-- Run by the owner role. The application connects as trezo_app, which must already exist.
CREATE TYPE member_role AS ENUM ('ADMIN','PROPOSER','VIEWER');
CREATE TYPE treasury_status AS ENUM ('DRAFT','CONFIGURING','ACTIVE','UNSAFE_CONFIG','MISSING_ON_NETWORK');
CREATE TYPE setup_state AS ENUM ('BUILT','SUBMITTED','CONFIRMED','FAILED','STALE');
CREATE TYPE proposal_status AS ENUM ('PENDING','APPROVED','REJECTED','CANCELLED');
CREATE TYPE decision_kind AS ENUM ('APPROVE','REJECT');
CREATE TYPE envelope_state AS ENUM ('COLLECTING','READY','SUBMITTED','SUCCESSFUL','FAILED','STALE','VOID');

CREATE TABLE users (
  id uuid PRIMARY KEY,
  public_key text NOT NULL UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_challenges (
  id uuid PRIMARY KEY,
  public_key text NOT NULL,
  challenge_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role member_role NOT NULL,
  title text,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX memberships_active ON memberships(organization_id, user_id) WHERE removed_at IS NULL;

CREATE TABLE treasuries (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  account_id text NOT NULL,
  status treasury_status NOT NULL DEFAULT 'DRAFT',
  planned_threshold int,
  low_threshold int NOT NULL DEFAULT 0,
  med_threshold int NOT NULL DEFAULT 0,
  high_threshold int NOT NULL DEFAULT 0,
  sequence bigint NOT NULL DEFAULT 0,
  config_hash text,
  proposal_counter int NOT NULL DEFAULT 0,
  last_synced_ledger int NOT NULL DEFAULT 0,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Drafts may clash, so nobody can reserve an address they do not control.
CREATE UNIQUE INDEX treasuries_account ON treasuries(account_id)
  WHERE status IN ('ACTIVE','UNSAFE_CONFIG','MISSING_ON_NETWORK');

CREATE TABLE treasury_signers (
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  public_key text NOT NULL,
  planned_weight int,
  live_weight int NOT NULL DEFAULT 0,
  title text,
  key_verified_at timestamptz,
  PRIMARY KEY (treasury_id, public_key)
);

CREATE TABLE signer_snapshots (
  id uuid PRIMARY KEY,
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  ledger int NOT NULL,
  thresholds jsonb NOT NULL,
  signers jsonb NOT NULL,
  config_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE treasury_assets (
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  asset_code text NOT NULL,
  asset_issuer text NOT NULL DEFAULT '',
  balance_stroops bigint NOT NULL DEFAULT 0,
  authorized boolean NOT NULL DEFAULT true,
  PRIMARY KEY (treasury_id, asset_code, asset_issuer)
);

CREATE TABLE treasury_setups (
  id uuid PRIMARY KEY,
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  unsigned_xdr text NOT NULL,
  signed_xdr text,
  tx_hash text NOT NULL UNIQUE,
  sequence bigint NOT NULL,
  max_time bigint NOT NULL,
  state setup_state NOT NULL DEFAULT 'BUILT',
  ledger int,
  result_code text,
  dead_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX treasury_setups_live ON treasury_setups(treasury_id) WHERE state IN ('BUILT','SUBMITTED');

CREATE TABLE proposals (
  id uuid PRIMARY KEY,
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  reference text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  recipient text NOT NULL,
  asset_code text NOT NULL,
  asset_issuer text,
  amount_stroops bigint NOT NULL CHECK (amount_stroops > 0),
  purpose text NOT NULL,
  content_hash text NOT NULL,
  status proposal_status NOT NULL DEFAULT 'PENDING',
  threshold_at_creation int NOT NULL,
  snapshot_id uuid REFERENCES signer_snapshots(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  close_reason text,
  UNIQUE (treasury_id, reference),
  CHECK ((asset_issuer IS NULL) = (asset_code = 'XLM'))
);
CREATE INDEX proposals_list ON proposals(treasury_id, status, created_at DESC);

CREATE TABLE decisions (
  id uuid PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES proposals(id),
  signer_key text NOT NULL,
  decision decision_kind NOT NULL,
  reason text,
  weight_at_decision int NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, signer_key)
);

CREATE TABLE envelopes (
  id uuid PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES proposals(id),
  treasury_id uuid NOT NULL REFERENCES treasuries(id),
  attempt_no int NOT NULL,
  unsigned_xdr text NOT NULL,
  signed_xdr text,
  tx_hash text NOT NULL UNIQUE,
  sequence bigint NOT NULL,
  max_time bigint NOT NULL,
  state envelope_state NOT NULL DEFAULT 'COLLECTING',
  state_reason text,
  ledger int,
  ledger_successful boolean,
  result_code text,
  operation_codes text[],
  fee_charged bigint,
  outside_workflow boolean NOT NULL DEFAULT false,
  last_sent_at timestamptz,
  dead_seen_at timestamptz,
  dead_confirmed_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, attempt_no)
);
-- One signing slot per treasury.
CREATE UNIQUE INDEX envelopes_slot ON envelopes(treasury_id) WHERE state IN ('COLLECTING','READY','SUBMITTED');
-- The main duplicate-payment guard: one live or landed envelope per proposal.
CREATE UNIQUE INDEX envelopes_one_per_proposal ON envelopes(proposal_id)
  WHERE state IN ('COLLECTING','READY','SUBMITTED','SUCCESSFUL','FAILED');
CREATE INDEX envelopes_due ON envelopes(next_check_at)
  WHERE state IN ('COLLECTING','READY','SUBMITTED') OR (state = 'VOID' AND dead_confirmed_at IS NULL AND ledger IS NULL);

CREATE TABLE signatures (
  id uuid PRIMARY KEY,
  envelope_id uuid NOT NULL REFERENCES envelopes(id),
  signer_key text NOT NULL,
  signature text,
  signature_digest text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  purged_at timestamptz,
  UNIQUE (envelope_id, signer_key)
);

CREATE TABLE submission_attempts (
  id uuid PRIMARY KEY,
  envelope_id uuid NOT NULL REFERENCES envelopes(id),
  requested_by uuid REFERENCES users(id),
  sent_at timestamptz NOT NULL DEFAULT now(),
  response_status text,
  response_code text
);

CREATE TABLE idempotency_keys (
  user_id uuid NOT NULL REFERENCES users(id),
  route text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, route, key)
);

CREATE TABLE audit_heads (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id),
  seq bigint NOT NULL,
  hash text NOT NULL
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  seq bigint NOT NULL,
  type text NOT NULL,
  actor_key text,
  source text NOT NULL CHECK (source IN ('APP','CHAIN')),
  treasury_id uuid,
  proposal_id uuid,
  envelope_id uuid,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  prev_hash text NOT NULL,
  hash text NOT NULL,
  UNIQUE (organization_id, seq)
);
CREATE INDEX audit_by_proposal ON audit_events(proposal_id, seq);

-- Guards --------------------------------------------------------------------
CREATE FUNCTION deny_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION deny_change();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION deny_change();

CREATE FUNCTION guard_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.treasury_id, NEW.reference, NEW.created_by, NEW.recipient, NEW.asset_code, NEW.amount_stroops, NEW.purpose, NEW.content_hash, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.treasury_id, OLD.reference, OLD.created_by, OLD.recipient, OLD.asset_code, OLD.amount_stroops, OLD.purpose, OLD.content_hash, OLD.created_at)
     OR NEW.asset_issuer IS DISTINCT FROM OLD.asset_issuer THEN
    RAISE EXCEPTION 'proposal facts cannot change';
  END IF;
  IF OLD.status IN ('REJECTED','CANCELLED') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'proposal status % is final', OLD.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER proposals_guard BEFORE UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION guard_proposal();

CREATE FUNCTION guard_envelope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.proposal_id, NEW.treasury_id, NEW.unsigned_xdr, NEW.tx_hash, NEW.sequence, NEW.max_time)
     IS DISTINCT FROM (OLD.id, OLD.proposal_id, OLD.treasury_id, OLD.unsigned_xdr, OLD.tx_hash, OLD.sequence, OLD.max_time) THEN
    RAISE EXCEPTION 'envelope identity cannot change';
  END IF;
  IF OLD.state IN ('SUCCESSFUL','FAILED','STALE','VOID') AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'envelope state % is final', OLD.state;
  END IF;
  IF OLD.state = 'SUBMITTED' AND NEW.state = 'VOID' THEN
    RAISE EXCEPTION 'a submitted envelope cannot be voided';
  END IF;
  IF NEW.state IN ('SUCCESSFUL','FAILED') AND (NEW.ledger IS NULL OR NEW.ledger_successful IS DISTINCT FROM (NEW.state = 'SUCCESSFUL')) THEN
    RAISE EXCEPTION 'envelope result needs a matching ledger record';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER envelopes_guard BEFORE UPDATE ON envelopes FOR EACH ROW EXECUTE FUNCTION guard_envelope();

-- An envelope may only be created for an approved proposal.
CREATE FUNCTION guard_envelope_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state <> 'COLLECTING' THEN RAISE EXCEPTION 'envelopes start as COLLECTING'; END IF;
  IF NOT EXISTS (SELECT 1 FROM proposals p WHERE p.id = NEW.proposal_id AND p.treasury_id = NEW.treasury_id AND p.status = 'APPROVED') THEN
    RAISE EXCEPTION 'proposal is not approved';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER envelopes_insert_guard BEFORE INSERT ON envelopes FOR EACH ROW EXECUTE FUNCTION guard_envelope_insert();

-- Least privilege for the application role ----------------------------------
GRANT USAGE ON SCHEMA public TO trezo_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO trezo_app;
REVOKE UPDATE ON audit_events FROM trezo_app;
GRANT DELETE ON auth_challenges, sessions, idempotency_keys, treasury_signers, treasury_assets TO trezo_app;
