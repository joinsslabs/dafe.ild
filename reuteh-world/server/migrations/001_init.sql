CREATE TABLE users (
  id uuid PRIMARY KEY, name text NOT NULL, name_key text NOT NULL UNIQUE,
  pass_hash text NOT NULL, recovery_hash text NOT NULL, look jsonb NOT NULL DEFAULT '{}',
  is_admin boolean NOT NULL DEFAULT false, suspended_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON sessions (user_id);
CREATE TABLE worlds (
  id uuid PRIMARY KEY, name text NOT NULL, owner_id uuid NOT NULL REFERENCES users, seed integer NOT NULL, gen_version integer NOT NULL,
  mode text NOT NULL CHECK (mode IN ('free','resource')), protect_city boolean NOT NULL DEFAULT false, invite_code text UNIQUE,
  join_role text NOT NULL DEFAULT 'builder' CHECK (join_role IN ('builder','guest')),
  clock double precision NOT NULL DEFAULT 432, snapshot_event bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON worlds (owner_id);
CREATE TABLE world_members (
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','builder','guest','banned')), last_played timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (world_id, user_id));
CREATE INDEX ON world_members (user_id);
CREATE TABLE voxel_chunks (
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, chunk_key text NOT NULL, version integer NOT NULL DEFAULT 1, payload bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (world_id, chunk_key));
CREATE TABLE world_edit_events (
  id bigserial PRIMARY KEY, world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL, kind text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX ON world_edit_events (world_id, id);
CREATE INDEX ON world_edit_events (world_id, created_at);
CREATE TABLE world_objects ( -- NULL data = a generated object that was removed
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, id text NOT NULL, data jsonb, PRIMARY KEY (world_id, id));
CREATE TABLE player_states (
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, state jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (world_id, user_id));
CREATE TABLE currency_accounts (
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0), PRIMARY KEY (world_id, user_id));
CREATE TABLE inventory_items (
  world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, item text NOT NULL, qty integer NOT NULL CHECK (qty >= 0), PRIMARY KEY (world_id, user_id, item));
CREATE TABLE transactions ( -- append-only ledger
  id bigserial PRIMARY KEY, world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL, money integer NOT NULL, items jsonb NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON transactions (world_id, user_id, id);
CREATE FUNCTION ledger_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'transactions are immutable'; END $$;
CREATE TRIGGER transactions_no_update BEFORE UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION ledger_is_immutable();
CREATE TABLE vehicles (world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, id text NOT NULL, owner_id uuid, data jsonb NOT NULL, PRIMARY KEY (world_id, id));
CREATE TABLE designs (id text PRIMARY KEY, world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE, user_id uuid NOT NULL, data jsonb NOT NULL);
CREATE INDEX ON designs (world_id);
CREATE TABLE blueprints (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, name text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON blueprints (user_id);
CREATE TABLE player_blocks (user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, blocked_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, PRIMARY KEY (user_id, blocked_id));
CREATE TABLE moderation_reports (
  id bigserial PRIMARY KEY, world_id uuid, reporter_id uuid NOT NULL, target_id uuid NOT NULL, reason text NOT NULL, position jsonb, status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, actor_id uuid, action text NOT NULL, target text, detail jsonb, created_at timestamptz NOT NULL DEFAULT now());
