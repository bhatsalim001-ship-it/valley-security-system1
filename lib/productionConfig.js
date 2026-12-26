'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Keep errors independent of the supplied values. URL and filesystem exceptions
// can otherwise expose credentials, query parameters or private mount paths.
function requireOrigin(value, name) {
  const raw = (value || '').trim();
  if (!/^https:\/\/[^/?#\\@\s*]+\/?$/i.test(raw) || !URL.canParse(raw)) {
    throw new Error('Production requires an exact HTTPS origin in ' + name + '.');
  }
  return new URL(raw).origin;
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function privateDirectory(value, name) {
  const publicRoot = path.resolve(__dirname, '../public');
  if (!value || !path.isAbsolute(value)) {
    throw new Error('Production requires an absolute directory for ' + name + '.');
  }
  let dir, root, stat;
  try {
    dir = fs.realpathSync(value);
    root = fs.realpathSync(publicRoot);
    stat = fs.statSync(dir);
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    throw new Error(name + ' must exist and be accessible to the application.');
  }
  if (contains(root, dir) || contains(dir, root) || contains(publicRoot, value)) {
    throw new Error(name + ' must be separate from public assets.');
  }
  if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o700)) {
    throw new Error(name + ' must be a private directory. Use mode 0700 on POSIX.');
  }
  return dir;
}

// Use the same decision for release checks and the console itself. Compare
// trimmed values so whitespace cannot disguise a reused signing secret.
function isKillSwitchEnabled(env) {
  const control = (env.KILL_SWITCH_KEY || '').trim();
  return control.length >= 32 && control !== (env.JWT_SECRET || '').trim();
}

// No database connection, file creation, automatic permission change or migration.
// Operators must also confirm persistence and recoverability on the actual host.
function validateProductionConfig(env, { runtime = false } = {}) {
  if (env.NODE_ENV !== 'production' || env.VSA_TEST_MODE === '1' || env.VSA_EMPTY_FIXTURE === '1') {
    throw new Error('Production requires NODE_ENV=production without test fixtures.');
  }
  const renderOrigin = env.RENDER_EXTERNAL_URL && requireOrigin(env.RENDER_EXTERNAL_URL, 'RENDER_EXTERNAL_URL');
  const managedRender = env.RENDER === 'true' && Boolean(renderOrigin);
  // Only the host-provided HTTPS URL may substitute for an omitted origin.
  // Never use request headers or ignore a malformed custom domain.
  const publicOrigin = managedRender && !env.PUBLIC_ORIGIN
    ? renderOrigin : requireOrigin(env.PUBLIC_ORIGIN, 'PUBLIC_ORIGIN');
  for (const origin of (env.ALLOWED_ORIGINS || '').split(',')) {
    if (origin.trim()) requireOrigin(origin, 'ALLOWED_ORIGINS');
  }
  // Older Render services predate the explicit proxy and volume settings.
  // Full release preflight still requires an edge decision and both mounts.
  const renderRuntime = runtime && managedRender;
  const proxy = env.TRUST_PROXY_HOPS ?? (renderRuntime ? '1' : undefined);
  if ((proxy !== undefined || env.RENDER === 'true') && proxy !== '0' && proxy !== '1') {
    throw new Error('Set TRUST_PROXY_HOPS to 0 or 1 after checking the proxy boundary.');
  }
  if ((env.JWT_SECRET || '').trim().length < 32) throw new Error('Production requires JWT_SECRET of at least 32 characters.');
  // The console is optional. On Render, an unusable key leaves it locked
  // while the app still honors the stored site state. Preflight stays strict.
  if (!renderRuntime && env.KILL_SWITCH_KEY && !isKillSwitchEnabled(env)) {
    throw new Error('KILL_SWITCH_KEY must be distinct and at least 32 characters when enabled.');
  }
  if (env.BCRYPT_COST && !/^1[0-5]$/.test(env.BCRYPT_COST)) {
    throw new Error('Invalid password cost.');
  }
  if (env.PG_MAX_POOL && (!/^[1-9]\d*$/.test(env.PG_MAX_POOL) || !Number.isSafeInteger(Number(env.PG_MAX_POOL)))) {
    throw new Error('PG_MAX_POOL must be a positive integer.');
  }
  const raw = (env.DATABASE_URL || '').trim();
  const db = URL.canParse(raw) ? new URL(raw) : null;
  if (!db || !['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname || db.pathname.length < 2) {
    throw new Error('Production requires DATABASE_URL with a PostgreSQL host and database.');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || db.searchParams.has('host') ||
      db.searchParams.has('port') || db.searchParams.get('sslmode') === 'disable') {
    throw new Error('Check DATABASE_URL and TLS settings. Use one host and verified TLS.');
  }
  const storage = (value, name) => renderRuntime && !value ? null : privateDirectory(value, name);
  const docs = storage(env.VSA_DOCS_DIR, 'VSA_DOCS_DIR');
  const bulk = storage(env.VSA_BULK_ARTIFACTS_DIR, 'VSA_BULK_ARTIFACTS_DIR');
  if (docs && bulk && (contains(docs, bulk) || contains(bulk, docs))) {
    throw new Error('VSA_DOCS_DIR and VSA_BULK_ARTIFACTS_DIR must be separate directories.');
  }
  return { publicOrigin, proxyHops: proxy === '1' ? 1 : 0, documentsEnabled: Boolean(docs), bulkJobsEnabled: Boolean(bulk) };
}

module.exports = { validateProductionConfig, isKillSwitchEnabled };
