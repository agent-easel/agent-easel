-- Condition rules become checks: a rule holds how its checks join and the checks themselves,
-- instead of only the arrival it applies from. The rule table of every Flow revision, including
-- those Runs captured, is rebuilt under its immutability guard. Each stored rule keeps its id, order
-- and name, and "from arrival N onward" becomes its one check, an arrival number of at least N, so
-- every Condition routes exactly as before.
DROP TRIGGER immutable_flow_revision_condition_rule_update
-- statement-breakpoint
DROP TRIGGER immutable_flow_revision_condition_rule_delete
-- statement-breakpoint
PRAGMA defer_foreign_keys=ON
-- statement-breakpoint
CREATE TABLE flow_revision_condition_rules_with_checks (
  flow_revision_id TEXT NOT NULL,
  block_id TEXT NOT NULL,
  rule_id TEXT NOT NULL CHECK (rule_id <> 'otherwise'),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  name TEXT NOT NULL,
  -- Whether every check or at least one of them must hold.
  match TEXT NOT NULL CHECK (match IN ('all', 'any')),
  -- The rule's checks in order as a JSON array; readiness owns whether they are complete.
  checks_json TEXT NOT NULL CHECK (json_valid(checks_json) AND json_type(checks_json) = 'array'),
  PRIMARY KEY (flow_revision_id, block_id, rule_id),
  UNIQUE (flow_revision_id, block_id, ordinal),
  FOREIGN KEY (flow_revision_id, block_id) REFERENCES flow_revision_blocks(flow_revision_id, block_id)
)
-- statement-breakpoint
INSERT INTO flow_revision_condition_rules_with_checks (flow_revision_id, block_id, rule_id, ordinal, name, match, checks_json)
SELECT flow_revision_id, block_id, rule_id, ordinal, name, 'all',
  json_array(json_object('kind', 'arrival', 'operator', 'at-least', 'number', from_arrival))
FROM flow_revision_condition_rules ORDER BY rowid
-- statement-breakpoint
DROP TABLE flow_revision_condition_rules
-- statement-breakpoint
ALTER TABLE flow_revision_condition_rules_with_checks RENAME TO flow_revision_condition_rules
-- statement-breakpoint
CREATE TRIGGER immutable_flow_revision_condition_rule_update BEFORE UPDATE ON flow_revision_condition_rules BEGIN SELECT RAISE(ABORT, 'Flow revisions are immutable'); END
-- statement-breakpoint
CREATE TRIGGER immutable_flow_revision_condition_rule_delete BEFORE DELETE ON flow_revision_condition_rules BEGIN SELECT RAISE(ABORT, 'Flow revisions are immutable'); END
-- statement-breakpoint
PRAGMA defer_foreign_keys=OFF
