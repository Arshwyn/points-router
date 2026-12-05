// Shared entry points for the CLI and the MCP server, so both return the same JSON.
import { DataError, DEFAULT_GRAPH_PATH, loadGraph } from './graph.js';
import { isIsoDate, todayIso } from './dates.js';
import { loadWallet, resolveWalletPath } from './wallet.js';
import { reachable, solve } from './solver.js';

function context({ date, walletPath, environment }) {
  if (date !== undefined && date !== null && !isIsoDate(date)) throw new DataError('date must be YYYY-MM-DD');
  const asOf = date ?? todayIso();
  const { graph, warnings } = loadGraph(DEFAULT_GRAPH_PATH, { asOf });
  const { balances } = loadWallet(resolveWalletPath({ flag: walletPath, env: environment }), graph);
  return { asOf, graph, balances, warnings };
}

export function solveQuery({ program, points, fees = null, date, includeUnverified = false, walletPath, environment = process.env }) {
  const { asOf, graph, balances, warnings } = context({ date, walletPath, environment });
  const result = solve({ graph, balances, program, points, fees, asOf, includeUnverified });
  return { ...result, data_warnings: warnings };
}

export function reachableQuery({ date, includeUnverified = false, walletPath, environment = process.env }) {
  const { asOf, graph, balances, warnings } = context({ date, walletPath, environment });
  const result = reachable({ graph, balances, asOf, includeUnverified });
  return { ...result, data_warnings: warnings };
}
