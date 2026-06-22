-- Seed the FK roots the graph routes require (idempotent).
-- nodes / edges / crdt_ops all REFERENCE workspaces(id); workspace_members REFERENCES accounts(id).
-- Fixed UUIDs so the dev auth headers (x-account-id / x-workspace-id) are stable.

INSERT INTO accounts (id, email, display_name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'sudeep@fwinfotech.com', 'Sudeep')
  ON CONFLICT (id) DO NOTHING;

INSERT INTO workspaces (id, name) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Acme HQ'),      -- primary workspace
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Rival Corp')    -- second tenant (isolation tests)
  ON CONFLICT (id) DO NOTHING;

INSERT INTO workspace_members (workspace_id, account_id, role) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'org_owner')
  ON CONFLICT DO NOTHING;

SELECT 'accounts' AS t, count(*) FROM accounts
UNION ALL SELECT 'workspaces', count(*) FROM workspaces;
