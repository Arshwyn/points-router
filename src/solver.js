import { DataError } from './graph.js';
import { makeTransfer, MULT_SCALE } from './transfer.js';

export const MAX_SOURCES = 16;

const BALANCE = 'balance';
const TRANSFER = 'transfer';

function programById(graph, id) {
  const program = graph.programs.find((p) => p.id === id);
  if (!program) {
    const valid = graph.programs.map((p) => p.id).sort().join(', ');
    throw new DataError(`unknown program id: ${id}. Valid ids: ${valid}`);
  }
  return program;
}

const usableEdge = (edge, includeUnverified) => Boolean(edge.ratio) && (edge.verified || includeUnverified);

// Funding sources for one program: its own balance plus every usable inbound edge
// from a currency that holds enough points for at least one transfer.
function fundingSources({ graph, balances, programId, asOf, includeUnverified }) {
  const sources = [];
  const own = balances[programId] ?? 0;
  if (own > 0) {
    sources.push({
      kind: BALANCE,
      id: programId,
      balance: own,
      rate: 1,
      maxDebit: own,
      maxReceived: own,
      debitFor: (n) => Math.max(0, n),
      received: (d) => d,
    });
  }
  for (const edge of graph.partners) {
    if (edge.to !== programId || !usableEdge(edge, includeUnverified)) continue;
    const balance = balances[edge.from] ?? 0;
    const currency = graph.currencies.find((c) => c.id === edge.from);
    const t = makeTransfer(edge, currency, asOf);
    const maxDebit = t.maxDebit(balance);
    sources.push({
      kind: TRANSFER,
      id: edge.from,
      edge,
      balance,
      rate: (edge.ratio.to * Math.round((t.bonus ? t.bonus.multiplier : 1) * MULT_SCALE)) / (edge.ratio.from * MULT_SCALE),
      transfer: t,
      maxDebit,
      maxReceived: t.received(maxDebit),
      debitFor: t.debitFor,
      received: t.received,
    });
  }
  return sources;
}

// Best effective rate first, ties broken by id so output is deterministic.
const byRate = (a, b) => b.rate - a.rate || a.id.localeCompare(b.id);

// The program's own balance goes first whenever it is in the set (it can only be
// spent there), then transfers by best rate. No leg takes more than is still
// needed, and a leg that would debit nothing is dropped.
function allocate(set, points) {
  const balance = set.filter((s) => s.kind === BALANCE);
  const ordered = [...balance, ...set.filter((s) => s.kind !== BALANCE).sort(byRate)];
  let remaining = points;
  const legs = [];
  for (const s of ordered) {
    if (remaining <= 0) break;
    const debit = Math.min(s.maxDebit, s.debitFor(remaining));
    if (debit <= 0) continue;
    const received = s.received(debit);
    remaining -= received;
    legs.push({ source: s, debit, received });
  }
  return legs;
}

const TIME_RANK = { none: 0, instant: 1, known: 2, unknown: 3 };

function timeSummary(legs) {
  const times = legs.filter((l) => l.type === TRANSFER).map((l) => l.transfer_time);
  if (times.length === 0) return { label: 'none (existing balance)', rank: TIME_RANK.none };
  if (times.some((t) => t === null)) return { label: 'unknown', rank: TIME_RANK.unknown };
  const unique = [...new Set(times)];
  if (unique.every((t) => t.toLowerCase() === 'instant')) return { label: 'instant', rank: TIME_RANK.instant };
  return { label: unique.join(' / '), rank: TIME_RANK.known };
}

function describeLeg({ source, debit, received }, program) {
  if (source.kind === BALANCE) {
    return { type: BALANCE, source: source.id, debit, received, ratio: '1:1', bonus: null, transfer_time: null };
  }
  const { edge, transfer } = source;
  return {
    type: TRANSFER,
    source: source.id,
    to: program.id,
    debit,
    received,
    ratio: `${edge.ratio.from}:${edge.ratio.to}`,
    bonus: transfer.bonus ? { multiplier: transfer.bonus.multiplier, ends: transfer.bonus.ends } : null,
    transfer_time: edge.transfer_time ?? null,
    verified: edge.verified,
    min_transfer: transfer.min,
    increment: transfer.increment,
  };
}

// Every set of transfer sources (including none), each with and without the
// program's own balance when there is one.
function* candidateSets(sources) {
  const balance = sources.find((s) => s.kind === BALANCE);
  const transfers = sources.filter((s) => s.kind !== BALANCE);
  const n = transfers.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    const picked = transfers.filter((_, i) => mask & (1 << i));
    if (picked.length) yield picked;
    if (balance) yield [balance, ...picked];
  }
}

