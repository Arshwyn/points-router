// Plain-text rendering of solver results for the terminal.

const n = (v) => v.toLocaleString('en-US');

function bonusText(bonus) {
  return bonus ? `, bonus x${bonus.multiplier} until ${bonus.ends}` : '';
}

function legText(leg) {
  if (leg.type === 'balance') return `existing ${leg.source} balance: use ${n(leg.debit)}`;
  const unverified = leg.verified ? '' : ' [UNVERIFIED]';
  const time = leg.transfer_time ?? 'unknown';
  return `${leg.source} -> ${leg.to}: debit ${n(leg.debit)}, receive ${n(leg.received)} (ratio ${leg.ratio}${bonusText(leg.bonus)}; time ${time})${unverified}`;
}

export function formatSolve(result) {
  const q = result.query;
  const lines = [];
  const fees = q.cash_fees === null ? '' : ` + ${q.cash_fees.toFixed(2)} cash fees`;
  lines.push(`Fund ${n(q.points)} ${q.program} (${q.program_name})${fees}, as of ${q.as_of}`);
  if (q.include_unverified) lines.push('Including UNVERIFIED transfer partners.');
  lines.push('');
  if (result.options.length === 0) {
    const s = result.shortfall;
    lines.push(`No way to fund this from the wallet: best achievable ${n(s.best_achievable)}, short by ${n(s.missing)}.`);
    return lines.join('\n');
  }
  result.options.forEach((o, i) => {
    const legs = o.legs.length === 1 ? '1 source' : `${o.legs.length} sources`;
    const over = o.overshoot > 0 ? `, ${n(o.overshoot)} left over in ${q.program}` : '';
    lines.push(`#${i + 1}  ${n(o.total_debited)} points debited, ${legs}, transfer time: ${o.transfer_time}${over}`);
    for (const leg of o.legs) lines.push(`    ${legText(leg)}`);
    const leftover = Object.entries(o.leftover)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, v]) => `${id} ${n(v)}`)
      .join('; ');
    lines.push(`    after: ${leftover}`);
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}

export function formatReachable(result) {
  const q = result.query;
  const lines = [`Reachable programs as of ${q.as_of}${q.include_unverified ? ' (including UNVERIFIED partners)' : ''}`];
  lines.push(`(${result.note})`, '');
  if (result.programs.length === 0) {
    lines.push('Nothing reachable from this wallet.');
    return lines.join('\n');
  }
  const width = Math.max(...result.programs.map((p) => p.program.length));
  for (const p of result.programs) {
    lines.push(`${p.program.padEnd(width)}  ${n(p.max_points).padStart(10)}  ${p.program_name}`);
    for (const s of p.sources) {
      const detail =
        s.type === 'balance'
          ? 'existing balance'
          : `ratio ${s.ratio}${bonusText(s.bonus)}; time ${s.transfer_time ?? 'unknown'}${s.verified ? '' : ' [UNVERIFIED]'}${s.note ? `; ${s.note}` : ''}`;
      lines.push(`${''.padEnd(width)}    from ${s.source}: ${n(s.received)} (${detail})`);
    }
  }
  return lines.join('\n');
}

export function formatValidate({ path, errors, warnings }) {
  const lines = [];
  for (const e of errors) lines.push(`error: ${e}`);
  for (const w of warnings) lines.push(`warning: ${w}`);
  lines.push(errors.length ? `${path}: ${errors.length} error(s)` : `${path}: ok${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
  return lines.join('\n');
}
