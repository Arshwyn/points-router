import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeBonus, makeTransfer } from '../src/transfer.js';

const edge = (over = {}) => ({ ratio: { from: 1, to: 1 }, ...over });
const bonuses = [
  { multiplier: 1.3, starts: '2026-01-01', ends: '2026-01-31' },
  { multiplier: 1.2, starts: '2026-01-15', ends: '2026-02-15' },
];

test('1:1 ratio, no rules', () => {
  const t = makeTransfer(edge(), {}, '2026-03-01');
  assert.equal(t.received(12345), 12345);
  assert.equal(t.debitFor(12345), 12345);
});

test('2:1 ratio rounds received points down', () => {
  const t = makeTransfer(edge({ ratio: { from: 2, to: 1 } }), {}, '2026-03-01');
  assert.equal(t.received(1001), 500);
  assert.equal(t.debitFor(500), 1000);
  assert.equal(t.debitFor(501), 1002);
});

test('4:3 ratio (2:1.5) floors and inverts exactly', () => {
  const t = makeTransfer(edge({ ratio: { from: 4, to: 3 } }), {}, '2026-03-01');
  assert.equal(t.received(1000), 750);
  assert.equal(t.received(1001), 750);
  assert.equal(t.debitFor(750), 1000);
  assert.equal(t.debitFor(751), 1002);
});

test('1:2 ratio doubles', () => {
  const t = makeTransfer(edge({ ratio: { from: 1, to: 2 } }), {}, '2026-03-01');
  assert.equal(t.received(1000), 2000);
  assert.equal(t.debitFor(2001), 1001);
});

test('bonus active from starts through ends inclusive, highest wins', () => {
  const e = edge({ bonuses });
  assert.equal(activeBonus(e, '2025-12-31'), null);
  assert.equal(activeBonus(e, '2026-01-01').multiplier, 1.3);
  assert.equal(activeBonus(e, '2026-01-20').multiplier, 1.3);
  assert.equal(activeBonus(e, '2026-01-31').multiplier, 1.3);
  assert.equal(activeBonus(e, '2026-02-01').multiplier, 1.2);
  assert.equal(activeBonus(e, '2026-02-15').multiplier, 1.2);
  assert.equal(activeBonus(e, '2026-02-16'), null);
});

test('bonus without starts is active until it ends', () => {
  const e = edge({ bonuses: [{ multiplier: 1.25, ends: '2026-05-01' }] });
  assert.equal(activeBonus(e, '2020-01-01').multiplier, 1.25);
  assert.equal(activeBonus(e, '2026-05-02'), null);
});

test('bonus applies to received points and to the inverse', () => {
  const t = makeTransfer(edge({ bonuses }), {}, '2026-01-10');
  assert.equal(t.bonus.multiplier, 1.3);
  assert.equal(t.received(10000), 13000);
  assert.equal(t.debitFor(13000), 10000);
  assert.equal(t.debitFor(13001), 10001);
});

test('multipliers like 1.15 do not lose a point to float error', () => {
  const t = makeTransfer(edge({ bonuses: [{ multiplier: 1.15, ends: '2030-01-01' }] }), {}, '2026-01-01');
  assert.equal(t.received(1000), 1150);
  assert.equal(t.received(20000), 23000);
  assert.equal(t.debitFor(23000), 20000);
});

test('increment and minimum: debit rounds up, max rounds down', () => {
  const t = makeTransfer(edge(), { min_transfer: 1000, increment: 1000 }, '2026-01-01');
  assert.equal(t.debitFor(1), 1000);
  assert.equal(t.debitFor(2500), 3000);
  assert.equal(t.maxDebit(2999), 2000);
  assert.equal(t.maxDebit(999), 0);
});

test('minimum without increment', () => {
  const t = makeTransfer(edge({ ratio: { from: 4, to: 3 } }), { min_transfer: 1000 }, '2026-01-01');
  assert.equal(t.debitFor(300), 1000);
  assert.equal(t.debitFor(900), 1200);
  assert.equal(t.maxDebit(1234), 1234);
  assert.equal(t.maxDebit(999), 0);
});

test('edge rules override the currency rules', () => {
  const t = makeTransfer(edge({ min_transfer: 500, increment: 500 }), { min_transfer: 1000, increment: 1000 }, '2026-01-01');
  assert.equal(t.debitFor(600), 1000);
  assert.equal(t.debitFor(100), 500);
  assert.equal(t.maxDebit(750), 500);
});