const covers = (set, points) => set.reduce((sum, s) => sum + s.maxReceived, 0) >= points;

export function solve({ graph, balances, program: programId, points, fees = null, asOf, includeUnverified = false }) {
  const program = programById(graph, programId);
  if (!Number.isInteger(points) || points <= 0) throw new DataError('points must be a whole number > 0');
  if (fees !== null && (typeof fees !== 'number' || !Number.isFinite(fees) || fees < 0)) {
    throw new DataError('fees must be a number >= 0');
  }

  const sources = fundingSources({ graph, balances, programId, asOf, includeUnverified }).filter((s) => s.maxReceived > 0);
  if (sources.filter((s) => s.kind !== BALANCE).length > MAX_SOURCES) {
    throw new DataError(`more than ${MAX_SOURCES} transfer sources; not supported`);
  }

  const options = [];
  for (const set of candidateSets(sources)) {
    if (!covers(set, points)) continue;
    // Minimal set: dropping any one transfer must leave it short. The program's own
    // balance is never treated as redundant, so "top up the balance" is always listed.
    if (set.some((s) => s.kind !== BALANCE && covers(set.filter((o) => o !== s), points))) continue;

    const allocation = allocate(set, points);
    // A source that ended up unused means the smaller set is listed on its own.
    if (allocation.length !== set.length) continue;
    const legs = allocation.map((a) => describeLeg(a, program));
    const totalReceived = legs.reduce((sum, l) => sum + l.received, 0);
    const totalDebited = legs.reduce((sum, l) => sum + l.debit, 0);
    const transferred = legs.filter((l) => l.type === TRANSFER).reduce((sum, l) => sum + l.received, 0);
    const after = { ...balances };
    for (const l of legs) if (l.type === TRANSFER) after[l.source] -= l.debit;
    // Points are fungible inside the program: whatever was there plus what arrived, minus the award.
    after[program.id] = (balances[program.id] ?? 0) + transferred - points;
    const time = timeSummary(legs);
    options.push({
      legs,
      total_debited: totalDebited,
      overshoot: totalReceived - points,
      leftover: after,
      transfer_time: time.label,
      _timeRank: time.rank,
      _transferDebit: legs.filter((l) => l.type === TRANSFER).reduce((sum, l) => sum + l.debit, 0),
      cash_fees: fees,
    });
  }

  const key = (o) => o.legs.map((l) => l.source).join(',');
  options.sort(
    (a, b) =>
      a.total_debited - b.total_debited ||
      a._transferDebit - b._transferDebit ||
      a.legs.length - b.legs.length ||
      a._timeRank - b._timeRank ||
      key(a).localeCompare(key(b)),
  );
  for (const o of options) {
    delete o._timeRank;
    delete o._transferDebit;
  }

  let shortfall = null;
  if (options.length === 0) {
    const best = sources.reduce((sum, s) => sum + s.maxReceived, 0);
    shortfall = { best_achievable: best, missing: points - best };
  }

  return {
    query: { program: program.id, program_name: program.name, points, cash_fees: fees, as_of: asOf, include_unverified: includeUnverified },
    options,
    shortfall,
  };
}

export function reachable({ graph, balances, asOf, includeUnverified = false }) {
  const programs = [];
  for (const program of graph.programs) {
    const sources = fundingSources({ graph, balances, programId: program.id, asOf, includeUnverified });
    const max = sources.reduce((sum, s) => sum + s.maxReceived, 0);
    if (max <= 0) continue;
    programs.push({
      program: program.id,
      program_name: program.name,
      kind: program.kind,
      max_points: max,
      sources: sources
        .map((s) =>
          s.kind === BALANCE
            ? { type: BALANCE, source: s.id, debit: s.maxDebit, received: s.maxReceived, transfer_time: null }
            : {
                type: TRANSFER,
                source: s.id,
                debit: s.maxDebit,
                received: s.maxReceived,
                ratio: `${s.edge.ratio.from}:${s.edge.ratio.to}`,
                bonus: s.transfer.bonus ? { multiplier: s.transfer.bonus.multiplier, ends: s.transfer.bonus.ends } : null,
                transfer_time: s.edge.transfer_time ?? null,
                verified: s.edge.verified,
                ...(s.maxDebit === 0 && s.balance > 0 ? { note: 'balance below the transfer minimum' } : {}),
              },
        )
        .sort((a, b) => b.received - a.received || a.source.localeCompare(b.source)),
    });
  }
  programs.sort((a, b) => b.max_points - a.max_points || a.program.localeCompare(b.program));
  return {
    query: { as_of: asOf, include_unverified: includeUnverified },
    note: 'max_points is per program: each assumes every source goes to that program alone.',
    programs,
  };
}
