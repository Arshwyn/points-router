import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { addDays, isIsoDate } from './dates.js';

export const DEFAULT_GRAPH_PATH = fileURLToPath(new URL('../data/transfer-graph.yaml', import.meta.url));
export const STALE_AFTER_DAYS = 90;

const ID = /^[a-z0-9_]+$/;
const KINDS = new Set(['airline', 'hotel']);

export class DataError extends Error {
  constructor(message, details = []) {
    super(details.length ? `${message}\n  - ${details.join('\n  - ')}` : message);
    this.name = 'DataError';
    this.details = details;
  }
}

export function readYamlFile(path, label) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new DataError(`${label} not found: ${path}`);
    throw new DataError(`cannot read ${label} ${path}: ${err.message}`);
  }
  try {
    return parse(text);
  } catch (err) {
    throw new DataError(`${label} ${path} is not valid YAML: ${err.message}`);
  }
}

const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isHttps = (v) => typeof v === 'string' && /^https:\/\/\S+$/.test(v);

// Returns { errors, warnings }; never throws on bad content.
export function validateGraph(graph, { asOf }) {
  const errors = [];
  const warnings = [];
  const staleBefore = addDays(asOf, -STALE_AFTER_DAYS);

  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    return { errors: ['graph file must be a mapping'], warnings };
  }
  if (graph.schema_version !== 1) errors.push('schema_version must be 1');
  for (const key of ['currencies', 'programs', 'partners']) {
    if (!Array.isArray(graph[key])) errors.push(`${key} must be a list`);
  }
  if (errors.length) return { errors, warnings };

  const checkProvenance = (where, entry, required) => {
    if (entry.source_url === undefined && entry.verified_on === undefined && !required) return;
    if (!isHttps(entry.source_url)) errors.push(`${where}: source_url must be an https:// URL`);
    if (!isIsoDate(entry.verified_on)) {
      errors.push(`${where}: verified_on must be an ISO date (YYYY-MM-DD)`);
    } else if (entry.verified_on > asOf) {
      errors.push(`${where}: verified_on ${entry.verified_on} is in the future`);
    } else if (entry.verified_on < staleBefore) {
      warnings.push(`${where}: verified_on ${entry.verified_on} is more than ${STALE_AFTER_DAYS} days old, re-verify`);
    }
  };
  const checkRules = (where, entry) => {
    for (const key of ['min_transfer', 'increment']) {
      if (entry[key] !== undefined && entry[key] !== null && !isPosInt(entry[key])) {
        errors.push(`${where}: ${key} must be a positive integer`);
      }
    }
  };

  const ids = new Map();
  const claimId = (where, id) => {
    if (typeof id !== 'string' || !ID.test(id)) {
      errors.push(`${where}: id must match [a-z0-9_]+`);
      return false;
    }
    if (ids.has(id)) {
      errors.push(`${where}: duplicate id ${id} (also ${ids.get(id)})`);
      return false;
    }
    ids.set(id, where);
    return true;
  };

  const currencyIds = new Set();
  graph.currencies.forEach((c, i) => {
    const where = `currencies[${i}] (${c?.id ?? '?'})`;
    if (!c || typeof c !== 'object') return errors.push(`${where}: must be a mapping`);
    if (claimId(where, c.id)) currencyIds.add(c.id);
    if (typeof c.name !== 'string' || !c.name) errors.push(`${where}: name is required`);
    checkProvenance(where, c, true);
    checkRules(where, c);
  });

  const programIds = new Set();
  graph.programs.forEach((p, i) => {
    const where = `programs[${i}] (${p?.id ?? '?'})`;
    if (!p || typeof p !== 'object') return errors.push(`${where}: must be a mapping`);
    if (claimId(where, p.id)) programIds.add(p.id);
    if (typeof p.name !== 'string' || !p.name) errors.push(`${where}: name is required`);
    if (!KINDS.has(p.kind)) errors.push(`${where}: kind must be airline or hotel`);
  });

  const edges = new Set();
  graph.partners.forEach((e, i) => {
    const where = `partners[${i}] (${e?.from ?? '?'} -> ${e?.to ?? '?'})`;
    if (!e || typeof e !== 'object') return errors.push(`${where}: must be a mapping`);
    if (!currencyIds.has(e.from)) errors.push(`${where}: from must be a known currency id`);
    if (!programIds.has(e.to)) errors.push(`${where}: to must be a known program id`);
    const key = `${e.from}->${e.to}`;
    if (edges.has(key)) errors.push(`${where}: duplicate edge`);
    edges.add(key);
    if (typeof e.verified !== 'boolean') errors.push(`${where}: verified must be true or false`);
    if (e.ratio !== undefined) {
      if (!e.ratio || !isPosInt(e.ratio.from) || !isPosInt(e.ratio.to)) {
        errors.push(`${where}: ratio.from and ratio.to must be positive integers`);
      }
    } else if (e.verified === true) {
      errors.push(`${where}: a verified edge needs a ratio`);
    }
    if (e.transfer_time !== undefined && e.transfer_time !== null && typeof e.transfer_time !== 'string') {
      errors.push(`${where}: transfer_time must be text or null`);
    }
    if (e.notes !== undefined && typeof e.notes !== 'string') errors.push(`${where}: notes must be text`);
    checkProvenance(where, e, e.verified === true);
    checkRules(where, e);
    if (e.bonuses !== undefined) {
      if (!Array.isArray(e.bonuses)) {
        errors.push(`${where}: bonuses must be a list`);
      } else {
        e.bonuses.forEach((b, j) => {
          const bw = `${where} bonuses[${j}]`;
          if (!b || typeof b !== 'object') return errors.push(`${bw}: must be a mapping`);
          if (typeof b.multiplier !== 'number' || !Number.isFinite(b.multiplier) || b.multiplier < 1) {
            errors.push(`${bw}: multiplier must be a number >= 1`);
          } else if (Math.abs(Math.round(b.multiplier * 10000) - b.multiplier * 10000) > 1e-6) {
            errors.push(`${bw}: multiplier allows at most 4 decimal places`);
          }
          if (!isIsoDate(b.ends)) errors.push(`${bw}: ends must be an ISO date`);
          if (b.starts !== undefined && !isIsoDate(b.starts)) errors.push(`${bw}: starts must be an ISO date`);
          if (isIsoDate(b.starts) && isIsoDate(b.ends) && b.ends < b.starts) {
            errors.push(`${bw}: ends is before starts`);
          }
          checkProvenance(bw, b, true);
        });
      }
    }
  });

  return { errors, warnings };
}

export function loadGraph(path = DEFAULT_GRAPH_PATH, { asOf }) {
  const graph = readYamlFile(path, 'transfer graph');
  const { errors, warnings } = validateGraph(graph, { asOf });
  if (errors.length) throw new DataError(`transfer graph ${path} is invalid`, errors);
  return { graph, warnings };
}
