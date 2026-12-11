-- Approved content must be supplied separately. Installation never enables the gate.
CREATE TABLE account_terms_versions (
  version VARCHAR(64) PRIMARY KEY CHECK (length(btrim(version)) BETWEEN 1 AND 64),
  title VARCHAR(200) NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  content TEXT NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 100000),
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  approved_by_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  approved_at TIMESTAMPTZ NOT NULL,
  UNIQUE(version,content_sha256)
);
CREATE TABLE account_terms_policy (
  policy_id SMALLINT PRIMARY KEY CHECK (policy_id=1),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  current_version VARCHAR(64) REFERENCES account_terms_versions(version),
  grandfathered_through BIGINT NOT NULL DEFAULT 0 CHECK (grandfathered_through>=0),
  enforcement_started_at TIMESTAMPTZ,
  CHECK (NOT enabled OR current_version IS NOT NULL)
);
INSERT INTO account_terms_policy(policy_id) VALUES(1);
CREATE TABLE account_terms_acknowledgments (
  account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  terms_version VARCHAR(64) NOT NULL,
  content_sha256 TEXT NOT NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(account_id,terms_version),
  FOREIGN KEY(terms_version,content_sha256) REFERENCES account_terms_versions(version,content_sha256)
);

CREATE FUNCTION prepare_account_terms_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE account_id=NEW.approved_by_account_id
    AND role IN ('Admin','Librarian') AND account_status='Active') THEN
    RAISE EXCEPTION 'An active library administrator must approve terms' USING ERRCODE='42501';
  END IF;
  NEW.content_sha256=encode(sha256(convert_to(NEW.content,'UTF8')),'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER account_terms_version_prepare BEFORE INSERT ON account_terms_versions
  FOR EACH ROW EXECUTE FUNCTION prepare_account_terms_version();

CREATE FUNCTION freeze_account_terms_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Terms versions and acknowledgments are immutable; publish a new version' USING ERRCODE='23514';
END $$;
CREATE TRIGGER account_terms_versions_immutable BEFORE UPDATE OR DELETE ON account_terms_versions
  FOR EACH ROW EXECUTE FUNCTION freeze_account_terms_history();
CREATE TRIGGER account_terms_acknowledgments_immutable BEFORE UPDATE OR DELETE ON account_terms_acknowledgments
  FOR EACH ROW EXECUTE FUNCTION freeze_account_terms_history();

CREATE FUNCTION guard_account_terms_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Disable the terms policy instead of deleting it' USING ERRCODE='23514';
  END IF;
  IF OLD.enforcement_started_at IS NOT NULL AND
    (NEW.grandfathered_through IS DISTINCT FROM OLD.grandfathered_through OR
     NEW.enforcement_started_at IS DISTINCT FROM OLD.enforcement_started_at) THEN
    RAISE EXCEPTION 'The original terms rollout cohort must be preserved' USING ERRCODE='23514';
  END IF;
  IF OLD.enforcement_started_at IS NULL AND NOT NEW.enabled AND
    (NEW.enforcement_started_at IS NOT NULL OR NEW.grandfathered_through<>OLD.grandfathered_through) THEN
    RAISE EXCEPTION 'The rollout cohort is captured only when first enabling terms' USING ERRCODE='23514';
  END IF;
  IF NEW.enabled AND OLD.enforcement_started_at IS NULL THEN
    -- Serialize first enablement with account creation; every already activated account is exempt.
    LOCK TABLE public.accounts IN SHARE MODE;
    SELECT COALESCE(MAX(account_id),0) INTO NEW.grandfathered_through FROM public.accounts;
    NEW.enforcement_started_at=clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER account_terms_policy_rollout BEFORE UPDATE OR DELETE ON account_terms_policy
  FOR EACH ROW EXECUTE FUNCTION guard_account_terms_policy();

ALTER TABLE account_terms_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_terms_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_terms_acknowledgments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_terms_versions,account_terms_policy,account_terms_acknowledgments FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION prepare_account_terms_version(),freeze_account_terms_history(),guard_account_terms_policy() FROM PUBLIC,anon,authenticated;
