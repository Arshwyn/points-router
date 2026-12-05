import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { DEFAULT_GRAPH_PATH, loadGraph, readYamlFile } from '../src/graph.js';
import { validateWallet } from '../src/wallet.js';
import { todayIso } from '../src/dates.js';

test('committed transfer graph passes validation', () => {
  const { graph } = loadGraph(DEFAULT_GRAPH_PATH, { asOf: todayIso() });
  for (const e of graph.partners.filter((p) => p.verified)) {
    assert.match(e.source_url, /^https:\/\//);
  }
});

test('example wallet passes validation', () => {
  const { graph } = loadGraph(DEFAULT_GRAPH_PATH, { asOf: todayIso() });
  const example = fileURLToPath(new URL('../examples/wallet.example.yaml', import.meta.url));
  assert.deepEqual(validateWallet(readYamlFile(example, 'wallet'), graph), []);
});
