import { parseArgs } from 'node:util';
import { DataError, DEFAULT_GRAPH_PATH, readYamlFile, validateGraph } from './graph.js';
import { isIsoDate, todayIso } from './dates.js';
import { formatReachable, formatSolve, formatValidate } from './format.js';
import { reachableQuery, solveQuery } from './queries.js';

export const EXIT_OK = 0;
export const EXIT_DATA = 1;
export const EXIT_USAGE = 2;

const USAGE = `Usage:
  points-router solve --program <id> --points <n> [--fees <amount>] [common options]
  points-router reachable [common options]
  points-router validate [--date YYYY-MM-DD] [--json]

Common options:
  --date YYYY-MM-DD      evaluate bonuses and data age as of this date (default: today)
  --include-unverified   also use transfer partners marked unverified
  --wallet <path>        wallet file (default: $POINTS_ROUTER_WALLET, then
                         $XDG_CONFIG_HOME/points-router/wallet.yaml or ~/.config/points-router/wallet.yaml)
  --json                 print JSON (same shape as the MCP tools)
  -h, --help             show this help`;

const OPTIONS = {
  program: { type: 'string' },
  points: { type: 'string' },
  fees: { type: 'string' },
  date: { type: 'string' },
  'include-unverified': { type: 'boolean', default: false },
  wallet: { type: 'string' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

const COMMON = ['date', 'json', 'help'];
const ALLOWED = {
  solve: new Set([...COMMON, 'program', 'points', 'fees', 'include-unverified', 'wallet']),
  reachable: new Set([...COMMON, 'include-unverified', 'wallet']),
  validate: new Set(COMMON),
};

class UsageError extends Error {}

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true, tokens: true });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values, positionals, tokens } = parsed;
  if (positionals.length > 1) throw new UsageError(`unexpected argument: ${positionals[1]}`);
  const allowed = ALLOWED[positionals[0]];
  if (allowed) {
    for (const t of tokens) {
      if (t.kind === 'option' && !allowed.has(t.name)) {
        throw new UsageError(`${t.rawName} does not apply to ${positionals[0]}`);
      }
    }
  }
  if (values.date !== undefined && !isIsoDate(values.date)) throw new UsageError('--date must be YYYY-MM-DD');
  return { command: positionals[0], values };
}

function wholeNumber(raw, flag) {
  if (raw === undefined) throw new UsageError(`${flag} is required`);
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) throw new UsageError(`${flag} must be a whole number > 0`);
  if (!Number.isSafeInteger(Number(raw))) throw new UsageError(`${flag} must be at most ${Number.MAX_SAFE_INTEGER}`);
  return Number(raw);
}

function amount(raw) {
  if (raw === undefined) return null;
  if (!/^\d+(\.\d+)?$/.test(raw)) throw new UsageError('--fees must be a number >= 0');
  if (Number(raw) > Number.MAX_SAFE_INTEGER) throw new UsageError(`--fees must be at most ${Number.MAX_SAFE_INTEGER}`);
  return Number(raw);
}

export function run(argv, { environment = process.env, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { command, values } = parse(argv);
    if (values.help) {
      stdout(USAGE);
      return EXIT_OK;
    }
    if (command === 'solve') {
      if (!values.program) throw new UsageError('--program is required');
      const result = solveQuery({
        program: values.program,
        points: wholeNumber(values.points, '--points'),
        fees: amount(values.fees),
        date: values.date,
        includeUnverified: values['include-unverified'],
        walletPath: values.wallet,
        environment,
      });
      for (const w of result.data_warnings) stderr(`warning: ${w}`);
      stdout(values.json ? JSON.stringify(result, null, 2) : formatSolve(result));
      return EXIT_OK;
    }
    if (command === 'reachable') {
      const result = reachableQuery({
        date: values.date,
        includeUnverified: values['include-unverified'],
        walletPath: values.wallet,
        environment,
      });
      for (const w of result.data_warnings) stderr(`warning: ${w}`);
      stdout(values.json ? JSON.stringify(result, null, 2) : formatReachable(result));
      return EXIT_OK;
    }
    if (command === 'validate') {
      const graph = readYamlFile(DEFAULT_GRAPH_PATH, 'transfer graph');
      const report = { path: DEFAULT_GRAPH_PATH, ...validateGraph(graph, { asOf: values.date ?? todayIso() }) };
      stdout(values.json ? JSON.stringify(report, null, 2) : formatValidate(report));
      return report.errors.length ? EXIT_DATA : EXIT_OK;
    }
    throw new UsageError(command ? `unknown command: ${command}` : 'a command is required');
  } catch (err) {
    if (err instanceof UsageError) {
      stderr(`error: ${err.message}\n\n${USAGE}`);
      return EXIT_USAGE;
    }
    if (err instanceof DataError) {
      stderr(`error: ${err.message}`);
      return EXIT_DATA;
    }
    throw err;
  }
}
