import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = fileURLToPath(new URL('../src/mcp-server.js', import.meta.url));
const wallet = fileURLToPath(new URL('./fixtures/real-ids-balances.yaml', import.meta.url));

test('MCP server lists and answers both tools over stdio', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: { POINTS_ROUTER_WALLET: wallet, PATH: process.env.PATH ?? '' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'points-router-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['reachable_programs', 'solve_award_funding']);

    const solved = await client.callTool({
      name: 'solve_award_funding',
      arguments: { program: 'delta_skymiles', points: 62000, fees: 5.6, date: '2026-12-05' },
    });
    assert.ok(!solved.isError);
    const s = JSON.parse(solved.content[0].text);
    assert.equal(s.options[0].total_debited, 62000);
    assert.equal(s.query.cash_fees, 5.6);

    const reach = await client.callTool({ name: 'reachable_programs', arguments: { date: '2026-12-05' } });
    assert.ok(!reach.isError);
    assert.ok(JSON.parse(reach.content[0].text).programs.length > 0);

    const bad = await client.callTool({ name: 'solve_award_funding', arguments: { program: 'nope', points: 1 } });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /unknown program id/);
  } finally {
    await client.close();
  }
});
