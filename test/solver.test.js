import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readYamlFile } from '../src/graph.js';
import { reachable, solve } from '../src/solver.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const graph = readYamlFile(fixture('graph.yaml'), 'graph');
const wallet = readYamlFile(fixture('balances.yaml'), 'wallet').balances;
const NO_BONUS = '2026-03-01';

const sources = (o) => o.legs.map((l) => l.source);

test('lists balance alone and single transfers, ranked by points debited then speed', () => {
  const r = solve({ graph, balances: wallet, program: 'air_x', points: 4000, asOf: NO_BONUS });
  assert.deepEqual(r.options.map(sources), [['air_x'], ['bank_a'], ['bank_b']]);
  assert.deepEqual(r.options.map((o) => o.total_debited), [4000, 4000, 5334]);
  assert.equal(r.options[0].transfer_time, 'none (existing balance)');
  assert.equal(r.options[1].transfer_time, 'instant');
  assert.equal(r.options[2].transfer_time, 'unknown');
  assert.equal(r.options[2].legs[0].received, 4000);
  assert.equal(r.options[2].legs[0].ratio, '4:3');
  assert.equal(r.shortfall, null);
});

test('splits: balance + transfer and two currencies, only minimal sets, in rank order', () => {
  const r = solve({ graph, balances: wallet, program: 'air_x', points: 33000, asOf: NO_BONUS });
  assert.deepEqual(r.options.map(sources), [
    ['air_x', 'bank_a'],
    ['bank_a', 'bank_b'],
    ['air_x', 'bank_b'],
  ]);
  const [balA, ab, balB] = r.options;
  assert.deepEqual(balA.legs.map((l) => [l.debit, l.received]), [[5000, 5000], [28000, 28000]]);
  assert.equal(balA.total_debited, 33000);
  assert.deepEqual(ab.legs.map((l) => [l.debit, l.received]), [[30000, 30000], [4000, 3000]]);
  assert.equal(ab.total_debited, 34000);
  assert.deepEqual(balB.legs.map((l) => [l.debit, l.received]), [[5000, 5000], [37334, 28000]]);
  for (const o of r.options) assert.equal(o.legs.length, 2, 'no redundant three-source superset');
});

test('leftover covers every wallet entry and the target program', () => {
  const r = solve({ graph, balances: wallet, program: 'air_x', points: 33000, asOf: NO_BONUS });
  assert.deepEqual(r.options[0].leftover, { bank_a: 2000, bank_b: 40000, bank_c: 50000, air_x: 0 });
  assert.deepEqual(r.options[1].leftover, { bank_a: 0, bank_b: 36000, bank_c: 50000, air_x: 5000 });
});

test('active bonus is applied and reported', () => {
  const r = solve({ graph, balances: { bank_a: 30000 }, program: 'air_x', points: 13000, asOf: '2026-01-20' });
  const [leg] = r.options[0].legs;
  assert.deepEqual([leg.debit, leg.received], [10000, 13000]);
  assert.deepEqual(leg.bonus, { multiplier: 1.3, ends: '2026-01-31' });
});

test('highest active bonus wins; increment rounding creates overshoot', () => {
  const r = solve({ graph, balances: { bank_a: 30000 }, program: 'air_x', points: 13000, asOf: '2026-02-10' });
  const o = r.options[0];
  assert.equal(o.legs[0].bonus.multiplier, 1.2);
  assert.deepEqual([o.legs[0].debit, o.legs[0].received, o.overshoot], [11000, 13200, 200]);
  assert.equal(o.leftover.air_x, 200);
});

test('bonus is ignored the day after it ends and before it starts', () => {
  for (const asOf of ['2026-02-16', '2025-12-31']) {
    const r = solve({ graph, balances: { bank_a: 30000 }, program: 'air_x', points: 13000, asOf });
    assert.equal(r.options[0].legs[0].bonus, null, asOf);
    assert.equal(r.options[0].legs[0].debit, 13000, asOf);
  }
});

test('transfer minimum applies and the surplus is reported', () => {
  const r = solve({ graph, balances: { bank_b: 40000 }, program: 'air_y', points: 300, fees: 5.6, asOf: NO_BONUS });
  const o = r.options[0];
  assert.deepEqual([o.legs[0].debit, o.legs[0].received, o.overshoot], [1000, 500, 200]);
  assert.equal(o.transfer_time, '2 business days');
  assert.equal(o.cash_fees, 5.6);
});

test('unverified edges are excluded by default and included with the flag', () => {
  const balances = { bank_c: 50000 };
  const off = solve({ graph, balances, program: 'air_x', points: 1000, asOf: NO_BONUS });
  assert.deepEqual(off.options, []);
  const on = solve({ graph, balances, program: 'air_x', points: 1000, asOf: NO_BONUS, includeUnverified: true });
  assert.deepEqual(on.options.map(sources), [['bank_c']]);
  assert.equal(on.options[0].legs[0].verified, false);
  const noRatio = solve({ graph, balances, program: 'air_y', points: 1000, asOf: NO_BONUS, includeUnverified: true });
  assert.deepEqual(noRatio.options, [], 'an edge without a ratio is never usable');
});

