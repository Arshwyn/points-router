import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DataError, loadGraph, readYamlFile, validateGraph } from '../src/graph.js';
import { loadWallet, resolveWalletPath } from '../src/wallet.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const AS_OF = '2026-01-20';
const base = () => readYamlFile(fixture('graph.yaml'), 'graph');

function errorsAfter(mutate) {
  const g = base();
  mutate(g);
  return validateGraph(g, { asOf: AS_OF }).errors.join('\n');
}

test('fixture graph is valid', () => {
  assert.deepEqual(validateGraph(base(), { asOf: AS_OF }), { errors: [], warnings: [] });
});

test('rejects unknown ids in edges', () => {
  const e = errorsAfter((g) => {
    g.partners[0].from = 'bank_q';
    g.partners[1].to = 'air_q';
  });
  assert.match(e, /partners\[0\] \(bank_q -> air_x\): from must be a known currency id/);
  assert.match(e, /partners\[1\] \(bank_b -> air_q\): to must be a known program id/);
});

test('rejects duplicate ids and duplicate edges', () => {
  const e = errorsAfter((g) => {
    g.programs.push({ id: 'bank_a', name: 'Clash', kind: 'hotel' });
    g.partners.push({ ...g.partners[0] });
  });
  assert.match(e, /duplicate id bank_a/);
  assert.match(e, /partners\[6\] \(bank_a -> air_x\): duplicate edge/);
});

test('rejects non-positive or non-integer ratio parts', () => {
  const e = errorsAfter((g) => {
    g.partners[0].ratio = { from: 0, to: 1 };
    g.partners[1].ratio = { from: 2, to: 1.5 };
  });
  assert.match(e, /partners\[0\].*ratio\.from and ratio\.to must be positive integers/);
  assert.match(e, /partners\[1\].*ratio\.from and ratio\.to must be positive integers/);
});

test('rejects a verified edge without a ratio', () => {
  const e = errorsAfter((g) => {
    delete g.partners[0].ratio;
  });
  assert.match(e, /partners\[0\].*a verified edge needs a ratio/);
});

test('rejects bad ISO dates', () => {
  const e = errorsAfter((g) => {
    g.partners[0].verified_on = '2026-02-30';
    g.currencies[0].verified_on = '01/05/2026';
  });
  assert.match(e, /partners\[0\].*verified_on must be an ISO date/);
  assert.match(e, /currencies\[0\] \(bank_a\): verified_on must be an ISO date/);
});

test('rejects a verified entry without an https source_url', () => {
  const e = errorsAfter((g) => {
    g.partners[1].source_url = 'http://example.com/page';
    delete g.partners[2].source_url;
  });
  assert.match(e, /partners\[1\].*source_url must be an https:\/\/ URL/);
  assert.match(e, /partners\[2\].*source_url must be an https:\/\/ URL/);
});

test('rejects a verified_on in the future', () => {
  const e = errorsAfter((g) => {
    g.partners[0].verified_on = '2026-01-21';
  });
  assert.match(e, /partners\[0\].*verified_on 2026-01-21 is in the future/);
});

test('rejects bad bonuses', () => {
  const e = errorsAfter((g) => {
    g.partners[0].bonuses[0].multiplier = 0.9;
    g.partners[0].bonuses[1].ends = '2026-01-10';
  });
  assert.match(e, /bonuses\[0\]: multiplier must be a number >= 1/);
  assert.match(e, /bonuses\[1\]: ends is before starts/);
});

test('accepts common bonus multipliers such as 1.15', () => {
  const e = errorsAfter((g) => {
    g.partners[0].bonuses[0].multiplier = 1.15;
  });
  assert.equal(e, '');
});

test('warns, without failing, on entries verified more than 90 days ago', () => {
  const { errors, warnings } = validateGraph(base(), { asOf: '2026-06-01' });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => /partners\[0\].*more than 90 days old/.test(w)));
});

test('loadGraph throws a DataError listing every problem', () => {
  assert.throws(() => loadGraph(fixture('not-yaml.yaml'), { asOf: AS_OF }), (err) => {
    assert.ok(err instanceof DataError);
    assert.match(err.message, /not valid YAML/);
    return true;
  });
});

test('wallet path order: flag, then env, then XDG, then ~/.config', () => {
  const env = { POINTS_ROUTER_WALLET: '/env/wallet.yaml', XDG_CONFIG_HOME: '/xdg' };
  assert.equal(resolveWalletPath({ flag: '/flag/w.yaml', env, home: '/h' }), '/flag/w.yaml');
  assert.equal(resolveWalletPath({ env, home: '/h' }), '/env/wallet.yaml');
  assert.equal(resolveWalletPath({ env: { XDG_CONFIG_HOME: '/xdg' }, home: '/h' }), join('/xdg', 'points-router', 'wallet.yaml'));
  assert.equal(resolveWalletPath({ env: {}, home: '/h' }), join('/h', '.config', 'points-router', 'wallet.yaml'));
});

test('missing wallet names the path and points to the example', () => {
  const graph = base();
  assert.throws(() => loadWallet('/nonexistent/points-router/wallet.yaml', graph), (err) => {
    assert.ok(err instanceof DataError);
    assert.match(err.message, /wallet not found: \/nonexistent\/points-router\/wallet\.yaml/);
    assert.match(err.message, /examples\/wallet\.example\.yaml/);
    return true;
  });
});

test('wallet rejects unknown ids, negative and non-integer balances', () => {
  assert.throws(() => loadWallet(fixture('bad-wallet.yaml'), base()), (err) => {
    assert.match(err.message, /balances\.bank_a: must be a whole number >= 0/);
    assert.match(err.message, /balances\.nowhere_miles: unknown currency or program id/);
    assert.match(err.message, /balances\.bank_b: must be a whole number >= 0/);
    return true;
  });
});

test('fixture wallet loads', () => {
  const { balances } = loadWallet(fixture('balances.yaml'), base());
  assert.equal(balances.bank_a, 30000);
});
