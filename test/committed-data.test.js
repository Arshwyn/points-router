import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GRAPH_PATH, loadGraph } from '../src/graph.js';
import { todayIso } from '../src/dates.js';

test('committed transfer graph passes validation', () => {
  const { graph } = loadGraph(DEFAULT_GRAPH_PATH, { asOf: todayIso() });
  for (const e of graph.partners.filter((p) => p.verified)) {
    assert.match(e.source_url, /^https:\/\//);
  }
});
