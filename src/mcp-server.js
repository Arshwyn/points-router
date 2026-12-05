#!/usr/bin/env node
// Local MCP server over stdio. No network listener, no auth: it only answers
// the process that started it. The wallet path comes from the environment
// (POINTS_ROUTER_WALLET) or the default; tools never take a file path.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { DataError } from './graph.js';
import { reachableQuery, solveQuery } from './queries.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Evaluate as of this date (YYYY-MM-DD); default today');

function respond(fn) {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(fn(), null, 2) }] };
  } catch (err) {
    if (err instanceof DataError) return { isError: true, content: [{ type: 'text', text: err.message }] };
    throw err;
  }
}

export function createServer() {
  const server = new McpServer({ name: 'points-router', version: pkg.version });

  server.registerTool(
    'solve_award_funding',
    {
      description:
        'List every way to fund an award of `points` in loyalty program `program` from the local wallet: ' +
        'existing balance, single transfers and splits, with active transfer bonuses and stated rounding. ' +
        'Ranked by points debited; shows leftovers and transfer times.',
      inputSchema: {
        program: z.string().describe('Target program id, e.g. delta_skymiles'),
        points: z.number().int().positive().describe('Award cost in program points'),
        fees: z.number().nonnegative().optional().describe('Cash fees, echoed back'),
        date: isoDate.optional(),
        include_unverified: z.boolean().optional().describe('Also use partners marked unverified'),
      },
    },
    async ({ program, points, fees, date, include_unverified: includeUnverified }) =>
      respond(() => solveQuery({ program, points, fees: fees ?? null, date, includeUnverified: includeUnverified ?? false })),
  );

  server.registerTool(
    'reachable_programs',
    {
      description:
        'List every loyalty program reachable from the local wallet with the most points obtainable in each ' +
        '(per program, assuming every source goes to that program alone).',
      inputSchema: {
        date: isoDate.optional(),
        include_unverified: z.boolean().optional().describe('Also use partners marked unverified'),
      },
    },
    async ({ date, include_unverified: includeUnverified }) =>
      respond(() => reachableQuery({ date, includeUnverified: includeUnverified ?? false })),
  );

  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await createServer().connect(new StdioServerTransport());
}
