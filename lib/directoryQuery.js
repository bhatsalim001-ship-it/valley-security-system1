'use strict';

const { formatYmdDate } = require('./employees');

function invalid(field) {
  throw Object.assign(new Error('Invalid directory filter: ' + field), { code: 'INVALID_DIRECTORY_FILTER' });
}

function parseDirectoryQuery(query) {
  function value(key, alias) {
    if (alias && query[key] !== undefined && query[alias] !== undefined) invalid(key);
    const raw = query[key] ?? (alias ? query[alias] : undefined);
    if (raw === undefined) return null;
    if (typeof raw !== 'string' || raw.length > 512 || /[\x00-\x1f]/.test(raw)) invalid(key);
    return raw.trim();
  }
  function lower(key, alias) {
    return value(key, alias)?.toLowerCase() || null;
  }
  function choice(key, allowed, alias) {
    const result = lower(key, alias);
    if (result && !allowed.includes(result)) invalid(key);
    return result;
  }
  function positive(key) {
    const raw = value(key);
    if (raw === null) return null;
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1) invalid(key);
    return Number(raw);
  }
  function date(key, alias) {
    const raw = value(key, alias);
    if (!raw) return null;
    const iso = raw.replace(/^(\d{2})[-/](\d{2})[-/](\d{4})$/, '$3-$2-$1');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || formatYmdDate(iso) !== iso) invalid(key);
    return iso;
  }

  const pageParam = positive('page');
  const limitParam = positive('limit');
  const cursor = value('cursor', 'afterId');
  if (cursor !== null && (!cursor || cursor.length > 100 || pageParam > 1)) invalid('cursor');
  const page = pageParam || 1;
  const limit = Math.min(5000, limitParam || 50);
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset)) invalid('page');
  const dateFrom = date('dateFrom', 'joiningDateFrom');
  const dateTo = date('dateTo', 'joiningDateTo');
  if (dateFrom && dateTo && dateFrom > dateTo) invalid('date range');
  const search = lower('search', 'q');
  if (search && search.split(/\s+/).length > 6) invalid('search');
  return {
    page, limit, offset, cursor, search, dateFrom, dateTo,
    isPaginated: Boolean(pageParam || limitParam || cursor),
    isSummary: value('fields') === 'summary',
    department: lower('department', 'dept'), designation: lower('designation', 'desig'),
    district: lower('district'), state: lower('state'), location: lower('location', 'workLocation'),
    status: lower('status'),
    docComplete: choice('docComplete', ['all', 'complete', 'incomplete'], 'doc_complete'),
    cardStatus: choice('cardStatus', ['all', 'valid', 'expiring', 'expired'], 'card_status'),
    archivedParam: choice('archived', ['all', 'true', 'false']),
    duplicateFlagParam: choice('duplicateFlag', ['all', 'true', 'false']),
    excludePending: choice('excludePending', ['true', 'false']) === 'true'
  };
}

module.exports = { parseDirectoryQuery };
