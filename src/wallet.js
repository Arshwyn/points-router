import { homedir } from 'node:os';
import { join } from 'node:path';
import { DataError, readYamlFile } from './graph.js';

export const WALLET_ENV = 'POINTS_ROUTER_WALLET';
export const EXAMPLE_WALLET = 'examples/wallet.example.yaml';

// Order: explicit flag, then env var, then a default outside the repo.
export function resolveWalletPath({ flag, env = process.env, home = homedir() } = {}) {
  if (flag) return flag;
  if (env[WALLET_ENV]) return env[WALLET_ENV];
  const configDir = env.XDG_CONFIG_HOME || join(home, '.config');
  return join(configDir, 'points-router', 'wallet.yaml');
}

export function validateWallet(wallet, graph) {
  const errors = [];
  if (!wallet || typeof wallet !== 'object' || Array.isArray(wallet)) {
    return ['wallet file must be a mapping with a balances key'];
  }
  const balances = wallet.balances;
  if (!balances || typeof balances !== 'object' || Array.isArray(balances)) {
    return ['balances must be a mapping of id: points'];
  }
  const known = new Set([...graph.currencies.map((c) => c.id), ...graph.programs.map((p) => p.id)]);
  for (const [id, value] of Object.entries(balances)) {
    if (!known.has(id)) errors.push(`balances.${id}: unknown currency or program id`);
    if (!Number.isInteger(value) || value < 0) errors.push(`balances.${id}: must be a whole number >= 0`);
  }
  return errors;
}

export function loadWallet(path, graph) {
  let wallet;
  try {
    wallet = readYamlFile(path, 'wallet');
  } catch (err) {
    if (err instanceof DataError && err.message.startsWith('wallet not found')) {
      throw new DataError(
        `wallet not found: ${path}\n  Copy ${EXAMPLE_WALLET} there and fill in your balances, ` +
          `or point ${WALLET_ENV} (or --wallet) at your file.`,
      );
    }
    throw err;
  }
  const errors = validateWallet(wallet, graph);
  if (errors.length) throw new DataError(`wallet ${path} is invalid`, errors);
  return { balances: { ...wallet.balances } };
}
