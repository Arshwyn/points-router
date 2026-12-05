import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { EXIT_DATA, EXIT_OK, EXIT_USAGE, run } from '../src/cli.js';

const wallet = fileURLToPath(new URL('./fixtures/real-ids-balances.yaml', import.meta.url));

function cli(args, environment = {}) {
  const out = [];
  const err = [];
  const code = run(args, { environment, stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('solve prints a table and exits 0', () => {
  const r = cli(['solve', '--program', 'delta_skymiles', '--points', '62000', '--fees', '5.6', '--wallet', wallet, '--date', '2026-12-05']);
  assert.equal(r.code, EXIT_OK);
  assert.match(r.out, /Fund 62,000 delta_skymiles \(Delta SkyMiles\) \+ 5\.60 cash fees/);
  assert.match(r.out, /#1 {2}62,000 points debited, 2 sources/);
});

test('solve --json matches the shared query shape', () => {
  const r = cli(['solve', '--program', 'delta_skymiles', '--points', '1000', '--json', '--wallet', wallet, '--date', '2026-12-05']);
  assert.equal(r.code, EXIT_OK);
  const json = JSON.parse(r.out);
  assert.equal(json.query.program, 'delta_skymiles');
  assert.ok(Array.isArray(json.options));
  assert.ok(Array.isArray(json.data_warnings));
});

test('wallet comes from the env var when no flag is given', () => {
  const r = cli(['reachable', '--json', '--date', '2026-12-05'], { POINTS_ROUTER_WALLET: wallet });
  assert.equal(r.code, EXIT_OK);
  assert.ok(JSON.parse(r.out).programs.some((p) => p.program === 'delta_skymiles'));
});

test('a shortfall is not an error', () => {
  const r = cli(['solve', '--program', 'delta_skymiles', '--points', '900000', '--wallet', wallet, '--date', '2026-12-05']);
  assert.equal(r.code, EXIT_OK);
  assert.match(r.out, /short by/);
});

test('data errors exit 1', () => {
  const missing = cli(['reachable', '--wallet', '/nonexistent/points-router/wallet.yaml']);
  assert.equal(missing.code, EXIT_DATA);
  assert.match(missing.err, /wallet not found/);
  const unknown = cli(['solve', '--program', 'nope', '--points', '1', '--wallet', wallet]);
  assert.equal(unknown.code, EXIT_DATA);
  assert.match(unknown.err, /unknown program id: nope\. Valid ids: /);
});

test('usage errors exit 2', () => {
  assert.equal(cli([]).code, EXIT_USAGE);
  assert.equal(cli(['fly']).code, EXIT_USAGE);
  assert.equal(cli(['solve', '--program', 'delta_skymiles']).code, EXIT_USAGE);
  assert.equal(cli(['solve', '--program', 'delta_skymiles', '--points', '-5']).code, EXIT_USAGE);
  assert.equal(cli(['solve', '--program', 'delta_skymiles', '--points', '5', '--fees', 'abc']).code, EXIT_USAGE);
  assert.equal(cli(['reachable', '--date', '2026-13-01']).code, EXIT_USAGE);
  assert.equal(cli(['reachable', '--bogus']).code, EXIT_USAGE);
});

test('validate checks the committed data', () => {
  const r = cli(['validate', '--date', '2026-12-05']);
  assert.equal(r.code, EXIT_OK);
  assert.match(r.out, /transfer-graph\.yaml: ok/);
});

test('points and fees beyond the safe integer range are usage errors', () => {
  const big = String(Number.MAX_SAFE_INTEGER + 2);
  const points = cli(['solve', '--program', 'delta_skymiles', '--points', big, '--wallet', wallet]);
  assert.equal(points.code, EXIT_USAGE);
  assert.match(points.err, /--points must be at most 9007199254740991/);
  const fees = cli(['solve', '--program', 'delta_skymiles', '--points', '1', '--fees', `${big}.5`, '--wallet', wallet]);
  assert.equal(fees.code, EXIT_USAGE);
  assert.match(fees.err, /--fees must be at most 9007199254740991/);
  const ok = cli(['solve', '--program', 'delta_skymiles', '--points', String(Number.MAX_SAFE_INTEGER), '--wallet', wallet, '--date', '2026-12-05']);
  assert.equal(ok.code, EXIT_OK);
});

test('options that do not apply to the command are usage errors', () => {
  for (const extra of [['--program', 'delta_skymiles'], ['--points', '5'], ['--wallet', wallet], ['--include-unverified'], ['--fees', '1']]) {
    const r = cli(['validate', ...extra]);
    assert.equal(r.code, EXIT_USAGE, extra[0]);
    assert.match(r.err, new RegExp(`${extra[0]} does not apply to validate`));
  }
  for (const extra of [['--program', 'delta_skymiles'], ['--points', '5'], ['--fees', '1']]) {
    const r = cli(['reachable', '--wallet', wallet, ...extra]);
    assert.equal(r.code, EXIT_USAGE, extra[0]);
    assert.match(r.err, new RegExp(`${extra[0]} does not apply to reachable`));
  }
  assert.equal(cli(['validate', '--json', '--date', '2026-12-05']).code, EXIT_OK);
  assert.equal(cli(['validate', '--help']).code, EXIT_OK);
});