test('insufficient balance returns a shortfall, not an error', () => {
  const r = solve({ graph, balances: wallet, program: 'air_x', points: 100000, asOf: NO_BONUS });
  assert.deepEqual(r.options, []);
  assert.deepEqual(r.shortfall, { best_achievable: 65000, missing: 35000 });
});

test('unknown program lists the valid ids', () => {
  assert.throws(
    () => solve({ graph, balances: wallet, program: 'air_q', points: 1, asOf: NO_BONUS }),
    /unknown program id: air_q\. Valid ids: air_direct, air_x, air_y, hotel_z/,
  );
});

test('rejects non-positive points and negative fees', () => {
  assert.throws(() => solve({ graph, balances: wallet, program: 'air_x', points: 0, asOf: NO_BONUS }), /points/);
  assert.throws(() => solve({ graph, balances: wallet, program: 'air_x', points: 10, fees: -1, asOf: NO_BONUS }), /fees/);
});

test('reachable gives per-program maxima sorted by points', () => {
  const r = reachable({ graph, balances: wallet, asOf: NO_BONUS });
  assert.deepEqual(r.programs.map((p) => [p.program, p.max_points]), [
    ['air_x', 65000],
    ['hotel_z', 60000],
    ['air_y', 20000],
  ]);
  const airX = r.programs[0];
  assert.deepEqual(airX.sources.map((s) => [s.source, s.received]), [['bank_a', 30000], ['bank_b', 30000], ['air_x', 5000]]);
  const withUnverified = reachable({ graph, balances: wallet, asOf: NO_BONUS, includeUnverified: true });
  assert.equal(withUnverified.programs.find((p) => p.program === 'air_x').max_points, 115000);
});

test('reachable applies bonuses and treats a balance below the minimum as 0', () => {
  const bonus = reachable({ graph, balances: { bank_a: 10500 }, asOf: '2026-01-20' });
  assert.equal(bonus.programs.find((p) => p.program === 'air_x').max_points, 13000);
  assert.deepEqual(reachable({ graph, balances: { bank_a: 999 }, asOf: NO_BONUS }).programs, []);
  const r = reachable({ graph, balances: { bank_a: 999, air_x: 10 }, asOf: NO_BONUS });
  const airX = r.programs.find((p) => p.program === 'air_x');
  assert.equal(airX.max_points, 10);
  assert.equal(airX.sources.find((s) => s.source === 'bank_a').note, 'balance below the transfer minimum');
});

test('on a rate tie the program balance is used before transferring', () => {
  const r = solve({ graph, balances: { bank_a: 6000, air_x: 5000 }, program: 'air_x', points: 10000, asOf: NO_BONUS });
  assert.deepEqual(r.options[0].legs.map((l) => [l.source, l.debit]), [['air_x', 5000], ['bank_a', 5000]]);
  assert.deepEqual(r.options[0].leftover, { bank_a: 1000, air_x: 0 });
});

test('topping up the program balance is listed even when one transfer alone covers it', () => {
  const r = solve({ graph, balances: { bank_a: 30000, air_x: 5000 }, program: 'air_x', points: 20000, asOf: NO_BONUS });
  assert.deepEqual(r.options.map(sources), [['air_x', 'bank_a'], ['bank_a']]);
  assert.deepEqual(r.options[0].legs.map((l) => l.debit), [5000, 15000]);
  assert.equal(r.options[0].total_debited, r.options[1].total_debited);
  assert.deepEqual(r.options[1].leftover, { bank_a: 10000, air_x: 5000 });
});

test('a balance top-up uses the balance first even when the transfer rate beats 1:1', () => {
  const cases = [
    // 1:2 edge (bank_a -> hotel_z, increment 1000)
    { balances: { hotel_z: 1000, bank_a: 100000 }, program: 'hotel_z', points: 10000, asOf: NO_BONUS, transfer: [5000, 10000] },
    // 1:1 edge with an active 1.3x bonus
    { balances: { air_x: 1000, bank_a: 100000 }, program: 'air_x', points: 13000, asOf: '2026-01-20', transfer: [10000, 13000] },
  ];
  for (const c of cases) {
    const r = solve({ graph, balances: c.balances, program: c.program, points: c.points, asOf: c.asOf });
    for (const o of r.options) {
      for (const l of o.legs) assert.ok(l.debit > 0, `${c.program}: no zero-debit legs`);
    }
    const topUp = r.options.find((o) => o.legs.length === 2);
    assert.ok(topUp, `${c.program}: top-up option listed`);
    assert.deepEqual(
      topUp.legs.map((l) => [l.source, l.debit, l.received]),
      [[c.program, 1000, 1000], ['bank_a', ...c.transfer]],
      c.program,
    );
    assert.equal(topUp.overshoot, 1000, c.program);
    assert.equal(topUp.leftover.bank_a, 100000 - c.transfer[0], c.program);
  }
});
