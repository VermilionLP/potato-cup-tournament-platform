import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bracketSettingsProblem, normalizeBracketSettings } from '../lib/bracket-settings.js';

test('the bracket settings are checked as at creation', () => {
  assert.equal(bracketSettingsProblem({ format: 'single_elim' }), '');
  assert.match(bracketSettingsProblem({ format: 'round_robin' }), /format must be one of/);
  assert.match(bracketSettingsProblem({ format: 'swiss', swiss_rounds: 99 }), /瑞士轮轮数/);
  assert.equal(bracketSettingsProblem({ format: 'swiss', swiss_rounds: null }), '');
  // Groups are added in 「管理小组」: only the qualifiers per group are set here.
  assert.equal(bracketSettingsProblem({ format: 'swiss', playoff_format: 'single_elim', advance_per_group: 5 }), '');
  assert.match(bracketSettingsProblem({ format: 'swiss', playoff_format: 'single_elim' }), /每组晋级人数/);
  assert.equal(bracketSettingsProblem({ format: 'double_elim', playoff_format: 'single_elim', advance_per_group: 2 }), '');
  assert.match(bracketSettingsProblem({ format: 'double_elim', playoff_format: 'single_elim', advance_per_group: 1 }), /至少晋级 2 人/);
});

test('stored values: options only where the format has them', () => {
  assert.deepEqual(normalizeBracketSettings({ format: 'double_elim' }), {
    format: 'double_elim', loser_advances: 0, grand_final_reset: true, swiss_rounds: null, playoff_format: null, swiss_group_size: null, advance_per_group: null, group_draft_enabled: false,
  });
  assert.equal(normalizeBracketSettings({ format: 'double_elim', grand_final_reset: false }).grand_final_reset, false);
  assert.equal(normalizeBracketSettings({ format: 'single_elim', loser_advances: 1 }).loser_advances, 1);
  // Switching away from a format drops its options.
  assert.equal(normalizeBracketSettings({ format: 'single_elim', grand_final_reset: true }).grand_final_reset, false);
  assert.equal(normalizeBracketSettings({ format: 'double_elim', loser_advances: 1 }).loser_advances, 0);
  assert.equal(normalizeBracketSettings({ format: 'single_elim', swiss_rounds: 5 }).swiss_rounds, null);
  assert.equal(normalizeBracketSettings({ format: 'swiss', swiss_rounds: 5 }).swiss_rounds, 5);
  assert.deepEqual(normalizeBracketSettings({ format: 'swiss', playoff_format: 'double_elim', swiss_group_size: 4, advance_per_group: 2 }), {
    format: 'swiss', loser_advances: 0, grand_final_reset: true, swiss_rounds: null, playoff_format: 'double_elim', swiss_group_size: null, advance_per_group: 2, group_draft_enabled: false,
  });
  // 选人仪式: two-stage only; always four groups, so no group size is stored.
  const drafted = normalizeBracketSettings({ format: 'swiss', playoff_format: 'single_elim', swiss_group_size: 4, advance_per_group: 2, group_draft_enabled: true });
  assert.equal(drafted.group_draft_enabled, true);
  assert.equal(drafted.swiss_group_size, null);
  assert.equal(normalizeBracketSettings({ format: 'swiss', group_draft_enabled: true }).group_draft_enabled, false);
  assert.equal(bracketSettingsProblem({ format: 'swiss', playoff_format: 'single_elim', advance_per_group: 2, group_draft_enabled: true }), '');
});
