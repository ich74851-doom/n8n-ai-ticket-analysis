import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Execute the same node as the offline sample runner with one fictional client.
const source = new URL('../src/code-nodes/score-risk-index.js', import.meta.url);
const run = new Function('$', '$input', readFileSync(source, 'utf8'));

function score(changes = {}, analysis = {}) {
  const stats = {
    currentTickets: 100, previousTickets: 100, recurringCategoryTickets: 0,
    highPriorityTickets: 0, openOlderThanAgingDays: 0, ...changes,
  };
  const text = typeof analysis === 'string' ? analysis : JSON.stringify(analysis);
  const clients = { all: () => [{ json: { stats } }] };
  const input = { all: () => [{ json: { content: [{ type: 'text', text }] } }] };
  return run(() => clients, input)[0].json;
}

const high = { severity: 'high' };
const cases = [
  ['volume', { currentTickets: 150 }, {}, 10, { currentTickets: 200 }, {}, 20],
  ['recurrence', { recurringCategoryTickets: 40 }, {}, 10, { recurringCategoryTickets: 100 }, {}, 25],
  ['severity', { highPriorityTickets: 50 }, {}, 10, { highPriorityTickets: 100 }, {}, 20],
  ['security', {}, { vulnerabilities: [high] }, 13, {}, { vulnerabilities: [high, high] }, 25],
  ['backlog', { openOlderThanAgingDays: 25 }, {}, 5, { openOlderThanAgingDays: 50 }, {}, 10],
];

for (const [name, stats, analysis, expected, maxStats, maxAnalysis, maximum] of cases) {
  test(name + ' contributes zero, partial and full weight in isolation', () => {
    assert.equal(score().riskIndex, 0);
    assert.equal(score(stats, analysis).riskIndex, expected);
    assert.equal(score(maxStats, maxAnalysis).riskIndex, maximum);
  });
}

test('all factors at maximum produce exactly 100', () => {
  const stats = { previousTickets: 0, recurringCategoryTickets: 100,
    highPriorityTickets: 100, openOlderThanAgingDays: 100 };
  assert.equal(score(stats, { vulnerabilities: [high, high, high] }).riskIndex, 100);
});

test('band transitions include the boundary itself', () => {
  for (const [base, findings, below, at, threshold] of [
    [{}, [], 'Low', 'Moderate', 25],
    [{}, [high, high], 'Moderate', 'Elevated', 50],
    [{ highPriorityTickets: 100, openOlderThanAgingDays: 25 }, [high, high], 'Elevated', 'High', 75],
  ]) {
    for (const [tickets, band, value] of [[96, below, threshold - 1], [100, at, threshold]]) {
      const result = score({ ...base, recurringCategoryTickets: tickets }, { vulnerabilities: findings });
      assert.equal(result.riskIndex, value);
      assert.equal(result.riskBand, band);
    }
  }
});

test('zero previous tickets use a denominator of one', () => {
  assert.equal(score({ previousTickets: 0, currentTickets: 1 }).riskIndex, 0);
  assert.equal(score({ previousTickets: 0, currentTickets: 2 }).riskIndex, 20);
});

test('missing fields, invalid counts and unknown severities add no points', () => {
  assert.equal(score({}, { recurring_issues: [{ ticket_count: 'unknown' }] }).riskIndex, 0);
  assert.equal(score({}, { vulnerabilities: [{}, { severity: '?' }] }).riskIndex, 0);
  assert.equal(score({}, { recurring_issues: [{ ticket_count: 20 }] }).riskIndex, 5);
});

test('invalid JSON retains deterministic scores and reports the parse failure', () => {
  const result = score({ highPriorityTickets: 50 }, '{');
  assert.equal(result.riskIndex, 10);
  assert.equal(result.analysis, null);
  assert.match(result.parseError, /JSON/);
});
