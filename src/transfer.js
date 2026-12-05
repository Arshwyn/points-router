// Transfer math on whole numbers. A bonus multiplier is held as an integer
// scaled by MULT_SCALE so that floor() never sees a float rounding error.

export const MULT_SCALE = 10000;

export function activeBonus(edge, asOf) {
  let best = null;
  for (const b of edge.bonuses ?? []) {
    if (b.starts && asOf < b.starts) continue;
    if (asOf > b.ends) continue;
    if (!best || b.multiplier > best.multiplier) best = b;
  }
  return best;
}

// Builds the arithmetic for one edge on one date. Edge rules override the currency's.
export function makeTransfer(edge, currency, asOf) {
  const bonus = activeBonus(edge, asOf);
  const mult = Math.round((bonus ? bonus.multiplier : 1) * MULT_SCALE);
  const { from, to } = edge.ratio;
  const min = edge.min_transfer ?? currency.min_transfer ?? null;
  const inc = edge.increment ?? currency.increment ?? null;
  const num = to * mult;
  const den = from * MULT_SCALE;

  const roundUp = (d) => (inc ? Math.ceil(d / inc) * inc : d);
  const minDebit = min ? roundUp(min) : 0;

  const received = (debit) => Math.floor((debit * num) / den);

  // Smallest allowed debit that yields at least `needed` partner points.
  const debitFor = (needed) => {
    if (needed <= 0) return 0;
    let exact = Math.ceil((needed * den) / num);
    if (received(exact) < needed) exact += 1; // guard against float division error
    return Math.max(roundUp(exact), minDebit);
  };

  // Largest allowed debit from a balance (0 when below the minimum).
  const maxDebit = (balance) => {
    const d = inc ? Math.floor(balance / inc) * inc : balance;
    return d < minDebit || d <= 0 ? 0 : d;
  };

  return { bonus, ratio: { from, to }, min, increment: inc, received, debitFor, maxDebit };
}
