const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const os = require('os');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const sharp = require('sharp');
const crypto = require('crypto');
const security = require('./lib/security');
const migrator = require('./lib/migrator');
const employeesLib = require('./lib/employees');
const templatesLib = require('./lib/templates');
const cardsLib = require('./lib/cards');
const cardPdfRenderer = require('./services/cardPdfRenderer');
const pdfGenerator = require('./services/pdfGenerator');
const bulkJobs = require('./services/bulkJobs');
const documentStorage = require('./services/documentStorage');
const analyticsLib = require('./lib/analytics');
const { BoundedLruCache } = require('./lib/cache');

// Load environment variables from .env file (skip production DATABASE_URL in test isolation mode)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const isTestIsolation = process.env.VSA_TEST_MODE === '1' || process.env.NODE_ENV === 'test';
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split(/\r?\n/).forEach(line => {
    const parts = line.split('=');
    if (parts.length >= 2) {
      const key = parts[0].trim();
      const value = parts.slice(1).join('=').trim().replace(/^['"]|['"]$/g, '');
      if (isTestIsolation && key === 'DATABASE_URL' && process.env.VSA_ALLOW_PROD_DB_IN_TEST !== 'true') {
        return;
      }
      if (key && !key.startsWith('#') && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  });
}

// ---------------------------------------------------------------------------
// SECURITY: check environment variables – warn but use safe fallback if missing
// ---------------------------------------------------------------------------
function checkEnv(name, { minLength = 0, fallback = '' } = {}) {
  const v = process.env[name];
  if (!v || v.trim() === '') {
    console.warn(`⚠️ WARNING: environment variable ${name} is missing. Using safe fallback.`);
    return fallback;
  }
  if (minLength && v.length < minLength) {
    console.warn(`⚠️ WARNING: ${name} is shorter than ${minLength} characters. Using safe fallback.`);
    return fallback;
  }
  return v;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

const MEDIA_CACHE_MAX_ITEMS = Math.max(10, Math.min(Number(process.env.MEDIA_CACHE_MAX_ITEMS) || 150, 2000));
const MEDIA_CACHE_MAX_BYTES = Math.max(256 * 1024, Math.min(Number(process.env.MEDIA_CACHE_MAX_BYTES) || (16 * 1024 * 1024), 128 * 1024 * 1024));
const TOKEN_CACHE_MAX_ITEMS = Math.max(50, Math.min(Number(process.env.TOKEN_CACHE_MAX_ITEMS) || 1000, 10000));

// ============================================================================
// IN-MEMORY EMPLOYEE MEDIA & SECURITY TOKEN CACHE (BOUNDED LRU)
// Eliminates redundant Neon PostgreSQL queries while preventing RSS growth
// ============================================================================
const employeePhotoMemoryCache = new BoundedLruCache({
  maxEntries: MEDIA_CACHE_MAX_ITEMS,
  maxBytes: MEDIA_CACHE_MAX_BYTES
});     // empId -> { buffer: Buffer, mimeType: string } | null
const employeeSignatureMemoryCache = new BoundedLruCache({
  maxEntries: MEDIA_CACHE_MAX_ITEMS,
  maxBytes: Math.max(128 * 1024, Math.floor(MEDIA_CACHE_MAX_BYTES / 4))
}); // empId -> { buffer: Buffer, mimeType: string } | null
const employeeTokenMemoryCache = new BoundedLruCache({
  maxEntries: TOKEN_CACHE_MAX_ITEMS,
  maxBytes: 1024 * 1024
});     // empId -> string (secureToken)

function invalidateEmployeeMediaCache(empId) {
  if (!empId) return;
  employeePhotoMemoryCache.delete(empId);
  employeeSignatureMemoryCache.delete(empId);
  employeeTokenMemoryCache.delete(empId);
}

function clearAllEmployeeMediaCache() {
  employeePhotoMemoryCache.clear();
  employeeSignatureMemoryCache.clear();
  employeeTokenMemoryCache.clear();
}

function timingSafeTokenMatch(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (!expected || !provided) return false;
  const hExp = crypto.createHash('sha256').update(expected).digest();
  const hProv = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(hExp, hProv);
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  if (/^[=+@\-\t\r|%]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

const devEphemeralSecret = crypto.randomBytes(32).toString('hex');
const JWT_SECRET = checkEnv('JWT_SECRET', { minLength: 32, fallback: devEphemeralSecret });
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';
const BCRYPT_COST = parseInt(process.env.BCRYPT_COST || '12', 10);
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const DB_PATH = (process.env.VSA_TEST_MODE === '1' && process.env.VSA_TEST_DB_PATH)
  ? path.resolve(process.env.VSA_TEST_DB_PATH)
  : path.join(__dirname, 'db.json');
const PHOTOS_DB_PATH = (process.env.VSA_TEST_MODE === '1' && process.env.VSA_TEST_PHOTOS_PATH)
  ? path.resolve(process.env.VSA_TEST_PHOTOS_PATH)
  : path.join(__dirname, 'photos.json');

let pool = null;
const dbResolution = security.resolveDatabaseUrlForRuntime(process.env);
const dbUrl = dbResolution.url;
let usePostgres = dbUrl ? true : false;
if (dbResolution.mode === 'isolated_test_fallback') {
  console.log('🛡️ Test safety guard active: isolated local fallback database (production Neon DB protected).');
}

if (NODE_ENV === 'production') {
  if (!dbUrl) {
    console.warn('⚠️ WARNING: DATABASE_URL is missing in production! Falling back to local db.json database.');
    console.warn('👉 To connect PostgreSQL, configure DATABASE_URL in your Render Environment Variables.');
  }
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === devEphemeralSecret) {
    console.warn('⚠️ WARNING: JWT_SECRET is missing or using default fallback in production mode.');
  }
  if (!process.env.KILL_SWITCH_KEY || process.env.KILL_SWITCH_KEY === 'VSA-SALIM-MASTER-2024') {
    console.warn('⚠️ WARNING: KILL_SWITCH_KEY is missing or using default fallback in production mode.');
  }
}

if (usePostgres) {
  try {
    const { Pool } = require('pg');
    let finalDbUrl = dbUrl;
    if (finalDbUrl && finalDbUrl.includes('sslmode=require') && !finalDbUrl.includes('uselibpqcompat=')) {
      finalDbUrl += '&uselibpqcompat=true';
    }
    pool = new Pool({
      connectionString: finalDbUrl,
      ssl: { rejectUnauthorized: process.env.PG_ALLOW_INSECURE_SSL === 'true' ? false : (NODE_ENV === 'production') },
      max: parseInt(process.env.PG_MAX_POOL || '20', 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    pool.on('error', (err) => {
      console.error('Unexpected idle client error in PostgreSQL pool:', err.message);
    });

    // Wrap pool.query with resilient retry on transient disconnects / Neon serverless compute wakeups
    const rawQuery = pool.query.bind(pool);
    pool.query = async function resilientQuery(queryTextOrConfig, values, callback) {
      const isTransient = (err) => {
        if (!err) return false;
        const msg = String(err.message || '').toLowerCase();
        const code = String(err.code || '');
        return (
          code === 'ECONNRESET' ||
          code === 'ETIMEDOUT' ||
          code === '57P01' ||
          code === '08006' ||
          code === '08001' ||
          code === '08003' ||
          msg.includes('connection terminated') ||
          msg.includes('timeout') ||
          msg.includes('socket has been ended')
        );
      };

      if (typeof values === 'function' || typeof callback === 'function') {
        return rawQuery(queryTextOrConfig, values, callback);
      }

      let attempts = 0;
      const maxAttempts = 3;
      while (attempts < maxAttempts) {
        try {
          return await rawQuery(queryTextOrConfig, values);
        } catch (err) {
          attempts++;
          if (attempts < maxAttempts && isTransient(err)) {
            const backoffMs = attempts * 350;
            console.warn(`⚠️ PostgreSQL transient error [${err.code || err.message}]. Retrying query in ${backoffMs}ms (attempt ${attempts}/${maxAttempts})...`);
            await new Promise(r => setTimeout(r, backoffMs));
          } else {
            throw err;
          }
        }
      }
    };

    console.log('✅ PostgreSQL Connection Initialized with Resilient Query Retry');
  } catch (e) {
    console.error('❌ PostgreSQL Initialization Error:', e.message);
    usePostgres = false;
  }
}

let _localDbReadCache = null; // { mtimeMs, size, data, timer }
let _photosDbReadCache = null; // { mtimeMs, size, data, timer }

function invalidateLocalDbReadCache() {
  if (_localDbReadCache?.timer) clearTimeout(_localDbReadCache.timer);
  _localDbReadCache = null;
}

function invalidatePhotosDbReadCache() {
  if (_photosDbReadCache?.timer) clearTimeout(_photosDbReadCache.timer);
  _photosDbReadCache = null;
}

// Flat-file local DB helper as fallback
function readLocalDb() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const data = fs.readFileSync(DB_PATH, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('Error reading local JSON database:', e);
  }
  return { employees: [], clients: [], assetsCatalog: [], departments: [], designations: [], manpowerTypes: [], templates: [], users: [], deployment_projects: [] };
}

function readLocalDbSnapshot() {
  try {
    const stat = fs.statSync(DB_PATH);
    if (_localDbReadCache && _localDbReadCache.mtimeMs === stat.mtimeMs && _localDbReadCache.size === stat.size) {
      return _localDbReadCache.data;
    }
    const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    if (stat.size <= 32 * 1024 * 1024) {
      invalidateLocalDbReadCache();
      const timer = setTimeout(invalidateLocalDbReadCache, 2000);
      if (typeof timer.unref === 'function') timer.unref();
      _localDbReadCache = { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed, timer };
    }
    return parsed;
  } catch (e) {
    return readLocalDb();
  }
}

function writeLocalDb(data) {
  invalidateLocalDbReadCache();
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('Error writing local JSON database:', e);
  }
}

function readPhotosDb() {
  try {
    if (fs.existsSync(PHOTOS_DB_PATH)) {
      const data = fs.readFileSync(PHOTOS_DB_PATH, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('Error reading local photos JSON database:', e);
  }
  return {};
}

function readPhotosDbSnapshot() {
  try {
    const stat = fs.statSync(PHOTOS_DB_PATH);
    if (_photosDbReadCache && _photosDbReadCache.mtimeMs === stat.mtimeMs && _photosDbReadCache.size === stat.size) {
      return _photosDbReadCache.data;
    }
    const parsed = JSON.parse(fs.readFileSync(PHOTOS_DB_PATH, 'utf8'));
    if (stat.size <= 32 * 1024 * 1024) {
      invalidatePhotosDbReadCache();
      const timer = setTimeout(invalidatePhotosDbReadCache, 2000);
      if (typeof timer.unref === 'function') timer.unref();
      _photosDbReadCache = { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed, timer };
    }
    return parsed;
  } catch (e) {
    return readPhotosDb();
  }
}

function writePhotosDb(data) {
  invalidatePhotosDbReadCache();
  try {
    fs.writeFileSync(PHOTOS_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('Error writing local photos JSON database:', e);
  }
}

// Slug generator for clean project URLs
function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Deployment Project lookup helper (PostgreSQL or local DB fallback)
async function getDeploymentProject(identifier) {
  if (!identifier || typeof identifier !== 'string') return null;
  const cleanId = identifier.trim();
  const slugTarget = slugify(cleanId);

  if (usePostgres && pool) {
    try {
      const res = await pool.query(
        'SELECT * FROM deployment_projects WHERE id = $1 OR slug = $2 OR LOWER(slug) = LOWER($3) LIMIT 1',
        [cleanId, cleanId, slugTarget]
      );
      if (res.rows.length > 0) {
        const row = res.rows[0];
        const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        return {
          id: row.id,
          name: row.name,
          slug: row.slug,
          data: data || {},
          created_at: row.created_at,
          updated_at: row.updated_at
        };
      }
    } catch (err) {
      console.warn('⚠️ getDeploymentProject postgres query failed:', err.message);
    }
  }

  // Fallback to local DB
  const db = readLocalDb();
  const projects = Array.isArray(db.deployment_projects) ? db.deployment_projects : [];
  const found = projects.find(p => p.id === cleanId || p.slug === cleanId || p.slug === slugTarget);
  if (found) {
    return {
      id: found.id,
      name: found.name,
      slug: found.slug,
      data: found.data || found,
      created_at: found.created_at || found.createdAt,
      updated_at: found.updated_at || found.updatedAt
    };
  }
  return null;
}

function parseAllowedDesignationsInput(raw) {
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/[,;\n]+/) : []);
  const seen = new Set();
  const cleaned = [];
  for (const item of list) {
    const val = String(item || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(val);
  }
  return cleaned;
}

function isKashmirUniversityProject(project) {
  if (!project) return false;
  const data = project.data || project;
  const combined = [
    project.name,
    project.slug,
    data.clientName,
    data.department
  ].filter(Boolean).join(' ').toLowerCase();
  return /kashmir[\s_-]*uni/.test(combined) ||
    /university[\s_-]*of[\s_-]*kashmir/.test(combined) ||
    /(?:^|[\s_-])ku[\s_-]*(campus|sanitation|housekeeping|security|tender|deployment|helper|worker|20\d{2})\b/.test(combined);
}

function resolveProjectAllowedDesignations(project) {
  if (!project) return [];
  const data = project.data || project;
  if (data.allowedDesignationsExplicit === true) {
    return parseAllowedDesignationsInput(data.allowedDesignations);
  }
  const explicitList = parseAllowedDesignationsInput(data.allowedDesignations);
  if (explicitList.length > 0) {
    return explicitList;
  }
  if (typeof data.designation === 'string' && /[,;\n]/.test(data.designation)) {
    return parseAllowedDesignationsInput(data.designation);
  }
  if (isKashmirUniversityProject(project)) {
    return ['Sanitation Worker', 'Helper'];
  }
  return [];
}

// Live stats calculator for a deployment project
async function getProjectWithStats(project) {
  const stats = {
    totalRegistered: 0,
    approvedCount: 0,
    pendingCount: 0,
    rejectedCount: 0,
    targetGuards: Number(project.data?.targetGuards) || 0,
    progressPercent: 0
  };

  if (usePostgres && pool) {
    try {
      const res = await pool.query(`
        SELECT 
          COUNT(id) AS total_registered,
          COUNT(id) FILTER (WHERE (data->>'status') IN ('Active', 'Approved')) AS approved_count,
          COUNT(id) FILTER (WHERE (data->>'status') = 'Pending') AS pending_count,
          COUNT(id) FILTER (WHERE (data->>'status') = 'Rejected') AS rejected_count
        FROM employees
        WHERE (data->>'deployment_project_id') = $1
      `, [project.id]);

      if (res.rows.length > 0) {
        const row = res.rows[0];
        stats.totalRegistered = parseInt(row.total_registered, 10) || 0;
        stats.approvedCount = parseInt(row.approved_count, 10) || 0;
        stats.pendingCount = parseInt(row.pending_count, 10) || 0;
        stats.rejectedCount = parseInt(row.rejected_count, 10) || 0;
      }
    } catch (err) {
      console.warn('⚠️ getProjectWithStats postgres query failed:', err.message);
    }
  } else {
    const db = readLocalDb();
    const emps = Array.isArray(db.employees) ? db.employees : [];
    const projectEmps = emps.filter(e => (e.deployment_project_id === project.id) || (e.data && e.data.deployment_project_id === project.id));
    stats.totalRegistered = projectEmps.length;
    stats.approvedCount = projectEmps.filter(e => (e.status === 'Active' || e.status === 'Approved')).length;
    stats.pendingCount = projectEmps.filter(e => (e.status === 'Pending')).length;
    stats.rejectedCount = projectEmps.filter(e => (e.status === 'Rejected')).length;
  }

  if (stats.targetGuards > 0) {
    stats.progressPercent = Math.min(100, Math.round((stats.totalRegistered / stats.targetGuards) * 100));
  }
  return stats;
}

// Image Compression & Validation Helper via Sharp
async function compressImageBase64(base64Str, width, height, fit = 'cover') {
  if (!base64Str || typeof base64Str !== 'string' || !base64Str.startsWith('data:image/')) {
    const err = new Error('Invalid or missing image payload.');
    err.statusCode = 400;
    throw err;
  }

  const matches = base64Str.match(/^data:([A-Za-z0-9\/\-+.]+);base64,(.+)$/);
  if (!matches || matches.length !== 3) {
    const err = new Error('Invalid base64 image data URI.');
    err.statusCode = 400;
    throw err;
  }

  const mimeType = matches[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    const err = new Error('Unsupported image format. Allowed formats: JPEG, PNG, WEBP.');
    err.statusCode = 400;
    throw err;
  }

  let buffer;
  try {
    buffer = Buffer.from(matches[2], 'base64');
  } catch (e) {
    const err = new Error('Malformed base64 image buffer.');
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > 5 * 1024 * 1024) {
    const err = new Error('Image exceeds maximum allowed size of 5 MB.');
    err.statusCode = 400;
    throw err;
  }

  const magicCheck = security.validateImageMagicBytes(buffer, mimeType);
  if (!magicCheck.valid) {
    const err = new Error(magicCheck.reason || 'Invalid image file signature.');
    err.statusCode = 400;
    throw err;
  }

  let metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch (e) {
    const err = new Error('Uploaded file is not a valid raster image.');
    err.statusCode = 400;
    throw err;
  }

  if (!metadata || !['jpeg', 'png', 'webp'].includes(metadata.format)) {
    const err = new Error('Unsupported image encoding.');
    err.statusCode = 400;
    throw err;
  }

  // Compress to JPEG for photo or PNG for transparent sig
  let outputBuffer;
  let outputMime = 'image/jpeg';

  if (mimeType.includes('png') && fit === 'contain') {
    outputBuffer = await sharp(buffer)
      .resize(width, height, { fit })
      .png({ quality: 80 })
      .toBuffer();
    outputMime = 'image/png';
  } else {
    let pipeline = sharp(buffer)
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(width, height, { fit, kernel: sharp.kernel.lanczos3 });
    if (metadata.width >= 32 && metadata.height >= 32) {
      pipeline = pipeline.sharpen({ sigma: 0.6, m1: 0.3, m2: 1.4 });
    }
    outputBuffer = await pipeline
      .jpeg({ quality: 88 })
      .toBuffer();
  }

  return `data:${outputMime};base64,${outputBuffer.toString('base64')}`;
}

const app = express();

// SECURITY: trust exactly 1 proxy hop (Render's edge / Cloudflare in front of us).
// Without this, express-rate-limit cannot read the real client IP from X-Forwarded-For
// and throws ERR_ERL_UNEXPECTED_X_FORWARDED_FOR on every /api/* request.
app.set('trust proxy', 1);

// SECURITY: disable framework fingerprint leak
app.disable('x-powered-by');

// SECURITY: HTTP security headers (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy)
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      // Frontend loads: lucide (unpkg), jsbarcode (jsdelivr), qrious/html2canvas/jszip/cropperjs (cdnjs), Google GSI
      "script-src": [
        "'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'",
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net",
        "https://unpkg.com",
        "https://accounts.google.com"
      ],
      // The legacy vanilla-JS frontend uses inline onclick/onsubmit/onload handlers throughout.
      // Without this, every button in the dashboard stops working.
      "script-src-attr": ["'unsafe-inline'"],
      "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com", "https://unpkg.com", "https://accounts.google.com/gsi/style"],
      "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
      "img-src": ["'self'", "data:", "blob:", "https:"],
      "connect-src": ["'self'", "https://accounts.google.com", "https://oauth2.googleapis.com"],
      "frame-src": ["'self'", "https://accounts.google.com"],
      "worker-src": ["'self'", "blob:"],
      "form-action": ["'self'"],
      "frame-ancestors": ["'none'"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"],
      "upgrade-insecure-requests": NODE_ENV === 'production' ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  // Google Sign-In needs to open its own popup/iframe – relax COOP from default
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  frameguard: { action: "deny" },
  hsts: NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false
}));

// SECURITY: Permissions-Policy header
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
});

// SECURITY: Explicit CORS & CSRF Origin Allowlist (shared dynamic Render/env helper)
const DEFAULT_TRUSTED_HOSTS = new Set([
  'valleysecurityserviceagency.in',
  'www.valleysecurityserviceagency.in',
  'valley-security-system1.onrender.com',
  'valley-security-system.onrender.com',
  'localhost',
  '127.0.0.1'
]);

function normalizeHostEntry(raw) {
  const val = String(raw || '').trim().replace(/\/+$/, '');
  if (!val) return '';
  try {
    if (val.includes('://')) {
      return new URL(val).hostname.toLowerCase();
    }
  } catch (_) {}
  return val.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase();
}

function isTrustedOrigin(originHeader, reqHostHeader = '', forwardedHostHeader = '') {
  if (!originHeader || typeof originHeader !== 'string') return false;
  let originUrl;
  try {
    originUrl = new URL(originHeader.trim());
  } catch (_) {
    return false;
  }
  if (!['http:', 'https:'].includes(originUrl.protocol)) return false;

  const originNorm = originUrl.origin.toLowerCase();
  const originHost = originUrl.hostname.toLowerCase();
  const reqHost = normalizeHostEntry(reqHostHeader);
  const fwdHost = normalizeHostEntry(String(forwardedHostHeader || '').split(',')[0]);

  if (reqHost && originHost === reqHost) return true;
  if (fwdHost && originHost === fwdHost) return true;
  if (DEFAULT_TRUSTED_HOSTS.has(originHost)) return true;

  const renderHost = normalizeHostEntry(process.env.RENDER_EXTERNAL_HOSTNAME);
  if (renderHost && originHost === renderHost) return true;

  const renderUrlHost = normalizeHostEntry(process.env.RENDER_EXTERNAL_URL);
  if (renderUrlHost && originHost === renderUrlHost) return true;

  const envEntries = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  for (const entry of envEntries) {
    if (entry.includes('://')) {
      try {
        if (new URL(entry).origin.toLowerCase() === originNorm) return true;
      } catch (_) {}
    } else if (normalizeHostEntry(entry) === originHost) {
      return true;
    }
  }
  return false;
}

app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  const allow = !origin || isTrustedOrigin(origin, req.headers.host, req.headers['x-forwarded-host']);
  callback(null, {
    origin: allow,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true
  });
}));

// SECURITY: HTTP response payload compression
app.use(compression({ threshold: 1024, level: 6 }));

// SECURITY: 10mb limit prevents DoS via huge payloads (photos go through dedicated endpoints)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function validateStringIdArray(ids, { min = 1, max = 500, label = 'employeeIds' } = {}) {
  if (!Array.isArray(ids) || ids.length < min) {
    return { valid: false, error: `No ${label} provided.` };
  }
  if (ids.length > max) {
    return { valid: false, error: `Too many ${label} (maximum ${max} per request).` };
  }
  const clean = [];
  const seen = new Set();
  for (const item of ids) {
    if (typeof item !== 'string' && typeof item !== 'number') {
      return { valid: false, error: `Invalid ID entry in ${label}.` };
    }
    const normalized = String(item).trim();
    if (!normalized || normalized.length > 100) {
      return { valid: false, error: `Invalid or oversized ID in ${label}.` };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      clean.push(normalized);
    }
  }
  if (clean.length < min) {
    return { valid: false, error: `No valid ${label} provided.` };
  }
  return { valid: true, ids: clean };
}

// SECURITY: Same-Origin CSRF guard for cookie-authenticated state-changing requests
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const hasBearer = req.headers?.authorization && req.headers.authorization.startsWith('Bearer ');
  if (!req.cookies?.auth_token || hasBearer) return next();

  const sourceHeader = req.headers.origin || req.headers.referer;
  if (!sourceHeader) return next();

  if (isTrustedOrigin(sourceHeader, req.headers.host, req.headers['x-forwarded-host'])) {
    return next();
  }
  return res.status(403).json({ success: false, error: 'CSRF validation failed: untrusted request origin.' });
});

// SECURITY: HTTP Parameter Pollution (HPP) & prototype-key query defense
app.use((req, res, next) => {
  if (req.query) {
    for (const key of Object.keys(req.query)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) {
        delete req.query[key];
        continue;
      }
      if (Array.isArray(req.query[key])) {
        req.query[key] = req.query[key][req.query[key].length - 1];
      }
    }
  }
  next();
});

// SECURITY: Global Input Sanitization Middleware (strips executable script tags & prototype keys without mangling valid '<' strings or SVG templates)
function sanitizeInput(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    return obj
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<\/?script\b[^>]*>/gi, '')
      .trim();
  }
  if (Array.isArray(obj)) {
    return obj.map(sanitizeInput);
  }
  if (typeof obj === 'object') {
    const clean = {};
    for (const key of Object.keys(obj)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
      clean[key] = sanitizeInput(obj[key]);
    }
    return clean;
  }
  return obj;
}

app.use((req, res, next) => {
  if (req.body !== undefined) {
    req.body = sanitizeInput(req.body);
  }
  next();
});

// SECURITY: rate limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,   // 15 minutes
  max: 5,                     // 5 failed attempts per IP
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many authentication attempts. Try again in 15 minutes.' }
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,        // 1 minute
  max: 600,                   // 600 requests per IP (10 req/s, prevents 429 during normal dashboard navigation)
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Rate limit exceeded. Please slow down.' }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,   // 1 hour
  max: process.env.VSA_TEST_MODE === '1' ? 500 : 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'RATE_LIMITED',
    error: 'Too many registration attempts from this network. Only one application per person is allowed.'
  }
});

const verificationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.VSA_VERIFY_RATE_LIMIT || '30', 10) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    valid: false,
    verdict: 'RATE_LIMITED',
    error: 'Too many verification scans. Please wait a minute and try again.'
  }
});

// Apply general API limiter to /api/* routes, but exclude binary media assets and dedicated verification endpoint
app.use('/api/', (req, res, next) => {
  if (
    req.path.endsWith('/photo') ||
    req.path.endsWith('/signature') ||
    req.path.includes('default-avatar') ||
    req.path.includes('/logo') ||
    req.path === '/verify-card' ||
    req.path === '/cards/verify'
  ) {
    return next();
  }
  return apiLimiter(req, res, next);
});


// --------------------------------------------------------------------------
// KILL SWITCH — Site Enable/Disable State
// --------------------------------------------------------------------------
const devEphemeralKillKey = crypto.randomBytes(32).toString('hex');
const KILL_SWITCH_KEY = checkEnv('KILL_SWITCH_KEY', { fallback: devEphemeralKillKey });
let _siteEnabled = true; // in-memory flag (loaded from DB on startup)

async function loadSiteEnabledFromDb() {
  if (!usePostgres || !pool) return;
  try {
    const res = await pool.query('SELECT "value" FROM settings WHERE key = \'site_enabled\'');
    if (res.rows.length > 0) {
      _siteEnabled = res.rows[0].value === true || res.rows[0].value === 'true';
    } else {
      await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['site_enabled', JSON.stringify(true)]);
      _siteEnabled = true;
    }
    console.log(`🔌 Kill Switch loaded — Site is ${_siteEnabled ? '✅ ENABLED' : '🔴 DISABLED'}`);
  } catch (e) {
    console.warn('⚠️ Could not load kill switch state from DB:', e.message);
  }
}

async function setSiteEnabled(value) {
  _siteEnabled = value;
  if (usePostgres && pool) {
    try {
      await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['site_enabled', JSON.stringify(value)]);
    } catch (e) {
      console.warn('⚠️ Could not persist kill switch state to DB:', e.message);
    }
  }
}

// Generate a signed kill-switch session token (HMAC-SHA256 of a nonce)
function generateKillSwitchSession() {
  const nonce = crypto.randomBytes(32).toString('hex');
  const sig = crypto.createHmac('sha256', KILL_SWITCH_KEY).update(nonce).digest('hex');
  return `${nonce}.${sig}`;
}

// Verify the signed session token — never stores the raw key in the cookie
function isKillSwitchAuthenticated(req) {
  const session = req.cookies ? req.cookies.vsa_kill_session : null;
  if (!session || !session.includes('.')) return false;

  try {
    const dotIdx = session.lastIndexOf('.');
    const nonce = session.substring(0, dotIdx);
    const providedSig = session.substring(dotIdx + 1);
    const expectedSig = crypto.createHmac('sha256', KILL_SWITCH_KEY).update(nonce).digest('hex');

    // Timing-safe comparison of HMAC signatures
    return timingSafeTokenMatch(expectedSig, providedSig);
  } catch (err) {
    return false;
  }
}

// Kill switch control portal
app.get('/kill-switch', async (req, res) => {
  const errorMsg = req.query.error === 'invalid' ? '<div style="color:#ef4444; margin-bottom:20px; font-size:14px; font-weight:600;">⚠️ Invalid Master Key. Please try again.</div>' : '';
  
  // If not authenticated, render login page
  if (!isKillSwitchAuthenticated(req)) {
    return res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VSA Access Portal</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700;800&display=swap" rel="stylesheet">
  <style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{
      font-family:'Outfit',sans-serif;
      min-height:100vh;
      display:flex;
      align-items:center;
      justify-content:center;
      background:linear-gradient(135deg,#0c0f17,#1e2536);
      color:#fff;
    }
    .card{
      padding:40px;
      background:rgba(255,255,255,0.03);
      border:1px solid rgba(255,255,255,0.08);
      border-radius:24px;
      max-width:380px;
      width:92%;
      backdrop-filter:blur(20px);
      box-shadow:0 24px 80px rgba(0,0,0,0.6);
      text-align:center;
    }
    .shield-icon{
      font-size:48px;
      margin-bottom:20px;
      display:inline-block;
    }
    h1{font-size:24px;font-weight:800;margin-bottom:8px;letter-spacing:-0.5px;}
    p{font-size:14px;color:rgba(255,255,255,0.5);margin-bottom:30px;line-height:1.4;}
    .input-group{margin-bottom:20px;text-align:left;}
    label{display:block;font-size:11px;font-weight:700;color:#c8102e;margin-bottom:8px;text-transform:uppercase;letter-spacing:1px;}
    input{
      width:100%;
      padding:14px 18px;
      background:rgba(0,0,0,0.3);
      border:1px solid rgba(255,255,255,0.1);
      border-radius:12px;
      color:#fff;
      font-size:15px;
      font-family:'Outfit',sans-serif;
      transition:all 0.25s ease;
    }
    input:focus{
      outline:none;
      border-color:#c8102e;
      box-shadow:0 0 0 3px rgba(200,16,46,0.25);
    }
    .btn{
      display:block;
      width:100%;
      padding:15px;
      background:linear-gradient(135deg,#c8102e,#980c22);
      border:none;
      border-radius:12px;
      font-size:16px;
      font-weight:700;
      color:#fff;
      cursor:pointer;
      font-family:'Outfit',sans-serif;
      box-shadow:0 6px 20px rgba(200,16,46,0.3);
      transition:transform 0.15s, box-shadow 0.15s;
    }
    .btn:active{transform:scale(0.98);}
    .btn:hover{box-shadow:0 10px 25px rgba(200,16,46,0.45);}
    .footer{margin-top:30px;font-size:10px;color:rgba(255,255,255,0.2);letter-spacing:1.5px;text-transform:uppercase;}
  </style>
</head>
<body>
  <div class="card">
    <div class="shield-icon">🛡️</div>
    <h1>Secure Admin Portal</h1>
    <p>Please enter the Master Key to access the Valley Security Agency Site Control Panel.</p>
    
    ${errorMsg}
    
    <form method="POST" action="/kill-switch/login">
      <div class="input-group">
        <label for="master-key">Master Key</label>
        <input type="password" id="master-key" name="key" placeholder="Enter key" required autocomplete="off">
      </div>
      <button class="btn" type="submit">Verify Access</button>
    </form>
    
    <div class="footer">Salim Ilyas Bhat — Admin Only</div>
  </div>
</body>
</html>`);
  }

  const isOn = _siteEnabled;
  const bg = isOn ? 'linear-gradient(135deg,#071a0f,#0d3320)' : 'linear-gradient(135deg,#1a0505,#3a0a0a)';
  const dotColor = isOn ? '#22c55e' : '#ef4444';
  const dotGlow = isOn ? 'rgba(34,197,94,0.45)' : 'rgba(239,68,68,0.45)';
  const stateText = isOn ? 'LIVE' : 'OFFLINE';

  // Calculate database size info dynamically
  let dbSizeInfo = { used: '0 MB', free: '512 MB', total: '512 MB', percentage: 1 };
  if (usePostgres && pool) {
    try {
      const sizeRes = await pool.query("SELECT pg_database_size('neondb') AS bytes");
      if (sizeRes.rows.length > 0) {
        const bytes = parseInt(sizeRes.rows[0].bytes);
        const limitBytes = 512 * 1024 * 1024; // 512 MB
        const usedMB = (bytes / (1024 * 1024)).toFixed(1);
        const freeMB = Math.max(0, (limitBytes - bytes) / (1024 * 1024)).toFixed(1);
        const percentage = Math.min(100, Math.max(1, Math.round((bytes / limitBytes) * 100)));
        dbSizeInfo = {
          used: `${usedMB} MB`,
          free: `${freeMB} MB`,
          total: '512 MB',
          percentage
        };
      }
    } catch (e) {
      console.error('Error fetching db size in kill switch:', e.message);
    }
  } else {
    try {
      if (fs.existsSync(DB_PATH)) {
        const stats = fs.statSync(DB_PATH);
        const bytes = stats.size;
        const limitBytes = 50 * 1024 * 1024; // 50MB local
        const usedMB = (bytes / (1024 * 1024)).toFixed(2);
        const freeMB = Math.max(0, (limitBytes - bytes) / (1024 * 1024)).toFixed(2);
        const percentage = Math.min(100, Math.max(1, Math.round((bytes / limitBytes) * 100)));
        dbSizeInfo = {
          used: `${usedMB} MB`,
          free: `${freeMB} MB`,
          total: '50 MB',
          percentage
        };
      }
    } catch (e) {}
  }

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VSA Control Panel</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{
      font-family:'Outfit',sans-serif;
      min-height:100vh;
      display:flex;
      align-items:center;
      justify-content:center;
      background:${bg};
      color:#fff;
    }
    .card{
      text-align:center;
      padding:48px 36px 40px;
      background:rgba(255,255,255,0.05);
      border:1px solid rgba(255,255,255,0.1);
      border-radius:32px;
      max-width:360px;
      width:92%;
      backdrop-filter:blur(16px);
      box-shadow:0 24px 80px rgba(0,0,0,0.5);
    }
    .dot{
      width:88px;height:88px;
      border-radius:50%;
      margin:0 auto 22px;
      display:flex;align-items:center;justify-content:center;
      font-size:40px;
      background:rgba(255,255,255,0.05);
      border:3px solid ${dotColor};
      box-shadow:0 0 36px ${dotGlow},0 0 60px ${dotGlow};
    }
    .site-name{font-size:13px;color:rgba(255,255,255,0.4);letter-spacing:2px;text-transform:uppercase;margin-bottom:6px;}
    h1{font-size:22px;font-weight:900;margin-bottom:6px;letter-spacing:-0.5px;}
    .state{
      display:inline-block;
      margin-bottom:32px;
      padding:5px 18px;
      border-radius:50px;
      font-size:13px;
      font-weight:700;
      letter-spacing:2px;
      text-transform:uppercase;
      background:${isOn ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)'};
      color:${dotColor};
      border:1px solid ${isOn ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'};
    }
    .btn{
      display:block;
      width:100%;
      padding:17px;
      border:none;
      border-radius:14px;
      font-size:17px;
      font-weight:800;
      font-family:'Outfit',sans-serif;
      cursor:pointer;
      transition:transform 0.15s,box-shadow 0.15s;
      color:#fff;
      letter-spacing:0.3px;
      margin-top:12px;
    }
    .btn:active{transform:scale(0.97);}
    .btn-kill{
      background:linear-gradient(135deg,#dc2626,#b91c1c);
      box-shadow:0 8px 24px rgba(220,38,38,0.4);
    }
    .btn-kill:hover{box-shadow:0 12px 32px rgba(220,38,38,0.6);}
    .btn-live{
      background:linear-gradient(135deg,#16a34a,#15803d);
      box-shadow:0 8px 24px rgba(22,163,74,0.4);
    }
    .btn-live:hover{box-shadow:0 12px 32px rgba(22,163,74,0.6);}
    .btn-logout{
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(255,255,255,0.12);
      font-size: 14px;
      padding: 10px;
    }
    .btn-logout:hover{background: rgba(255,255,255,0.1);}
    .confirm-txt{
      font-size:12px;
      color:rgba(255,255,255,0.3);
      margin-top:10px;
    }
    .owner{margin-top:28px;font-size:11px;color:rgba(255,255,255,0.2);letter-spacing:1.5px;text-transform:uppercase;}
  </style>
</head>
<body>
  <div class="card">
    <div class="dot">${isOn ? '🟢' : '🔴'}</div>
    <div class="site-name">Valley Security Agency</div>
    <h1>Site Control Panel</h1>
    <div class="state">● ${stateText}</div>
    ${isOn ? `
    <form method="POST" action="/kill-switch/set?enable=false">
      <button class="btn btn-kill" type="submit" onclick="return confirm('Are you sure? This will take the site OFFLINE for everyone.')">🔴&nbsp;&nbsp;Kill Site Now</button>
    </form>
    <div class="confirm-txt">Tap to take the entire site offline</div>
    ` : `
    <form method="POST" action="/kill-switch/set?enable=true">
      <button class="btn btn-live" type="submit">🟢&nbsp;&nbsp;Bring Site Online</button>
    </form>
    <div class="confirm-txt">Tap to restore the site for everyone</div>
    `}
    
    <!-- Dynamic Storage Status Bar (Mobile Phone style) -->
    <div class="storage-card" style="margin-top: 28px; padding: 20px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 20px; text-align: left;">
      <div style="display: flex; justify-content: space-between; font-size: 11px; font-weight: 700; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">
        <span>Database Storage</span>
        <span>${dbSizeInfo.percentage}% Used</span>
      </div>
      <div style="width: 100%; height: 10px; background: rgba(255,255,255,0.05); border-radius: 5px; overflow: hidden; margin-bottom: 12px; position: relative;">
        <div style="width: ${dbSizeInfo.percentage}%; height: 100%; background: linear-gradient(90deg, #c8102e, #ff4d6d); border-radius: 5px; box-shadow: 0 0 10px rgba(200, 16, 46, 0.5);"></div>
      </div>
      <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 600;">
        <div>
          <span style="color: #fff;">${dbSizeInfo.used}</span>
          <span style="color: rgba(255,255,255,0.4); font-size: 11px; font-weight: 500;">used</span>
        </div>
        <div style="text-align: right;">
          <span style="color: #fff;">${dbSizeInfo.free}</span>
          <span style="color: rgba(255,255,255,0.4); font-size: 11px; font-weight: 500;">free of ${dbSizeInfo.total}</span>
        </div>
      </div>
    </div>

    <form method="POST" action="/kill-switch/logout">
      <button class="btn btn-logout" type="submit">Logout Portal</button>
    </form>

    <div class="owner">Salim Ilyas Bhat — Admin Only</div>
  </div>
</body>
</html>`);
});

// Process login to kill-switch portal
app.post('/kill-switch/login', authLimiter, async (req, res) => {
  const { key } = req.body;
  if (!key) {
    return res.redirect('/kill-switch?error=invalid');
  }

  // Secure timing-safe key comparison
  try {
    if (timingSafeTokenMatch(KILL_SWITCH_KEY, key)) {
      // Store a signed HMAC nonce — never store the raw key in the cookie
      const sessionToken = generateKillSwitchSession();
      res.cookie('vsa_kill_session', sessionToken, {
        httpOnly: true,
        secure: NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 4 * 60 * 60 * 1000 // 4 hours
      });
      return res.redirect('/kill-switch');
    }
  } catch (err) {}

  res.redirect('/kill-switch?error=invalid');
});

// Process logout of kill-switch portal
app.post('/kill-switch/logout', (req, res) => {
  res.clearCookie('vsa_kill_session');
  res.redirect('/kill-switch');
});

// Process site enable/disable state
app.post('/kill-switch/set', async (req, res) => {
  if (!isKillSwitchAuthenticated(req)) {
    return res.status(401).send('Unauthorized access to kill switch actions.');
  }
  const enableValue = req.query.enable === 'true';
  await setSiteEnabled(enableValue);
  console.log(`🔌 Kill Switch SET — Site is now ${_siteEnabled ? '✅ ENABLED' : '🔴 DISABLED'}`);
  res.redirect('/kill-switch');
});

// Process legacy toggle route securely
app.post('/kill-switch/toggle', async (req, res) => {
  if (!isKillSwitchAuthenticated(req)) {
    return res.status(401).send('Unauthorized access to kill switch actions.');
  }
  await setSiteEnabled(!_siteEnabled);
  res.redirect('/kill-switch');
});

// Kill switch middleware — destroy connection for ALL traffic when site is disabled
function killSwitchMiddleware(req, res, next) {
  // Always let through: control page & its session routes
  if (
    req.path === '/kill-switch' || 
    req.path === '/kill-switch/login' || 
    req.path === '/kill-switch/logout' || 
    req.path === '/kill-switch/toggle' || 
    req.path === '/kill-switch/set'
  ) {
    return next();
  }
  // Site is disabled — forcibly close TCP connection with no response
  if (!_siteEnabled) {
    return req.socket.destroy();
  }
  next();
}

app.use(killSwitchMiddleware);

// --------------------------------------------------------------------------
// AUTHENTICATION & RBAC MIDDLEWARE
// --------------------------------------------------------------------------
async function resolveAuthenticatedUser(token) {
  const verified = jwt.verify(token, JWT_SECRET);
  let canonicalRole = security.normalizeRole(verified.role);

  if (verified && verified.email) {
    try {
      let dbUserRow = null;
      if (usePostgres && pool) {
        const res = await pool.query('SELECT email, data, is_active FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [verified.email]).catch(async () => {
          return await pool.query('SELECT email, data FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [verified.email]);
        });
        if (res.rows.length > 0) dbUserRow = res.rows[0];
      } else {
        const localDb = readLocalDb();
        const found = (localDb.users || []).find(u => u.email && u.email.toLowerCase() === String(verified.email).toLowerCase());
        if (found) dbUserRow = { email: found.email, data: { role: found.role, name: found.name, active: found.active }, is_active: found.active };
      }

      if (dbUserRow) {
        const uData = typeof dbUserRow.data === 'string' ? JSON.parse(dbUserRow.data) : (dbUserRow.data || {});
        if (dbUserRow.is_active === false || uData.active === false) {
          const err = new Error('User account is deactivated.');
          err.statusCode = 401;
          throw err;
        }
        if (uData.role) {
          canonicalRole = security.normalizeRole(uData.role);
        }
      }
    } catch (lookupErr) {
      if (lookupErr.statusCode === 401) throw lookupErr;
    }
  }

  return {
    ...verified,
    role: verified.role || canonicalRole,
    canonicalRole,
    permissions: security.getPermissionsForRole(canonicalRole)
  };
}

async function authenticateToken(req, res, next) {
  const token = req.cookies?.auth_token || (req.headers?.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Session expired or missing' });
  }

  try {
    req.user = await resolveAuthenticatedUser(token);
    next();
  } catch (err) {
    res.clearCookie('auth_token');
    return res.status(401).json({ success: false, error: err.statusCode === 401 ? err.message : 'Unauthorized: Invalid session' });
  }
}

// Direct dynamic download routes for IUST contact files (Protected Export Only)
app.get('/IUST_Contacts.vcf', authenticateToken, security.requirePermission('employees:export'), async (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="IUST_Contacts.vcf"');

    let emps = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query("SELECT data FROM employees WHERE data->>'department' = 'Islamic University of Science and Technology' ORDER BY (data->>'id') ASC");
      emps = dbRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      emps = (db.employees || []).filter(e => e.department === 'Islamic University of Science and Technology');
    }

    let vcfContent = '';
    emps.forEach(e => {
      const mobile = e.mobile ? String(e.mobile).replace(/\D/g, '') : '';
      const formattedPhone = mobile.length === 10 ? `+91${mobile}` : (mobile ? `+${mobile}` : '');
      const safeName = String(e.name || '').replace(/[\r\n;]/g, ' ').trim();
      const safeId = String(e.id || '').replace(/[\r\n;]/g, ' ').trim();
      if (formattedPhone) {
        vcfContent += `BEGIN:VCARD\nVERSION:3.0\nN:;IUST Guard ${safeName};;;\nFN:IUST Guard ${safeName}\nTEL;TYPE=CELL:${formattedPhone}\nNOTE:Employee ID: ${safeId} | Dept: IUST\nEND:VCARD\n\n`;
      }
    });

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'unknown',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DATA_EXPORT_VCF',
      targetType: 'employee_contacts',
      details: `Exported IUST VCF contacts (${emps.length} records).`,
      req
    });

    return res.send(vcfContent);
  } catch (err) {
    console.error('VCF route error:', err);
    return res.status(500).send('Error generating VCF file');
  }
});

app.get('/IUST_Employees.csv', authenticateToken, security.requirePermission('employees:export'), async (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="IUST_Employees.csv"');

    let emps = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query("SELECT data FROM employees WHERE data->>'department' = 'Islamic University of Science and Technology' ORDER BY (data->>'id') ASC");
      emps = dbRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      emps = (db.employees || []).filter(e => e.department === 'Islamic University of Science and Technology');
    }

    let csvContent = 'ID,Name,Father Name,Mobile,Gender,Address,Photo Upload Link\n';
    emps.forEach(e => {
      const mobile = e.mobile ? String(e.mobile).replace(/\D/g, '') : '';
      const formattedPhone = mobile.length === 10 ? `+91${mobile}` : (mobile ? `+${mobile}` : '');
      const uploadLink = `https://valleysecurityserviceagency.in/upload-photo.html?id=${encodeURIComponent(e.id || '')}`;
      csvContent += [
        escapeCsvCell(e.id),
        escapeCsvCell(e.name),
        escapeCsvCell(e.fatherName),
        escapeCsvCell(formattedPhone),
        escapeCsvCell(e.gender),
        escapeCsvCell(e.currentAddress),
        escapeCsvCell(uploadLink)
      ].join(',') + '\n';
    });

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'unknown',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DATA_EXPORT_CSV',
      targetType: 'employee_contacts',
      details: `Exported IUST Employees CSV (${emps.length} records).`,
      req
    });

    return res.send(csvContent);
  } catch (err) {
    console.error('CSV route error:', err);
    return res.status(500).send('Error generating CSV file');
  }
});

// Redirect middleware for static HTML pages and asset protection
function protectHtmlPages(req, res, next) {
  const reqPathLower = (req.path || '').toLowerCase();

  // Block any attempt to access hidden dot-files or sensitive server extensions
  if (reqPathLower.startsWith('/.') || reqPathLower.includes('/.') || reqPathLower.endsWith('.env') || reqPathLower.endsWith('.sql') || reqPathLower.endsWith('.log') || reqPathLower.endsWith('.yml') || reqPathLower.endsWith('.yaml') || reqPathLower.endsWith('.bak')) {
    return res.status(403).json({ error: 'Access denied: sensitive or hidden path.' });
  }

  // Block unauthenticated direct static file downloads of sensitive data
  if (reqPathLower !== '/manifest.json' && (reqPathLower.endsWith('.vcf') || reqPathLower.endsWith('.csv') || reqPathLower.endsWith('.backup') || reqPathLower.endsWith('.json'))) {
    const token = req.cookies.auth_token;
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized file access.' });
    }
    try {
      jwt.verify(token, JWT_SECRET);
      return next();
    } catch (e) {
      return res.status(401).json({ error: 'Unauthorized file access.' });
    }
  }

  if (reqPathLower.startsWith('/storage/') || reqPathLower === '/storage') {
    return res.status(404).json({ error: 'Not found.' });
  }

  // Bypass protection for API routes and public static asset directories
  if (
    req.path.startsWith('/api') ||
    reqPathLower.startsWith('/fonts/') ||
    reqPathLower.startsWith('/img/') ||
    reqPathLower.startsWith('/lib/')
  ) {
    return next();
  }

  const publicPages = [
    '/login.html', '/register.html', '/upload-photo.html', '/verification.html', '/offline.html',
    '/firm-config.js', '/portrait-studio.js', '/styles.css', '/developer.jpg', '/favicon.png',
    '/manifest.json', '/sw.js',
    '/robots.txt', '/sitemap.xml'
  ];
  const isGoogleVerification = req.path.match(/^\/google[a-f0-9]+\.html$/);
  
  if (publicPages.some(page => reqPathLower.endsWith(page)) || isGoogleVerification) {
    return next();
  }

  const token = req.cookies.auth_token;
  if (!token) {
    return res.redirect('/');
  }

  try {
    jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    res.clearCookie('auth_token');
    return res.redirect('/');
  }
}

app.get('/login', (req, res) => {
  res.redirect('/');
});

// Serve protected dashboard index page with disabled cache headers
const noCacheOptions = {
  headers: {
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Expires': '0'
  }
};

app.get('/', (req, res) => {
  const token = req.cookies.auth_token;
  if (!token) {
    return res.sendFile(path.join(__dirname, 'public', 'login.html'), noCacheOptions);
  }

  try {
    jwt.verify(token, JWT_SECRET);
    res.sendFile(path.join(__dirname, 'public', 'index.html'), noCacheOptions);
  } catch (err) {
    res.clearCookie('auth_token');
    res.sendFile(path.join(__dirname, 'public', 'login.html'), noCacheOptions);
  }
});

app.get('/index.html', protectHtmlPages, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'), noCacheOptions);
});

// Serve public login and other static assets with absolute no-cache headers
app.use(protectHtmlPages);
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  setHeaders: function (res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const basename = path.basename(filePath).toLowerCase();
    const hasVersionQuery = Boolean(res.req && res.req.query && res.req.query.v);
    if (basename === 'sw.js') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else if (basename === 'manifest.json') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=UTF-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (ext === '.html') {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (['.woff2', '.woff', '.ttf', '.eot'].includes(ext) || filePath.includes(path.sep + 'fonts' + path.sep) || filePath.includes(path.sep + 'lib' + path.sep)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
    } else if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico'].includes(ext)) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    } else if ((ext === '.js' || ext === '.css') && hasVersionQuery) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
    } else if (ext === '.js' || ext === '.css') {
      res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  }
}));

// --------------------------------------------------------------------------
// IMAGE SEPARATION & STORAGE MIGRATION
// --------------------------------------------------------------------------
const LEGACY_RED_PLACEHOLDER_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function runImageMigration() {
  console.log('🔄 Running image separation & storage migration check...');
  let migratedCount = 0;

  try {
    if (usePostgres && pool) {
      // Ensure employee_photos table exists
      await pool.query(`
        CREATE TABLE IF NOT EXISTS employee_photos (
          employee_id TEXT PRIMARY KEY,
          photo TEXT,
          signature TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Repair any prior public_register rows saved with the legacy 1x1 red placeholder PNG
      const redPhotosRes = await pool.query(
        'SELECT employee_id FROM employee_photos WHERE photo = $1',
        [LEGACY_RED_PLACEHOLDER_PNG]
      );
      const redPhotoIds = new Set(redPhotosRes.rows.map((r) => r.employee_id));

      // PERFORMANCE FIX: Single query fetches all employees (replaces N+1 pattern)
      const allEmps = await pool.query('SELECT id, data FROM employees ORDER BY id ASC');
      for (const row of allEmps.rows) {
        let emp = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        let modified = false;
        let photoBase64 = null;
        let signatureBase64 = null;

        if (emp.documents) {
          if (emp.documents.photo && emp.documents.photo.startsWith('data:image/')) {
            if (emp.submittedVia === 'public_register' && emp.documents.photo === LEGACY_RED_PLACEHOLDER_PNG) {
              emp.documents.photo = '';
              emp.photoStatus = 'Missing';
              modified = true;
            } else {
              photoBase64 = emp.documents.photo;
              emp.documents.photo = `/api/employees/${row.id}/photo`;
              modified = true;
            }
          }
          if (emp.documents.signature && emp.documents.signature.startsWith('data:image/')) {
            signatureBase64 = emp.documents.signature;
            emp.documents.signature = `/api/employees/${row.id}/signature`;
            modified = true;
          }
        }

        if (redPhotoIds.has(row.id) && emp.submittedVia === 'public_register') {
          await pool.query('DELETE FROM employee_photos WHERE employee_id = $1 AND photo = $2', [row.id, LEGACY_RED_PLACEHOLDER_PNG]);
          if (!emp.documents) emp.documents = {};
          emp.documents.photo = '';
          emp.photoStatus = 'Missing';
          await pool.query('UPDATE employees SET data = $2, updated_at = NOW() WHERE id = $1', [row.id, JSON.stringify(emp)]);
          modified = false;
        }

        if (modified) {
          // Save base64 strings to employee_photos
          if (photoBase64 || signatureBase64) {
            await pool.query(`
              INSERT INTO employee_photos (employee_id, photo, signature)
              VALUES ($1, $2, $3)
              ON CONFLICT (employee_id) DO UPDATE SET
                photo = COALESCE(EXCLUDED.photo, employee_photos.photo),
                signature = COALESCE(EXCLUDED.signature, employee_photos.signature),
                updated_at = NOW()
            `, [row.id, photoBase64, signatureBase64]);
          }

          // Update main employees table
          await pool.query('UPDATE employees SET data = $2, updated_at = NOW() WHERE id = $1', [row.id, JSON.stringify(emp)]);
          migratedCount++;
        }
      }
    } else {
      // Local fallback migration
      const db = readLocalDb();
      const photosDb = readPhotosDb();
      let modified = false;
      let photosModified = false;

      for (const emp of db.employees) {
        let empModified = false;
        let photoBase64 = null;
        let signatureBase64 = null;

        if (emp.documents) {
          if (emp.documents.photo && emp.documents.photo.startsWith('data:image/')) {
            if (emp.submittedVia === 'public_register' && emp.documents.photo === LEGACY_RED_PLACEHOLDER_PNG) {
              emp.documents.photo = '';
              emp.photoStatus = 'Missing';
              empModified = true;
              modified = true;
            } else {
              photoBase64 = emp.documents.photo;
              emp.documents.photo = `/api/employees/${emp.id}/photo`;
              empModified = true;
              modified = true;
            }
          }
          if (emp.documents.signature && emp.documents.signature.startsWith('data:image/')) {
            signatureBase64 = emp.documents.signature;
            emp.documents.signature = `/api/employees/${emp.id}/signature`;
            empModified = true;
            modified = true;
          }
        }

        if (emp.submittedVia === 'public_register' && photosDb[emp.id] && photosDb[emp.id].photo === LEGACY_RED_PLACEHOLDER_PNG) {
          delete photosDb[emp.id];
          photosModified = true;
          if (!emp.documents) emp.documents = {};
          emp.documents.photo = '';
          emp.photoStatus = 'Missing';
          modified = true;
        }

        if (empModified && (photoBase64 || signatureBase64)) {
          if (!photosDb[emp.id]) photosDb[emp.id] = {};
          if (photoBase64) photosDb[emp.id].photo = photoBase64;
          if (signatureBase64) photosDb[emp.id].signature = signatureBase64;
          photosModified = true;
          migratedCount++;
        }
      }

      if (photosModified) {
        writePhotosDb(photosDb);
      }
      if (modified) {
        writeLocalDb(db);
      }
    }
    console.log(`✅ Image separation migration complete. Migrated ${migratedCount} records.`);
  } catch (err) {
    console.error('❌ Image separation migration failed:', err.message);
  }
}

// --------------------------------------------------------------------------
// POSTGRESQL TABLE INIT & AUTO-MIGRATION
// --------------------------------------------------------------------------
async function initDatabase() {
  if (!usePostgres || !pool) return;
  let connected = false;
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await pool.query('SELECT 1');
      connected = true;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 4) {
        const waitMs = attempt * 1500;
        console.warn(`⚠️ PostgreSQL startup probe attempt ${attempt}/4 failed (${err.message}). Retrying in ${waitMs}ms...`);
        await new Promise(r => setTimeout(r, waitMs));
      }
    }
  }
  if (!connected) {
    console.warn('⚠️ PostgreSQL is offline/unreachable. Falling back to local db.json database.');
    console.warn(`Reason: ${lastErr ? lastErr.message : 'unknown'}`);
    usePostgres = false;
    return;
  }
  console.log('✅ PostgreSQL Connection Verified Online');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS employee_photos (
        employee_id TEXT PRIMARY KEY,
        photo TEXT,
        signature TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS clients (
        id SERIAL PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS deployment_projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        data JSONB,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE`);

    await security.initSecuritySchema(pool);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS server_errors (
        id SERIAL PRIMARY KEY,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        message TEXT,
        stack TEXT
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS card_renewals (
        id SERIAL PRIMARY KEY,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        department TEXT,
        renewal_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        validity_years INT NOT NULL,
        fee NUMERIC NOT NULL,
        notes TEXT
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS activity_notifications (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        department TEXT,
        message TEXT NOT NULL,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_activity_notifications_created ON activity_notifications (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_notifications_is_read ON activity_notifications (is_read);
      CREATE INDEX IF NOT EXISTS idx_card_renewals_emp_id ON card_renewals (employee_id);
      CREATE INDEX IF NOT EXISTS idx_employee_photos_updated ON employee_photos (updated_at);
      CREATE INDEX IF NOT EXISTS idx_employees_status ON employees (((data->>'status')));
      CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees (((data->>'department')));
      CREATE INDEX IF NOT EXISTS idx_deployment_projects_slug ON deployment_projects (slug);
      CREATE INDEX IF NOT EXISTS idx_deployment_projects_created ON deployment_projects (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_employees_project_id ON employees (((data->>'deployment_project_id')));
    `);

    console.log('✅ PostgreSQL Database Tables & Indexes Verified/Initialized');

    // Run versioned, idempotent SQL migrations (Phase 2 canonical schema & future migrations)
    await migrator.migrateUp(pool, { logger: console });

    // Check if initial seeding has already been performed in the past
    const seedCheck = await pool.query('SELECT "value" FROM settings WHERE key = \'initial_seeding_done\'');
    if (seedCheck.rows.length > 0 && (seedCheck.rows[0].value === true || seedCheck.rows[0].value === 'true')) {
      console.log('✅ Database already seeded. Skipping initial migration seeding.');
      return;
    }

    console.log('🔄 Seeding database for the first time...');
    const localDb = readLocalDb();

    // 1. Seed settings classifications
    const settingsCheck = await pool.query('SELECT COUNT(*) FROM settings');
    if (parseInt(settingsCheck.rows[0].count, 10) === 0) {
      console.log('🔄 Seeding settings classifications...');
      if (localDb.departments) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['departments', JSON.stringify(localDb.departments)]);
      if (localDb.designations) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['designations', JSON.stringify(localDb.designations)]);
      if (localDb.manpowerTypes) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['manpowerTypes', JSON.stringify(localDb.manpowerTypes)]);
    }

    // 2. Seed users
    const userCheck = await pool.query('SELECT COUNT(*) FROM users');
    if (parseInt(userCheck.rows[0].count, 10) === 0) {
      console.log('🔄 Seeding admin users...');
      for (const u of (localDb.users || [])) {
        let hash = u.password;
        if (!hash.startsWith('$2')) {
          hash = await bcrypt.hash(u.password, BCRYPT_COST);
        }
        await pool.query('INSERT INTO users (email, password, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [
          u.email,
          hash,
          JSON.stringify({ name: u.name, role: u.role, createdAt: u.createdAt })
        ]);
      }
    }

    // 3. Seed templates
    console.log('🔄 Seeding badge templates...');
    for (const t of (localDb.templates || [])) {
      await pool.query('INSERT INTO templates (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [t.id, JSON.stringify(t)]);
    }

    // Seed NIFT template if not present
    const niftCheck = await pool.query("SELECT id FROM templates WHERE id = 'tpl-nift'");
    if (niftCheck.rows.length === 0) {
      console.log('🔄 Seeding NIFT Srinagar badge template...');
      const defaultTplRes = await pool.query("SELECT data FROM templates WHERE id = 'tpl-default'");
      let defaultLogo = 'preset-vsa-logo';
      let defaultSig = 'preset-vsa-sig';
      if (defaultTplRes.rows.length > 0) {
        const defaultData = typeof defaultTplRes.rows[0].data === 'string' 
          ? JSON.parse(defaultTplRes.rows[0].data) 
          : defaultTplRes.rows[0].data;
        defaultLogo = defaultData.logo || defaultLogo;
        defaultSig = defaultData.signature || defaultSig;
      }
      const niftTemplate = {
        id: 'tpl-nift',
        name: 'NIFT Srinagar Template',
        layout: 'vertical',
        font: "'Plus Jakarta Sans', sans-serif",
        backgroundColor: '#ffffff',
        headerBgColor: '#0c2340', // Navy blue
        accentColor: '#dfba5f',   // Gold
        headerText: 'VALLEY SECURITY AGENCY',
        subheaderText: 'NIFT SRINAGAR CAMPUS',
        logoSize: 50,
        headerHeight: 90,
        headerFontSize: 14,
        photoWidth: 85,
        photoHeight: 105,
        qrSize: 70,
        detailsFontSize: 8,
        backgroundImage: '',
        logo: defaultLogo,
        signature: defaultSig,
        fields: {
          photo: true,
          name: false,
          designation: false,
          department: false,
          empid: false,
          father: false,
          phone: false,
          email: false,
          blood: false,
          address: false,
          signature: true,
          qrcode: true,
          barcode: true,
          validity: false
        },
        isVisualTemplate: true
      };
      await pool.query('INSERT INTO templates (id, data) VALUES ($1, $2)', ['tpl-nift', JSON.stringify(niftTemplate)]);
    }

    // Seed office template if not present
    const officeCheck = await pool.query("SELECT id FROM templates WHERE id = 'tpl-office'");
    if (officeCheck.rows.length === 0) {
      console.log('🔄 Seeding Office Staff Pass (office) badge template...');
      const officeTemplate = {
        id: 'tpl-office',
        name: 'office',
        cardTitle: 'ADMIN',
        layout: 'horizontal',
        cardTheme: 'organic-wave',
        photoShape: 'circle',
        nameStyle: 'clean',
        barcodePosition: 'bottom-center',
        font: "'Playfair Display', 'Georgia', serif",
        backgroundColor: '#ffffff',
        headerBgColor: '#7a0c0c',
        accentColor: '#c8102e',
        labelColor: '#64748b',
        valueColor: '#c8102e',
        headerText: 'VALLEY SECURITY AGENCY',
        subheaderText: 'SHAHIDGUNJ SRINAGAR 7889311608',
        logoSize: 42,
        headerHeight: 65,
        headerFontSize: 12,
        photoWidth: 115,
        photoHeight: 115,
        photoTopOffset: 12,
        qrSize: 62,
        detailsFontSize: 8.5,
        nameFontSize: 18,
        designationFontSize: 11,
        rowPadding: 2,
        labelWidth: 38,
        labelValueSpacing: 6,
        logo: 'preset-vsa-logo',
        signature: 'preset-vsa-sig',
        fields: {
          photo: true,
          name: true,
          designation: true,
          department: true,
          empid: true,
          father: true,
          phone: true,
          email: false,
          blood: true,
          address: true,
          signature: true,
          qrcode: true,
          barcode: true,
          validity: true
        },
        fieldOrder: ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone'],
        isVisualTemplate: true
      };
      await pool.query('INSERT INTO templates (id, data) VALUES ($1, $2)', ['tpl-office', JSON.stringify(officeTemplate)]);
    }

    // Auto-compress oversized inline template images (e.g., 580KB tpl-default logo) cleanly with sharp
    try {
      const optRes = await templatesLib.optimizeOversizedTemplates({ usePostgres, pool, readLocalDb, writeLocalDb }, sharp);
      if (optRes.compressedCount > 0) {
        console.log(`⚡ Compressed ${optRes.compressedCount} oversized template asset(s), saved ${Math.round(optRes.savedBytes / 1024)} KB.`);
      }
    } catch (err) {
      console.warn('⚠️ Could not auto-compress PostgreSQL templates:', err.message);
    }

    // 4. Seed clients
    const clientsCheck = await pool.query('SELECT COUNT(*) FROM clients');
    if (parseInt(clientsCheck.rows[0].count, 10) === 0) {
      console.log('🔄 Seeding clients...');
      for (const c of (localDb.clients || [])) {
        await pool.query('INSERT INTO clients (name, data) VALUES ($1, $2) ON CONFLICT DO NOTHING', [c.name, JSON.stringify(c)]);
      }
    }

    // 5. Seed employees
    const employeesCheck = await pool.query('SELECT COUNT(*) FROM employees');
    if (parseInt(employeesCheck.rows[0].count, 10) === 0) {
      console.log('🔄 Seeding employees...');
      for (const emp of (localDb.employees || [])) {
        await pool.query('INSERT INTO employees (id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING', [emp.id, JSON.stringify(emp)]);
      }
    }

    // Clean up target phone number in templates, settings, and employees in PostgreSQL
    await pool.query("UPDATE templates SET data = REPLACE(data::text, '6006495505', '7889311608')::jsonb");
    await pool.query("UPDATE employees SET data = REPLACE(data::text, '6006495505', '7889311608')::jsonb");
    await pool.query('UPDATE settings SET "value" = REPLACE("value"::text, \'6006495505\', \'7889311608\')::jsonb');
    console.log('✅ PostgreSQL database records cleaned (phone number updated)');

    // Mark initial seeding as completed
    await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['initial_seeding_done', JSON.stringify(true)]);
    console.log('✅ Initial database seeding marked completed.');
  } catch (err) {
    console.error('❌ PostgreSQL Initialization Error:', err.message);
  }
}

// --------------------------------------------------------------------------
// API ENDPOINTS
// --------------------------------------------------------------------------

// (Kill switch endpoints are handled above via /kill-switch secret URL)

// 1. Authentication Route (Public)
// 1. Authentication Route (Public) – with strict rate limit, input validation, lockout
const loginAttempts = new Map(); // email -> { count, lockedUntil }
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

function isLockedOut(email) {
  const rec = loginAttempts.get(email);
  if (!rec) return false;
  if (rec.lockedUntil && rec.lockedUntil > Date.now()) return true;
  if (rec.lockedUntil && rec.lockedUntil <= Date.now()) {
    loginAttempts.delete(email);
    return false;
  }
  return false;
}

function sweepLoginAttempts() {
  const now = Date.now();
  for (const [email, rec] of loginAttempts.entries()) {
    if (rec.lockedUntil && rec.lockedUntil <= now) {
      loginAttempts.delete(email);
    }
  }
  if (loginAttempts.size > 1000) {
    loginAttempts.clear();
  }
}

function recordFailedAttempt(email) {
  if (loginAttempts.size > 500) {
    sweepLoginAttempts();
  }
  const rec = loginAttempts.get(email) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = Date.now() + LOCKOUT_MS;
  }
  loginAttempts.set(email, rec);
}

function clearFailedAttempts(email) {
  loginAttempts.delete(email);
}

async function getClassificationsPayload() {
  if (usePostgres && pool) {
    const res = await pool.query(
      'SELECT key, "value" FROM settings WHERE key = ANY($1::text[])',
      [['departments', 'designations', 'manpowerTypes']]
    );
    const byKey = new Map(res.rows.map(r => [r.key, r.value]));
    return {
      departments: byKey.get('departments') || [],
      designations: byKey.get('designations') || [],
      manpowerTypes: byKey.get('manpowerTypes') || []
    };
  }
  const db = readLocalDbSnapshot();
  return {
    departments: db.departments || [],
    designations: db.designations || [],
    manpowerTypes: db.manpowerTypes || []
  };
}

app.get('/api/public/classifications', async (req, res) => {
  try {
    return res.json(await getClassificationsPayload());
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load classifications.' });
  }
});

const PUBLIC_REG_COOKIE_NAME = 'vsa_reg_lock';
const inFlightPublicRegKeys = new Set();

function signPublicRegLock(empId) {
  const payload = Buffer.from(JSON.stringify({ empId: String(empId), ts: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPublicRegLock(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  if (!timingSafeTokenMatch(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed && typeof parsed.empId === 'string' && parsed.empId ? parsed.empId : null;
  } catch (_) {
    return null;
  }
}

function normalizePersonName(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildPublicRegLockKeys({ name, mobile, dob, clientDeviceId, submissionNonce, cookieEmpId }) {
  const keys = [];
  const normName = normalizePersonName(name);
  const mob10 = employeesLib.normalizeMobileDigits(mobile);
  const cleanDob = String(dob || '').trim();

  if (cookieEmpId) keys.push(`ck:${cookieEmpId}`);
  if (clientDeviceId && clientDeviceId.length >= 12) keys.push(`dev:${clientDeviceId}`);
  if (submissionNonce && submissionNonce.length >= 12) keys.push(`nonce:${submissionNonce}`);
  if (normName && cleanDob) keys.push(`nd:${normName}|${cleanDob}`);
  if (normName && mob10.length === 10) keys.push(`nm:${normName}|${mob10}`);
  if (mob10.length === 10 && cleanDob) keys.push(`md:${mob10}|${cleanDob}`);
  return keys;
}

async function findExistingPublicApplication(empCtx, { name, mobile, dob, clientDeviceId, submissionNonce, cookieEmpId }) {
  const normName = normalizePersonName(name);
  const mob10 = employeesLib.normalizeMobileDigits(mobile);
  const cleanDob = String(dob || '').trim();
  const validDevice = clientDeviceId && clientDeviceId.length >= 12 ? clientDeviceId : '';
  const validNonce = submissionNonce && submissionNonce.length >= 12 ? submissionNonce : '';

  let matches = [];
  if (empCtx.usePostgres && empCtx.pool) {
    const qRes = await empCtx.pool.query(
      `SELECT id, data
       FROM employees
       WHERE COALESCE(LOWER(data->>'status'), '') <> 'archived'
         AND COALESCE((data->>'isArchived')::boolean, FALSE) = FALSE
         AND (
           ($1::text <> '' AND id = $1)
           OR ($2::text <> '' AND data->>'clientDeviceId' = $2)
           OR ($3::text <> '' AND data->>'submissionNonce' = $3)
           OR ($4::text <> '' AND $5::text <> '' AND LOWER(regexp_replace(BTRIM(COALESCE(full_name, data->>'fullName', data->>'name', '')), '\\s+', ' ', 'g')) = $4 AND COALESCE(date_of_birth, data->>'dob', '') = $5)
           OR ($4::text <> '' AND $6::text <> '' AND LOWER(regexp_replace(BTRIM(COALESCE(full_name, data->>'fullName', data->>'name', '')), '\\s+', ' ', 'g')) = $4 AND COALESCE(mobile_normalized, right(regexp_replace(COALESCE(data->>'mobile',''), '[^0-9]', '', 'g'), 10)) = $6)
           OR ($6::text <> '' AND $5::text <> '' AND COALESCE(mobile_normalized, right(regexp_replace(COALESCE(data->>'mobile',''), '[^0-9]', '', 'g'), 10)) = $6 AND COALESCE(date_of_birth, data->>'dob', '') = $5)
         )
       LIMIT 5`,
      [cookieEmpId || '', validDevice, validNonce, normName, cleanDob, mob10.length === 10 ? mob10 : '']
    );
    matches = qRes.rows.map(r => (typeof r.data === 'string' ? JSON.parse(r.data) : r.data));
  } else {
    const local = empCtx.readLocalDb();
    matches = (local.employees || []).filter((rec) => {
      if (!rec || !rec.id) return false;
      const st = String(rec.status || '').trim().toLowerCase();
      if (rec.isArchived || st === 'archived') return false;
      if (cookieEmpId && rec.id === cookieEmpId) return true;
      if (validDevice && rec.clientDeviceId === validDevice) return true;
      if (validNonce && rec.submissionNonce === validNonce) return true;
      const rName = normalizePersonName(rec.fullName || rec.name);
      const rMob = employeesLib.normalizeMobileDigits(rec.mobile || rec.mobileNormalized);
      const rDob = String(rec.dob || '').trim();
      if (normName && cleanDob && rName === normName && rDob === cleanDob) return true;
      if (normName && mob10.length === 10 && rName === normName && rMob === mob10) return true;
      if (mob10.length === 10 && cleanDob && rMob === mob10 && rDob === cleanDob) return true;
      return false;
    });
  }

  if (matches.length === 0) return null;
  const existing = matches[0];
  const matchedByCookieOrDevice = Boolean(
    (cookieEmpId && existing.id === cookieEmpId) ||
    (validDevice && existing.clientDeviceId === validDevice) ||
    (validNonce && existing.submissionNonce === validNonce)
  );
  return { existing, matchedByCookieOrDevice };
}

app.post('/api/public/register', registerLimiter, async (req, res) => {
  const acquiredKeys = [];
  try {
    const {
      name, mobile, guardianName, relationType, dob, bloodGroup,
      department, designation, gender, currentAddress, photoBase64,
      deploymentProjectId, deploymentProjectSlug, projectSlug, projectId,
      clientDeviceId, submissionNonce
    } = req.body || {};
    const rawPhoto = photoBase64 || (req.body && req.body.photo);
    
    if (!name || !mobile) {
      return res.status(400).json({ error: 'Name and Mobile number are required.' });
    }

    const cleanMobile = String(mobile).replace(/\D/g, '');
    if (cleanMobile.length < 5) {
      return res.status(400).json({ error: 'Please enter a valid mobile number.' });
    }

    // Lookup tagged deployment project if provided
    const targetProjectIdent = deploymentProjectId || deploymentProjectSlug || projectSlug || projectId;
    let matchedProject = null;
    if (targetProjectIdent) {
      matchedProject = await getDeploymentProject(String(targetProjectIdent));
    }

    const allowedProjectDesignations = matchedProject ? resolveProjectAllowedDesignations(matchedProject) : [];
    let validDesig = designation || (matchedProject && matchedProject.data?.designation) || 'Security Guard';
    if (allowedProjectDesignations.length > 0) {
      const requestedDesig = String(designation || '').trim();
      if (!requestedDesig) {
        validDesig = allowedProjectDesignations[0];
      } else {
        const matchedDesig = allowedProjectDesignations.find(d => d.toLowerCase() === requestedDesig.toLowerCase());
        if (!matchedDesig) {
          return res.status(400).json({
            error: `Invalid designation for this project. Allowed options: ${allowedProjectDesignations.join(', ')}.`
          });
        }
        validDesig = matchedDesig;
      }
    }

    const validDept = department || (matchedProject && matchedProject.data?.department) || (matchedProject && matchedProject.name) || 'Islamic University of Science and Technology';
    const validGender = gender || 'Male';
    const validBlood = bloodGroup || 'O+';

    const cleanDeviceId = String(clientDeviceId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const cleanNonce = String(submissionNonce || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const cookieEmpId = verifyPublicRegLock(req.cookies?.[PUBLIC_REG_COOKIE_NAME]);

    // Acquire per-submission lock keys to prevent concurrent double-submit / spam races
    const lockKeys = buildPublicRegLockKeys({
      name,
      mobile,
      dob,
      clientDeviceId: cleanDeviceId,
      submissionNonce: cleanNonce,
      cookieEmpId
    });
    for (const key of lockKeys) {
      if (inFlightPublicRegKeys.has(key)) {
        return res.status(409).json({
          success: false,
          code: 'ALREADY_APPLIED',
          error: 'Your application is already being processed. Only one application per person is allowed.'
        });
      }
    }
    lockKeys.forEach((key) => {
      inFlightPublicRegKeys.add(key);
      acquiredKeys.push(key);
    });

    // Input sanitization against Stored XSS
    const sanitizeHtml = (str) => {
      if (typeof str !== 'string') return str || '';
      return str.replace(/<[^>]*>/g, '').trim();
    };

    const sanitizedName = sanitizeHtml(name);
    const sanitizedGuardian = sanitizeHtml(guardianName);
    const sanitizedAddress = sanitizeHtml(currentAddress);

    const empCtx = { usePostgres, pool, readLocalDb, writeLocalDb };

    // Prevent one person / device from submitting multiple times
    const priorApplication = await findExistingPublicApplication(empCtx, {
      name: sanitizedName,
      mobile,
      dob,
      clientDeviceId: cleanDeviceId,
      submissionNonce: cleanNonce,
      cookieEmpId
    });
    if (priorApplication) {
      const { existing, matchedByCookieOrDevice } = priorApplication;
      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: 'public-portal',
        actorRole: 'PUBLIC',
        action: 'PUBLIC_REGISTER_REPEAT_BLOCKED',
        targetType: 'employee',
        targetId: existing.id,
        details: `Blocked duplicate self-registration attempt matching ${existing.id}.`,
        req
      });
      const responsePayload = {
        success: false,
        code: 'ALREADY_APPLIED',
        error: 'You have already submitted an application. Only one application per person is allowed.'
      };
      if (matchedByCookieOrDevice) {
        responsePayload.receipt = {
          employeeId: existing.id,
          name: existing.name || '',
          designation: existing.designation || '',
          department: existing.department || '',
          projectName: existing.deployment_project_name || null
        };
      }
      return res.status(409).json(responsePayload);
    }

    // Compress uploaded portrait photograph if present; never fall back to a dummy red placeholder
    let compressedPhoto = '';
    if (rawPhoto) {
      compressedPhoto = await compressImageBase64(rawPhoto, 300, null);
    }

    // --- CREATE PENDING INTAKE RECORD WITH ATOMIC SEQUENCE ID (NEVER OVERWRITE ACTIVE EMPLOYEES) ---
    const empId = await employeesLib.allocateNextEmployeeCode(empCtx);
    const secureToken = crypto.randomBytes(16).toString('hex');

    const empData = employeesLib.normalizeEmployeePayload({
      id: empId,
      name: sanitizedName,
      fullName: sanitizedName,
      mobile,
      fatherName: sanitizedGuardian,
      guardianName: sanitizedGuardian,
      relationType,
      dob,
      bloodGroup: validBlood,
      department: validDept,
      designation: validDesig,
      gender: validGender,
      currentAddress: sanitizedAddress,
      permanentAddress: sanitizedAddress,
      status: 'Pending',
      joiningDate: new Date().toISOString().substring(0, 10),
      cardValidity: 3,
      secureToken,
      submittedVia: 'public_register',
      ...(cleanDeviceId ? { clientDeviceId: cleanDeviceId } : {}),
      ...(cleanNonce ? { submissionNonce: cleanNonce } : {}),
      emergencyContactName: sanitizedGuardian,
      emergencyContactRelation: relationType,
      emergencyContactMobile: mobile,
      photoStatus: compressedPhoto ? 'Available' : 'Missing',
      deployment_project_id: matchedProject ? matchedProject.id : null,
      deployment_project_name: matchedProject ? matchedProject.name : null,
      deployment_project_slug: matchedProject ? matchedProject.slug : null,
      documents: {
        aadhaar: 'Pending Verification',
        policeVerification: 'Pending Verification',
        pan: 'Pending Verification',
        photo: compressedPhoto ? `/api/employees/${empId}/photo` : '',
        signature: ''
      }
    }, null);

    // Multi-signal duplicate check (mobile, Aadhaar, normalized full name + DOB) before inserting
    const dupPreview = await employeesLib.detectEmployeeDuplicates(empCtx, empData, {
      excludeId: empId,
      persistFlag: false
    });
    const duplicateMatchIds = dupPreview.duplicateMatchIds;
    empData.duplicateFlag = dupPreview.duplicateFlag;
    empData.duplicateMatchIds = duplicateMatchIds;

    if (usePostgres && pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('INSERT INTO employees (id, data) VALUES ($1, $2)', [empId, JSON.stringify(empData)]);
        if (compressedPhoto) {
          await client.query(
            `INSERT INTO employee_photos (employee_id, photo, signature)
             VALUES ($1, $2, $3)
             ON CONFLICT (employee_id) DO UPDATE
               SET photo = EXCLUDED.photo,
                   signature = COALESCE(NULLIF(EXCLUDED.signature, ''), employee_photos.signature),
                   updated_at = NOW()`,
            [empId, compressedPhoto, '']
          );
        }
        if (dupPreview.duplicateFlag) {
          await employeesLib.detectEmployeeDuplicates(empCtx, empData, {
            excludeId: empId,
            persistFlag: true,
            client
          });
        }
        await employeesLib.persistEmployeeNormalizedData(empCtx, empData, {
          previousEmp: null,
          action: 'CREATE',
          actorEmail: 'public-portal',
          actorRole: 'PUBLIC',
          sourceEndpoint: 'POST /api/public/register',
          reason: 'SELF_REGISTRATION_INTAKE',
          client
        });
        await cardsLib.issueInitialCardIfMissing(empCtx, empData, {
          client,
          actorEmail: 'public-portal',
          source: 'public_register'
        });
        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } else {
      if (compressedPhoto) {
        const photosDb = readPhotosDb();
        photosDb[empId] = { photo: compressedPhoto, signature: '' };
        writePhotosDb(photosDb);
      }

      const latestDb = readLocalDb();
      latestDb.employees.push(empData);
      writeLocalDb(latestDb);

      if (dupPreview.duplicateFlag) {
        await employeesLib.detectEmployeeDuplicates(empCtx, empData, {
          excludeId: empId,
          persistFlag: true
        });
      }
      await employeesLib.persistEmployeeNormalizedData(empCtx, empData, {
        previousEmp: null,
        action: 'CREATE',
        actorEmail: 'public-portal',
        actorRole: 'PUBLIC',
        sourceEndpoint: 'POST /api/public/register',
        reason: 'SELF_REGISTRATION_INTAKE'
      });
      await cardsLib.issueInitialCardIfMissing(empCtx, empData, {
        actorEmail: 'public-portal',
        source: 'public_register'
      });
    }
    invalidateEmployeeMediaCache(empId);
    if (empData && empData.secureToken) {
      employeeTokenMemoryCache.set(empId, empData.secureToken);
    }

    if (duplicateMatchIds.length > 0) {
      await recordNotification(
        'DUPLICATE_REGISTRATION_FLAGGED',
        empId,
        sanitizedName,
        validDept,
        `New submission ${empId} (${sanitizedName}) matches mobile on ${duplicateMatchIds.join(', ')}. Queued as Pending for admin review.`
      );
    }
    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: 'public-portal',
      actorRole: 'PUBLIC',
      action: duplicateMatchIds.length > 0 ? 'PUBLIC_REGISTER_DUPLICATE_FLAG' : 'PUBLIC_REGISTER_CREATED',
      targetType: 'employee',
      targetId: empId,
      details: duplicateMatchIds.length > 0
        ? `Public registration queued as Pending (${empId}) with duplicate mobile flag matching [${duplicateMatchIds.join(', ')}].`
        : `Public registration queued as Pending (${empId}).`,
      req
    });

    const notifMsg = matchedProject 
      ? `New deployment candidate ${sanitizedName} (${empId}) registered for project ${matchedProject.name}.`
      : `New employee profile created for ${sanitizedName} (${empId}).`;
    await recordNotification('NEW_REGISTRATION', empId, sanitizedName, validDept, notifMsg);

    res.cookie(PUBLIC_REG_COOKIE_NAME, signPublicRegLock(empId), {
      httpOnly: true,
      secure: NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000
    });

    return res.json({ 
      success: true, 
      employeeId: empId,
      projectName: matchedProject ? matchedProject.name : null 
    });
  } catch (err) {
    console.error("Self-registration error:", err);
    return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Internal server error during registration.' });
  } finally {
    acquiredKeys.forEach((key) => inFlightPublicRegKeys.delete(key));
  }
});

// PUBLIC TOKEN-BASED EMPLOYEE LOOKUP
app.get('/api/get-employee-by-token', apiLimiter, async (req, res) => {
  try {
    const { id, token } = req.query || {};
    if (!id || !token) {
      return res.status(400).json({ error: 'Missing employee ID or token.' });
    }

    let emp = null;
    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT data FROM employees WHERE id = $1', [id]);
      if (dbRes.rows.length > 0) {
        emp = typeof dbRes.rows[0].data === 'string' ? JSON.parse(dbRes.rows[0].data) : dbRes.rows[0].data;
      }
    } else {
      const db = readLocalDb();
      emp = db.employees.find(e => e.id === id);
    }

    if (!emp || !timingSafeTokenMatch(emp.secureToken, token)) {
      return res.status(404).json({ error: 'Employee not found or invalid token.' });
    }

    return res.json({
      success: true,
      id: emp.id,
      name: emp.name,
      fatherName: emp.fatherName,
      department: emp.department,
      designation: emp.designation,
      photo: emp.documents?.photo ? `${emp.documents.photo}?token=${emp.secureToken}` : '',
      hasPhoto: emp.photoStatus === 'Available'
    });
  } catch (err) {
    return res.status(500).json({ error: 'Error fetching employee details.' });
  }
});

// PUBLIC TOKEN-BASED PHOTO UPLOAD
app.post('/api/upload-photo-by-token', apiLimiter, async (req, res) => {
  try {
    const { employeeId, token, photoBase64 } = req.body || {};
    if (!employeeId || !token || !photoBase64) {
      return res.status(400).json({ error: 'Missing employeeId, token, or photoBase64.' });
    }

    if (!photoBase64.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Invalid photo format.' });
    }

    let emp = null;
    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT data FROM employees WHERE id = $1', [employeeId]);
      if (dbRes.rows.length > 0) {
        emp = typeof dbRes.rows[0].data === 'string' ? JSON.parse(dbRes.rows[0].data) : dbRes.rows[0].data;
      }
    } else {
      const db = readLocalDb();
      emp = db.employees.find(e => e.id === employeeId);
    }

    if (!emp) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    if (!timingSafeTokenMatch(emp.secureToken, token)) {
      return res.status(403).json({ error: 'Invalid security token for this employee.' });
    }

    const compressedPhoto = await compressImageBase64(photoBase64, 400, null);

    emp.documents = emp.documents || {};
    emp.documents.photo = `/api/employees/${employeeId}/photo`;
    emp.photoStatus = 'Available';
    emp.updatedAt = new Date().toISOString();

    if (usePostgres && pool) {
      await pool.query('INSERT INTO employee_photos (employee_id, photo, signature) VALUES ($1, $2, $3) ON CONFLICT (employee_id) DO UPDATE SET photo = EXCLUDED.photo, updated_at = NOW()', [employeeId, compressedPhoto, ""]);
      await pool.query('UPDATE employees SET data = $1 WHERE id = $2', [JSON.stringify(emp), employeeId]);
    } else {
      const photosDb = readPhotosDb();
      const existingSig = (photosDb[employeeId] && photosDb[employeeId].signature) || (emp.documents && emp.documents.signature) || "";
      photosDb[employeeId] = { photo: compressedPhoto, signature: existingSig };
      writePhotosDb(photosDb);

      const db = readLocalDb();
      const idx = db.employees.findIndex(e => e.id === employeeId);
      if (idx !== -1) {
        db.employees[idx] = emp;
        writeLocalDb(db);
      }
    }
    invalidateEmployeeMediaCache(employeeId);

    await recordNotification('PHOTO_UPLOADED', emp.id, emp.name, emp.department, `Photo uploaded for ${emp.name} (${emp.id}) via self-service link.`);

    return res.json({ success: true, message: 'Photo uploaded and saved successfully!', employeeName: emp.name });
  } catch (err) {
    console.error("Token photo upload error:", err);
    return res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Internal server error during photo upload.' });
  }
});

const ADMIN_PHONE = process.env.ADMIN_WHATSAPP_PHONE || '';

// Helper to send instant WhatsApp alert to configured admin phone
async function sendAdminWhatsAppAlert(type, empId, empName, dept, message) {
  try {
    const apiKey = process.env.CALLMEBOT_API_KEY || '';
    if (!ADMIN_PHONE || !apiKey) {
      return;
    }

    let textMessage = '';
    if (type === 'RECORD_MERGED') {
      textMessage = `🚨 *VSA ALERT: Employee Form MERGED!*\n\n` +
                    `👤 *Name:* ${empName}\n` +
                    `🆔 *ID:* ${empId}\n` +
                    `🏢 *Dept:* ${dept || 'IUST'}\n` +
                    `ℹ️ *Status:* Details & photo merged into existing database record.\n\n` +
                    `🌐 *Live Site:* https://valleysecurityserviceagency.in`;
    } else if (type === 'PHOTO_UPLOADED') {
      textMessage = `📷 *VSA ALERT: Photo Uploaded!*\n\n` +
                    `👤 *Name:* ${empName}\n` +
                    `🆔 *ID:* ${empId}\n` +
                    `🏢 *Dept:* ${dept || 'IUST'}\n` +
                    `ℹ️ *Status:* Photo uploaded via link & card activated!\n\n` +
                    `🌐 *Live Site:* https://valleysecurityserviceagency.in`;
    } else {
      textMessage = `✨ *VSA ALERT: New Employee Registered!*\n\n` +
                    `👤 *Name:* ${empName}\n` +
                    `🆔 *ID:* ${empId}\n` +
                    `🏢 *Dept:* ${dept || 'General'}\n` +
                    `ℹ️ *Status:* ${message}\n\n` +
                    `🌐 *Live Site:* https://valleysecurityserviceagency.in`;
    }

    const encodedText = encodeURIComponent(textMessage);
    const gatewayUrl = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(ADMIN_PHONE)}&text=${encodedText}&apikey=${encodeURIComponent(apiKey)}`;

    const https = require('https');
    const req = https.get(gatewayUrl, (res) => {
      console.log(`📱 WhatsApp notification sent (Status: ${res.statusCode})`);
    });
    req.setTimeout(5000, () => {
      req.destroy();
    });
    req.on('error', (err) => {
      console.error('WhatsApp gateway request failed:', err.message);
    });

  } catch (err) {
    console.error('Failed to send WhatsApp alert:', err.message);
  }
}

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

async function sendAdminTelegramAlert(type, empId, empName, dept, message) {
  try {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
      return;
    }

    let textMessage = '';
    if (type === 'RECORD_MERGED') {
      textMessage = `🚨 VSA ALERT: Employee Form MERGED into Database!\n\n` +
                    `👤 Name: ${empName}\n` +
                    `🆔 ID: ${empId}\n` +
                    `🏢 Dept: ${dept || 'Islamic University of Science and Technology'}\n` +
                    `ℹ️ Status: Form & photo merged into existing ID card.\n\n` +
                    `🌐 Live Site: https://valleysecurityserviceagency.in`;
    } else if (type === 'PHOTO_UPLOADED') {
      textMessage = `📷 VSA ALERT: Photo Uploaded!\n\n` +
                    `👤 Name: ${empName}\n` +
                    `🆔 ID: ${empId}\n` +
                    `🏢 Dept: ${dept || 'IUST'}\n` +
                    `ℹ️ Status: Photo uploaded via link & card activated!\n\n` +
                    `🌐 Live Site: https://valleysecurityserviceagency.in`;
    } else {
      textMessage = `✨ VSA ALERT: New Employee Registered!\n\n` +
                    `👤 Name: ${empName}\n` +
                    `🆔 ID: ${empId}\n` +
                    `🏢 Dept: ${dept || 'General'}\n` +
                    `ℹ️ Status: ${message}\n\n` +
                    `🌐 Live Site: https://valleysecurityserviceagency.in`;
    }

    const encodedText = encodeURIComponent(textMessage);
    const gatewayUrl = `https://api.telegram.org/bot${encodeURIComponent(TELEGRAM_BOT_TOKEN)}/sendMessage?chat_id=${encodeURIComponent(TELEGRAM_CHAT_ID)}&text=${encodedText}`;

    const response = await fetch(gatewayUrl, { signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    console.log(`📱 Telegram Bot API status:`, result.ok === true);
  } catch (err) {
    console.error('Failed to send Telegram alert:', err.message);
  }
}

// Helper to record real-time notifications
async function recordNotification(type, empId, empName, dept, message) {
  try {
    console.log(`🔔 REAL-TIME ALERT [${type}]: ${empName} (${empId}) - ${message}`);

    // Fire outbound push alerts in background (non-blocking for HTTP response)
    sendAdminTelegramAlert(type, empId, empName, dept, message).catch(err => {
      console.warn('Background Telegram push failed:', err.message);
    });
    sendAdminWhatsAppAlert(type, empId, empName, dept, message).catch(err => {
      console.warn('Background WhatsApp push failed:', err.message);
    });

    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO activity_notifications (type, employee_id, employee_name, department, message)
         VALUES ($1, $2, $3, $4, $5)`,
        [type, empId, empName, dept || 'IUST', message]
      );
    } else {
      const db = readLocalDb();
      db.notifications = db.notifications || [];
      db.notifications.unshift({
        id: Date.now(),
        type,
        employee_id: empId,
        employee_name: empName,
        department: dept || 'IUST',
        message,
        is_read: false,
        created_at: new Date().toISOString()
      });
      if (db.notifications.length > 100) db.notifications = db.notifications.slice(0, 100);
      writeLocalDb(db);
    }
  } catch (err) {
    console.error('Notification recording failed:', err.message);
  }
}

// GET /api/notifications - Get unread & recent notifications for admin dashboard
app.get('/api/notifications', authenticateToken, security.requirePermission('employees:read'), apiLimiter, async (req, res) => {
  try {
    let notifications = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT * FROM activity_notifications ORDER BY created_at DESC LIMIT 50');
      notifications = dbRes.rows;
    } else {
      const db = readLocalDb();
      notifications = db.notifications || [];
    }

    const unreadCount = notifications.filter(n => !n.is_read).length;
    return res.json({ success: true, notifications, unreadCount });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

// POST /api/notifications/mark-read - Mark all as read
app.post('/api/notifications/mark-read', authenticateToken, security.requirePermission('employees:read'), apiLimiter, async (req, res) => {
  try {
    if (usePostgres && pool) {
      await pool.query('UPDATE activity_notifications SET is_read = TRUE WHERE is_read = FALSE');
    } else {
      const db = readLocalDb();
      (db.notifications || []).forEach(n => n.is_read = true);
      writeLocalDb(db);
    }
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});

// PROTECTED API VCF DOWNLOAD (Export Permission Required)
app.get('/api/public/iust-vcf', authenticateToken, security.requirePermission('employees:export'), async (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="IUST_Contacts.vcf"');

    let emps = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query("SELECT data FROM employees WHERE data->>'department' = 'Islamic University of Science and Technology' ORDER BY (data->>'id') ASC");
      emps = dbRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      emps = (db.employees || []).filter(e => e.department === 'Islamic University of Science and Technology');
    }

    let vcfContent = '';
    emps.forEach(e => {
      const mobile = e.mobile ? String(e.mobile).replace(/\D/g, '') : '';
      const formattedPhone = mobile.length === 10 ? `+91${mobile}` : (mobile ? `+${mobile}` : '');
      const safeName = String(e.name || '').replace(/[\r\n;]/g, ' ').trim();
      const safeId = String(e.id || '').replace(/[\r\n;]/g, ' ').trim();
      if (formattedPhone) {
        vcfContent += `BEGIN:VCARD\nVERSION:3.0\nN:;IUST Guard ${safeName};;;\nFN:IUST Guard ${safeName}\nTEL;TYPE=CELL:${formattedPhone}\nNOTE:Employee ID: ${safeId} | Dept: IUST\nEND:VCARD\n\n`;
      }
    });

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'unknown',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DATA_EXPORT_VCF',
      targetType: 'employee_contacts',
      details: `Exported /api/public/iust-vcf (${emps.length} records).`,
      req
    });

    return res.send(vcfContent);
  } catch (err) {
    console.error('API VCF error:', err);
    return res.status(500).send('Error generating VCF file');
  }
});

// PROTECTED API CSV DOWNLOAD (Export Permission Required)
app.get('/api/public/iust-csv', authenticateToken, security.requirePermission('employees:export'), async (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="IUST_Employees.csv"');

    let emps = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query("SELECT data FROM employees WHERE data->>'department' = 'Islamic University of Science and Technology' ORDER BY (data->>'id') ASC");
      emps = dbRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      emps = (db.employees || []).filter(e => e.department === 'Islamic University of Science and Technology');
    }

    let csvContent = 'ID,Name,Father Name,Mobile,Gender,Address,Photo Upload Link\n';
    emps.forEach(e => {
      const mobile = e.mobile ? String(e.mobile).replace(/\D/g, '') : '';
      const formattedPhone = mobile.length === 10 ? `+91${mobile}` : (mobile ? `+${mobile}` : '');
      const uploadLink = `https://valleysecurityserviceagency.in/upload-photo.html?id=${encodeURIComponent(e.id || '')}`;
      csvContent += [
        escapeCsvCell(e.id),
        escapeCsvCell(e.name),
        escapeCsvCell(e.fatherName),
        escapeCsvCell(formattedPhone),
        escapeCsvCell(e.gender),
        escapeCsvCell(e.currentAddress),
        escapeCsvCell(uploadLink)
      ].join(',') + '\n';
    });

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'unknown',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DATA_EXPORT_CSV',
      targetType: 'employee_contacts',
      details: `Exported /api/public/iust-csv (${emps.length} records).`,
      req
    });

    return res.send(csvContent);
  } catch (err) {
    console.error('API CSV error:', err);
    return res.status(500).send('Error generating CSV file');
  }
});

app.post('/api/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};

  // Server-side input validation
  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ success: false, error: 'Email and password are required.' });
  }
  const emailTrim = email.trim().toLowerCase();
  if (emailTrim.length === 0 || emailTrim.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
    return res.status(400).json({ success: false, error: 'Invalid email format.' });
  }
  if (password.length === 0 || password.length > 200) {
    return res.status(400).json({ success: false, error: 'Invalid password length.' });
  }

  // Account lockout check
  if (isLockedOut(emailTrim)) {
    return res.status(429).json({
      success: false,
      error: 'Account temporarily locked due to too many failed attempts. Try again in 15 minutes.'
    });
  }

  try {
    let userRecord = null;
    let authSuccess = false;
    let shouldRunFallback = false;

    if (usePostgres && pool) {
      try {
        const dbRes = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [emailTrim]);
        if (dbRes.rows.length > 0) {
          const dbUser = dbRes.rows[0];
          const uData = typeof dbUser.data === 'string' ? JSON.parse(dbUser.data) : (dbUser.data || {});
          const passMatch = await bcrypt.compare(password, dbUser.password);
          if (passMatch) {
            if (dbUser.is_active === false || uData.active === false) {
              await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
                actorEmail: emailTrim,
                actorRole: security.normalizeRole(uData?.role),
                action: 'AUTH_LOGIN_DISABLED_ACCOUNT',
                targetType: 'user',
                targetId: String(dbUser.id),
                details: `Blocked login attempt for disabled user ${emailTrim}.`,
                req
              });
              return res.status(403).json({ success: false, error: 'Account has been deactivated by administrator.' });
            }
            authSuccess = true;
            const rawRole = uData?.role || 'admin';
            const canonicalRole = security.normalizeRole(rawRole);
            userRecord = {
              id: dbUser.id,
              email: dbUser.email,
              name: uData?.name || 'Admin',
              role: rawRole,
              canonicalRole,
              permissions: security.getPermissionsForRole(canonicalRole)
            };
          }
        }
      } catch (err) {
        console.warn('⚠️ Login failed during cloud DB query. Triggering local fallback.', err.message);
        shouldRunFallback = true;
      }
    } else {
      shouldRunFallback = true;
    }

    if (shouldRunFallback) {
      // Local DB Fallback (ONLY used if PostgreSQL is offline/disabled)
      const localDb = readLocalDb();
      const localUser = (localDb.users || []).find(u => u.email && u.email.toLowerCase() === emailTrim);
      if (localUser) {
        let passMatch = false;
        if (localUser.password.startsWith('$2')) {
          passMatch = await bcrypt.compare(password, localUser.password);
        } else {
          // legacy plaintext – migrate to bcrypt on successful match
          passMatch = localUser.password === password;
          if (passMatch) {
            localUser.password = await bcrypt.hash(password, BCRYPT_COST);
            writeLocalDb(localDb);
          }
        }

        if (passMatch) {
          if (localUser.active === false) {
            return res.status(403).json({ success: false, error: 'Account has been deactivated by administrator.' });
          }
          authSuccess = true;
          const canonicalRole = security.normalizeRole(localUser.role);
          userRecord = {
            id: localUser.id || 1,
            email: localUser.email,
            name: localUser.name,
            role: localUser.role,
            canonicalRole,
            permissions: security.getPermissionsForRole(canonicalRole)
          };
        }
      }
    }

    if (authSuccess && userRecord) {
      clearFailedAttempts(emailTrim);

      // JWT session cookie
      const token = jwt.sign(userRecord, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
      res.cookie('auth_token', token, {
        httpOnly: true,
        secure: NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
      });

      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: userRecord.email,
        actorRole: userRecord.canonicalRole,
        action: 'AUTH_LOGIN_SUCCESS',
        targetType: 'user',
        targetId: String(userRecord.id || userRecord.email),
        details: `Successful login as ${userRecord.canonicalRole}.`,
        req
      });

      return res.json({
        success: true,
        user: userRecord,
        message: `Welcome back, ${userRecord.name}!`
      });
    } else {
      recordFailedAttempt(emailTrim);
      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: emailTrim,
        actorRole: 'ANONYMOUS',
        action: 'AUTH_LOGIN_FAILED',
        targetType: 'user',
        targetId: emailTrim,
        details: 'Failed password login attempt.',
        req
      });
      // Generic error – do not reveal which field was wrong
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, error: 'Internal server login error.' });
  }
});

// 2. Logout (Public)
app.post('/api/logout', (req, res) => {
  res.clearCookie('auth_token');
  res.json({ success: true, message: 'Logged out successfully' });
});

// 2B. Current Authenticated User Identity & Permissions
app.get('/api/me', authenticateToken, (req, res) => {
  return res.json({
    success: true,
    user: {
      id: req.user.id || null,
      email: req.user.email || '',
      name: req.user.name || 'User',
      role: req.user.canonicalRole || security.normalizeRole(req.user.role),
      canonicalRole: req.user.canonicalRole || security.normalizeRole(req.user.role),
      permissions: req.user.permissions || security.getPermissionsForRole(req.user.role)
    }
  });
});

// 2C. RBAC Roles Matrix (SUPER_ADMIN Only)
app.get('/api/roles', authenticateToken, security.requirePermission('users:manage'), (req, res) => {
  return res.json({
    success: true,
    roles: Object.values(security.CANONICAL_ROLES)
  });
});

// 2D. User Management API (SUPER_ADMIN Only)
app.get('/api/users', authenticateToken, security.requirePermission('users:manage'), async (req, res) => {
  try {
    let users = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT id, email, data, is_active, created_at FROM users ORDER BY id ASC');
      users = dbRes.rows.map(r => {
        const d = typeof r.data === 'string' ? JSON.parse(r.data) : (r.data || {});
        const role = security.normalizeRole(d.role || 'VIEWER');
        return {
          id: r.id,
          email: r.email,
          name: d.name || r.email,
          role,
          active: r.is_active !== false && d.active !== false,
          createdAt: r.created_at
        };
      });
    } else {
      const db = readLocalDb();
      users = (db.users || []).map((u, idx) => ({
        id: u.id || idx + 1,
        email: u.email,
        name: u.name || u.email,
        role: security.normalizeRole(u.role || 'VIEWER'),
        active: u.active !== false,
        createdAt: u.createdAt || null
      }));
    }
    return res.json({ success: true, users });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to load users.' });
  }
});

app.post('/api/users', authenticateToken, security.requirePermission('users:manage'), async (req, res) => {
  try {
    const { email, name, password, role } = req.body || {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ success: false, error: 'Valid email is required.' });
    }
    if (typeof password !== 'string' || password.length < 10) {
      return res.status(400).json({ success: false, error: 'Password must be at least 10 characters long.' });
    }
    const canonicalRole = security.CANONICAL_ROLES[security.normalizeRole(role)] ? security.normalizeRole(role) : null;
    if (!role || !canonicalRole) {
      return res.status(400).json({ success: false, error: 'Invalid role specified.' });
    }

    const emailTrim = email.trim().toLowerCase();
    const safeName = String(name || emailTrim.split('@')[0]).trim().slice(0, 120);
    const hash = await bcrypt.hash(password, BCRYPT_COST);
    let createdUser = null;

    if (usePostgres && pool) {
      const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [emailTrim]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ success: false, error: 'User with this email already exists.' });
      }
      const userData = { name: safeName, role: canonicalRole, active: true, createdAt: new Date().toISOString() };
      const ins = await pool.query(
        'INSERT INTO users (email, password, data, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id, email, created_at',
        [emailTrim, hash, JSON.stringify(userData)]
      );
      createdUser = { id: ins.rows[0].id, email: ins.rows[0].email, name: safeName, role: canonicalRole, active: true, createdAt: ins.rows[0].created_at };
    } else {
      const db = readLocalDb();
      db.users = db.users || [];
      if (db.users.some(u => u.email && u.email.toLowerCase() === emailTrim)) {
        return res.status(409).json({ success: false, error: 'User with this email already exists.' });
      }
      const nextId = db.users.reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
      createdUser = { id: nextId, email: emailTrim, name: safeName, role: canonicalRole, active: true, createdAt: new Date().toISOString() };
      db.users.push({ ...createdUser, password: hash });
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user.email || 'admin',
      actorRole: req.user.canonicalRole,
      action: 'USER_CREATED',
      targetType: 'user',
      targetId: String(createdUser.id),
      details: `Created user ${emailTrim} with role ${canonicalRole}.`,
      req
    });

    return res.status(201).json({ success: true, user: createdUser });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to create user.' });
  }
});

app.put('/api/users/:id/role', authenticateToken, security.requirePermission('users:manage'), async (req, res) => {
  try {
    const targetId = req.params.id;
    const requestedRole = String(req.body?.role || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (!security.CANONICAL_ROLES[requestedRole]) {
      return res.status(400).json({ success: false, error: 'Invalid RBAC role.' });
    }

    if (usePostgres && pool) {
      const cur = await pool.query('SELECT id, email, data FROM users WHERE id::text = $1', [String(targetId)]);
      if (cur.rows.length === 0) return res.status(404).json({ success: false, error: 'User not found.' });
      const row = cur.rows[0];
      if (req.user.email && row.email.toLowerCase() === req.user.email.toLowerCase() && requestedRole !== 'SUPER_ADMIN') {
        return res.status(400).json({ success: false, error: 'Cannot demote your own active SUPER_ADMIN session.' });
      }
      const uData = typeof row.data === 'string' ? JSON.parse(row.data) : (row.data || {});
      uData.role = requestedRole;
      await pool.query('UPDATE users SET data = $1 WHERE id = $2', [JSON.stringify(uData), row.id]);
    } else {
      const db = readLocalDb();
      const idx = (db.users || []).findIndex(u => String(u.id || '') === String(targetId));
      if (idx === -1) return res.status(404).json({ success: false, error: 'User not found.' });
      if (req.user.email && db.users[idx].email.toLowerCase() === req.user.email.toLowerCase() && requestedRole !== 'SUPER_ADMIN') {
        return res.status(400).json({ success: false, error: 'Cannot demote your own active SUPER_ADMIN session.' });
      }
      db.users[idx].role = requestedRole;
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user.email || 'admin',
      actorRole: req.user.canonicalRole,
      action: 'USER_ROLE_CHANGED',
      targetType: 'user',
      targetId: String(targetId),
      details: `Updated user #${targetId} role to ${requestedRole}.`,
      req
    });

    return res.json({ success: true, role: requestedRole });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update user role.' });
  }
});

app.put('/api/users/:id/status', authenticateToken, security.requirePermission('users:manage'), async (req, res) => {
  try {
    const targetId = req.params.id;
    const active = req.body?.active !== false && req.body?.active !== 'false';

    if (usePostgres && pool) {
      const cur = await pool.query('SELECT id, email, data FROM users WHERE id::text = $1', [String(targetId)]);
      if (cur.rows.length === 0) return res.status(404).json({ success: false, error: 'User not found.' });
      const row = cur.rows[0];
      if (!active && req.user.email && row.email.toLowerCase() === req.user.email.toLowerCase()) {
        return res.status(400).json({ success: false, error: 'Cannot deactivate your own active session.' });
      }
      const uData = typeof row.data === 'string' ? JSON.parse(row.data) : (row.data || {});
      uData.active = active;
      await pool.query('UPDATE users SET data = $1, is_active = $2 WHERE id = $3', [JSON.stringify(uData), active, row.id]);
    } else {
      const db = readLocalDb();
      const idx = (db.users || []).findIndex(u => String(u.id || '') === String(targetId));
      if (idx === -1) return res.status(404).json({ success: false, error: 'User not found.' });
      if (!active && req.user.email && db.users[idx].email.toLowerCase() === req.user.email.toLowerCase()) {
        return res.status(400).json({ success: false, error: 'Cannot deactivate your own active session.' });
      }
      db.users[idx].active = active;
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user.email || 'admin',
      actorRole: req.user.canonicalRole,
      action: active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      targetType: 'user',
      targetId: String(targetId),
      details: `${active ? 'Activated' : 'Deactivated'} user #${targetId}.`,
      req
    });

    return res.json({ success: true, active });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update user status.' });
  }
});

// 2E. Immutable Audit Log Feed (SUPER_ADMIN / ADMIN)
app.get('/api/audit-logs', authenticateToken, security.requirePermission('audit:read'), async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || '100', 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset || '0', 10) || 0);
    const actionFilter = req.query.action ? String(req.query.action).trim() : null;
    const actorFilter = req.query.actor ? String(req.query.actor).trim() : null;
    const targetTypeFilter = req.query.targetType ? String(req.query.targetType).trim() : null;
    const searchFilter = req.query.search ? String(req.query.search).trim() : null;

    if (usePostgres && pool) {
      const params = [];
      const conditions = [];
      if (actionFilter) {
        params.push(actionFilter);
        conditions.push(`action = $${params.length}`);
      }
      if (actorFilter) {
        params.push(`%${actorFilter}%`);
        conditions.push(`COALESCE(admin_email, '') ILIKE $${params.length}`);
      }
      if (targetTypeFilter) {
        params.push(targetTypeFilter);
        conditions.push(`COALESCE(target_type, '') = $${params.length}`);
      }
      if (searchFilter) {
        params.push(`%${searchFilter}%`);
        conditions.push(`(
          COALESCE(details, '') ILIKE $${params.length}
          OR COALESCE(target_id, '') ILIKE $${params.length}
          OR COALESCE(admin_email, '') ILIKE $${params.length}
          OR COALESCE(action, '') ILIKE $${params.length}
        )`);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const totalRes = await pool.query(`SELECT COUNT(*)::int AS total FROM audit_logs ${where}`, params);
      const actionsRes = await pool.query(`SELECT DISTINCT action FROM audit_logs WHERE action IS NOT NULL AND action <> '' ORDER BY action ASC`);
      const pagedParams = [...params, limit, offset];
      const rowsRes = await pool.query(
        `SELECT id, timestamp, admin_email, actor_role, action, target_type, target_id, details, ip_address, metadata
         FROM audit_logs ${where} ORDER BY timestamp DESC, id DESC LIMIT $${pagedParams.length - 1} OFFSET $${pagedParams.length}`,
        pagedParams
      );
      return res.json({
        success: true,
        total: totalRes.rows[0].total,
        limit,
        offset,
        availableActions: actionsRes.rows.map((r) => r.action),
        logs: rowsRes.rows
      });
    } else {
      const db = readLocalDb();
      const allLogs = Array.isArray(db.audit_logs) ? db.audit_logs : [];
      const availableActions = Array.from(new Set(allLogs.map((l) => l.action).filter(Boolean))).sort();
      let logs = allLogs;
      if (actionFilter) logs = logs.filter((l) => l.action === actionFilter);
      if (actorFilter) {
        const needle = actorFilter.toLowerCase();
        logs = logs.filter((l) => String(l.admin_email || '').toLowerCase().includes(needle));
      }
      if (targetTypeFilter) {
        logs = logs.filter((l) => String(l.target_type || '') === targetTypeFilter);
      }
      if (searchFilter) {
        const q = searchFilter.toLowerCase();
        logs = logs.filter((l) =>
          String(l.details || '').toLowerCase().includes(q) ||
          String(l.target_id || '').toLowerCase().includes(q) ||
          String(l.admin_email || '').toLowerCase().includes(q) ||
          String(l.action || '').toLowerCase().includes(q)
        );
      }
      return res.json({
        success: true,
        total: logs.length,
        limit,
        offset,
        availableActions,
        logs: logs.slice(offset, offset + limit)
      });
    }
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve audit logs.' });
  }
});

// Google Authentication Helper Function
function verifyGoogleToken(token) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`;
    const req = https.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode === 200) {
            resolve(parsed);
          } else {
            reject(new Error(parsed.error_description || parsed.error || 'Failed to verify token'));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    req.setTimeout(5000, () => {
      req.destroy(new Error('Google token verification timeout (5s)'));
    });
    req.on('error', (err) => {
      reject(err);
    });
  });
}

// Google Authentication Endpoints
app.get('/api/auth/google-client-id', (req, res) => {
  res.json({ clientId: process.env.GOOGLE_CLIENT_ID || null });
});

app.post('/api/auth/google-login', authLimiter, async (req, res) => {
  const { token } = req.body;
  const clientId = process.env.GOOGLE_CLIENT_ID;

  if (!clientId) {
    return res.status(500).json({ success: false, error: 'Google Login is not configured on the server.' });
  }

  if (!token) {
    return res.status(400).json({ success: false, error: 'Google token is required.' });
  }

  try {
    const payload = await verifyGoogleToken(token);

    // Verify issuer
    const validIssuers = ['https://accounts.google.com', 'accounts.google.com'];
    if (!validIssuers.includes(payload.iss)) {
      return res.status(401).json({ success: false, error: 'Access Denied: Invalid token issuer.' });
    }

    // Verify audience
    if (payload.aud !== clientId) {
      return res.status(401).json({ success: false, error: 'Access Denied: Invalid audience.' });
    }

    // Verify email verification status
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      return res.status(401).json({ success: false, error: 'Access Denied: Google email is not verified.' });
    }

    // Authorize primary owner email OR any active registered staff account in RBAC users table
    const emailNorm = String(payload.email || '').trim().toLowerCase();
    const ownerEmail = 'vllscrtservice@gmail.com';
    let dbUserRow = null;

    if (usePostgres && pool) {
      const uRes = await pool.query(
        'SELECT email, data, is_active FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [emailNorm]
      ).catch(async () => {
        return await pool.query('SELECT email, data FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [emailNorm]);
      });
      if (uRes.rows.length > 0) dbUserRow = uRes.rows[0];
    } else {
      const db = readLocalDb();
      const found = (db.users || []).find(u => u.email && u.email.toLowerCase() === emailNorm);
      if (found) {
        dbUserRow = {
          email: found.email,
          data: { role: found.role, name: found.name, active: found.active },
          is_active: found.active
        };
      }
    }

    if (!dbUserRow && emailNorm !== ownerEmail) {
      return res.status(403).json({
        success: false,
        error: `Access Denied: Google account (${payload.email}) is not registered in RBAC User Management.`
      });
    }

    let resolvedRole = emailNorm === ownerEmail ? 'SUPER_ADMIN' : 'VIEWER';
    let resolvedName = payload.name || (emailNorm === ownerEmail ? 'Salim Bhat' : emailNorm);

    if (dbUserRow) {
      const uData = typeof dbUserRow.data === 'string' ? JSON.parse(dbUserRow.data) : (dbUserRow.data || {});
      if (dbUserRow.is_active === false || uData.active === false) {
        return res.status(403).json({
          success: false,
          error: `Access Denied: Account (${payload.email}) has been deactivated by an administrator.`
        });
      }
      if (uData.role) {
        resolvedRole = security.normalizeRole(uData.role);
      }
      if (uData.name && !payload.name) {
        resolvedName = uData.name;
      }
    }

    const userRecord = {
      email: payload.email,
      name: resolvedName,
      role: resolvedRole,
      canonicalRole: resolvedRole,
      permissions: security.getPermissionsForRole(resolvedRole)
    };

    const sessionToken = jwt.sign(userRecord, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
    res.cookie('auth_token', sessionToken, {
      httpOnly: true,
      secure: NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    });

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: userRecord.email,
      actorRole: resolvedRole,
      action: 'AUTH_GOOGLE_LOGIN_SUCCESS',
      targetType: 'user',
      targetId: userRecord.email,
      details: `Authenticated via Google OAuth with role ${resolvedRole}.`,
      req
    });

    return res.json({
      success: true,
      user: userRecord,
      message: `Welcome back, ${userRecord.name} (signed in via Google)!`
    });

  } catch (error) {
    console.error('Google login verification error:', error);
    return res.status(401).json({ success: false, error: error.message || 'Failed to authenticate with Google.' });
  }
});


// Helper to check if current request has an authenticated session cookie or Bearer token
function isAdmin(req) {
  const token = req.cookies?.auth_token || (req.headers?.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
  if (!token) return false;
  try {
    const verified = jwt.verify(token, JWT_SECRET);
    const canonicalRole = security.normalizeRole(verified.role);
    req.user = { ...verified, canonicalRole, permissions: security.getPermissionsForRole(canonicalRole) };
    return true;
  } catch (err) {
    return false;
  }
}

// Helper to verify if the request has access to the employee's photo/signature
async function verifyImageAccess(req, res, empId) {
  const token = req.cookies?.auth_token || (req.headers?.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
  if (token) {
    try {
      const authedUser = await resolveAuthenticatedUser(token);
      if (authedUser && security.hasPermission(authedUser.canonicalRole, 'employees:read')) {
        req.user = authedUser;
        return true;
      }
    } catch (_) {
      // Stale/revoked JWT must not crash QR token verification fallback
    }
  }

  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken.length > 0) {
    let secureToken = employeeTokenMemoryCache.get(empId);
    let empData = null;
    if (!secureToken) {
      try {
        if (usePostgres && pool) {
          const dbRes = await pool.query('SELECT data, secure_token FROM employees WHERE id = $1', [empId]);
          if (dbRes.rows.length > 0) {
            empData = typeof dbRes.rows[0].data === 'string' ? JSON.parse(dbRes.rows[0].data) : dbRes.rows[0].data;
            if (empData && !empData.secureToken && dbRes.rows[0].secure_token) {
              empData.secureToken = dbRes.rows[0].secure_token;
            }
          }
        } else {
          const db = readLocalDbSnapshot();
          empData = db.employees.find(e => e.id === empId);
        }
      } catch (err) {
        console.warn('⚠️ verifyImageAccess failed during cloud DB query. Falling back to local JSON.', err.message);
        const db = readLocalDbSnapshot();
        empData = db.employees.find(e => e.id === empId);
      }
      if (empData && empData.secureToken) {
        secureToken = empData.secureToken;
        if (!String(secureToken).startsWith('revoked-')) {
          employeeTokenMemoryCache.set(empId, secureToken);
        }
      }
    }
    if (secureToken && !String(secureToken).startsWith('revoked-') && timingSafeTokenMatch(secureToken, queryToken)) {
      const tokenValid = await cardsLib.isTokenAuthorizedForEmployee({ usePostgres, pool, readLocalDb: readLocalDbSnapshot }, empId, queryToken, empData);
      if (tokenValid) return true;
      employeeTokenMemoryCache.delete(empId);
    }
  }
  return false;
}

// Pre-flight CORS handler for photo route
app.options('/api/employees/:id/photo', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  return res.sendStatus(204);
});

const DEFAULT_AVATAR_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300">
        <rect width="300" height="300" fill="#181a24"/>
        <circle cx="150" cy="115" r="55" fill="#cfa15c"/>
        <path d="M65 260 c0-55 45-75 85-75 s85 20 85 75" fill="#cfa15c"/>
      </svg>`
);
const DEFAULT_AVATAR_ETAG = `"${crypto.createHash('sha1').update(DEFAULT_AVATAR_SVG).digest('hex').slice(0, 16)}"`;

function sendCachedMedia(req, res, buffer, mimeType, etag, extraHeaders = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (etag) res.setHeader('ETag', etag);
  for (const [key, val] of Object.entries(extraHeaders)) {
    res.setHeader(key, val);
  }
  if (etag && req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }
  res.setHeader('Content-Type', mimeType);
  return res.send(buffer);
}

// Serving binary photo (In-Memory Cached & CORS Unlocked)
app.get('/api/employees/:id/photo', async (req, res) => {
  const empId = req.params.id;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  try {
    const hasAccess = await verifyImageAccess(req, res, empId);
    if (!hasAccess) {
      return res.status(401).json({ error: 'Unauthorized image access.' });
    }

    const svgHeaders = { 'Content-Security-Policy': "default-src 'none'; sandbox" };

    // 1. Fast path: check in-memory photo cache
    if (employeePhotoMemoryCache.has(empId)) {
      const cached = employeePhotoMemoryCache.get(empId);
      if (!cached) {
        return sendCachedMedia(req, res, DEFAULT_AVATAR_SVG, 'image/svg+xml', DEFAULT_AVATAR_ETAG, svgHeaders);
      }
      return sendCachedMedia(req, res, cached.buffer, cached.mimeType, cached.etag);
    }

    // 2. Slow path: load from database and populate bounded LRU cache
    let base64Str = null;
    try {
      if (usePostgres && pool) {
        const dbRes = await pool.query('SELECT photo FROM employee_photos WHERE employee_id = $1', [empId]);
        if (dbRes.rows.length > 0) base64Str = dbRes.rows[0].photo;
      } else {
        const photosDb = readPhotosDbSnapshot();
        if (photosDb[empId]) base64Str = photosDb[empId].photo;
      }
    } catch (err) {
      console.warn('⚠️ Serving photo failed during cloud DB query. Falling back to local JSON.', err.message);
      const photosDb = readPhotosDbSnapshot();
      if (photosDb[empId]) base64Str = photosDb[empId].photo;
    }

    const parsed = parseDataUriMediaBuffer(base64Str);
    if (!parsed) {
      employeePhotoMemoryCache.set(empId, null);
      return sendCachedMedia(req, res, DEFAULT_AVATAR_SVG, 'image/svg+xml', DEFAULT_AVATAR_ETAG, svgHeaders);
    }

    employeePhotoMemoryCache.set(empId, parsed);
    return sendCachedMedia(req, res, parsed.buffer, parsed.mimeType, parsed.etag);
  } catch (e) {
    console.error('Error serving photo:', e);
    return res.status(500).json({ error: 'Failed to serve photo.' });
  }
});

app.get('/api/employees/default-avatar.svg', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  return sendCachedMedia(req, res, DEFAULT_AVATAR_SVG, 'image/svg+xml', DEFAULT_AVATAR_ETAG, {
    'Content-Security-Policy': "default-src 'none'; sandbox"
  });
});

// Pre-flight CORS handler for signature route
app.options('/api/employees/:id/signature', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  return res.sendStatus(204);
});

// Serving binary signature (In-Memory Cached & CORS Unlocked)
app.get('/api/employees/:id/signature', async (req, res) => {
  const empId = req.params.id;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  try {
    const hasAccess = await verifyImageAccess(req, res, empId);
    if (!hasAccess) {
      return res.status(401).json({ error: 'Unauthorized signature access.' });
    }

    // 1. Fast path: check in-memory signature cache
    if (employeeSignatureMemoryCache.has(empId)) {
      const cached = employeeSignatureMemoryCache.get(empId);
      if (!cached) {
        return res.status(404).json({ error: 'Signature not found.' });
      }
      return sendCachedMedia(req, res, cached.buffer, cached.mimeType, cached.etag);
    }

    // 2. Slow path: query DB and populate bounded LRU cache
    let base64Str = null;
    try {
      if (usePostgres && pool) {
        const dbRes = await pool.query('SELECT signature FROM employee_photos WHERE employee_id = $1', [empId]);
        if (dbRes.rows.length > 0) base64Str = dbRes.rows[0].signature;
      } else {
        const photosDb = readPhotosDbSnapshot();
        if (photosDb[empId]) base64Str = photosDb[empId].signature;
      }
    } catch (err) {
      console.warn('⚠️ Serving signature failed during cloud DB query. Falling back to local JSON.', err.message);
      const photosDb = readPhotosDbSnapshot();
      if (photosDb[empId]) base64Str = photosDb[empId].signature;
    }

    const parsed = parseDataUriMediaBuffer(base64Str);
    if (!parsed) {
      employeeSignatureMemoryCache.set(empId, null);
      return res.status(404).json({ error: 'Signature not found.' });
    }

    employeeSignatureMemoryCache.set(empId, parsed);
    return sendCachedMedia(req, res, parsed.buffer, parsed.mimeType, parsed.etag);
  } catch (e) {
    console.error('Error serving signature:', e);
    return res.status(500).json({ error: 'Failed to serve signature.' });
  }
});

// 2B. Lightweight Employee Dashboard & Filter Metrics (avoids loading entire JSONB table at startup)
app.get('/api/employees/summary-metrics', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  try {
    const startMs = Date.now();
    const empCtx = { usePostgres, pool, readLocalDb: readLocalDbSnapshot, writeLocalDb };
    const metrics = await analyticsLib.getSummaryMetrics(empCtx);
    return res.json({
      success: true,
      queryTimeMs: Date.now() - startMs,
      ...metrics
    });
  } catch (err) {
    console.error('Error building employee summary metrics:', err);
    return res.status(500).json({ error: 'Failed to load employee summary metrics.' });
  }
});

// 2B-1. Phase 8 Authoritative Dashboard & Workforce SQL Analytics Overview
app.get('/api/analytics/overview', authenticateToken, security.requirePermission('analytics:read'), async (req, res) => {
  try {
    const empCtx = { usePostgres, pool, readLocalDb: readLocalDbSnapshot, writeLocalDb };
    const overview = await analyticsLib.getAnalyticsOverview(empCtx);
    return res.json({
      success: true,
      ...overview
    });
  } catch (err) {
    console.error('Error building Phase 8 analytics overview:', err);
    return res.status(500).json({ error: 'Failed to load analytics overview.' });
  }
});

// 2B-2. Complete Employee Relational Profile (overview, addresses, assignments, status history, renewals, duplicates, audits, private documents)
app.get('/api/employees/:id/profile', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  try {
    const empId = req.params.id;
    const empCtx = { usePostgres, pool, readLocalDb: readLocalDbSnapshot, writeLocalDb };
    const actorRole = req.user?.canonicalRole || 'VIEWER';
    const profile = await employeesLib.getEmployeeFullProfile(empCtx, empId, actorRole);
    if (!profile) {
      return res.status(404).json({ error: 'Employee not found.' });
    }
    const cardData = await cardsLib.getEmployeeCards(empCtx, empId);

    let employeeDocuments = [];
    let documentCategories = [];
    if (security.hasPermission(actorRole, 'documents:read')) {
      [documentCategories, employeeDocuments] = await Promise.all([
        documentStorage.listDocumentCategories(empCtx),
        documentStorage.listEmployeeDocuments(empCtx, empId, { includeHistory: true })
      ]);
      employeeDocuments = employeeDocuments.map(({ storagePath: _omit, storedFilename: _omitFn, ...safeDoc }) => safeDoc);
    }

    return res.json({
      success: true,
      ...profile,
      idCards: cardData.cards,
      cardRevocations: cardData.revocations,
      cardVerifications: cardData.verifications,
      activeCard: cardData.activeCard,
      documentCategories,
      employeeDocuments
    });
  } catch (err) {
    console.error('Error loading full employee profile:', err);
    return res.status(500).json({ error: 'Failed to retrieve employee profile.' });
  }
});

// 2B-3. Phase 7 (P7-01): Private Employee Document Vault, Magic-Byte Validator & Short-Lived Signed URLs
function buildSignedDocumentUrl(doc, ttlSeconds = 120, disposition = 'inline') {
  if (!doc || !doc.hasBinaryFile || !doc.docUid) return null;
  const signed = documentStorage.createSignedDownloadToken({
    docUid: doc.docUid,
    employeeId: doc.employeeId,
    versionNumber: doc.versionNumber,
    ttlSeconds,
    disposition,
    signingSecret: JWT_SECRET
  });
  return {
    url: `/api/documents/${encodeURIComponent(doc.docUid)}/file?sig=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt,
    ttlSeconds: signed.ttlSeconds
  };
}

function toPublicDocumentDto(doc) {
  if (!doc) return null;
  const { storagePath: _omitPath, storedFilename: _omitStored, ...safe } = doc;
  return safe;
}

app.get('/api/document-categories', authenticateToken, security.requirePermission('documents:read'), async (req, res) => {
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const categories = await documentStorage.listDocumentCategories(ctx);
    return res.json({ success: true, categories });
  } catch (err) {
    console.error('Error listing document categories:', err);
    return res.status(500).json({ error: 'Failed to load document categories.' });
  }
});

app.get('/api/employees/:id/documents', authenticateToken, security.requirePermission('documents:read'), async (req, res) => {
  try {
    const empId = req.params.id;
    const includeHistory = req.query.includeHistory !== 'false';
    const categoryCode = req.query.categoryCode ? String(req.query.categoryCode).trim() : null;
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };

    const [categories, docs] = await Promise.all([
      documentStorage.listDocumentCategories(ctx),
      documentStorage.listEmployeeDocuments(ctx, empId, { includeHistory, categoryCode })
    ]);

    const mapped = docs.map((d) => {
      const dto = toPublicDocumentDto(d);
      const signed = d.hasBinaryFile ? buildSignedDocumentUrl(d, 120, 'inline') : null;
      return {
        ...dto,
        signedUrl: signed ? signed.url : null,
        signedUrlExpiresAt: signed ? signed.expiresAt : null
      };
    });

    return res.json({
      success: true,
      employeeId: empId,
      categories,
      documents: mapped,
      currentDocuments: mapped.filter((d) => d.isCurrent)
    });
  } catch (err) {
    console.error('Error listing employee documents:', err);
    return res.status(500).json({ error: 'Failed to retrieve employee documents.' });
  }
});

app.post(
  '/api/employees/:id/documents',
  authenticateToken,
  security.requirePermission('documents:write'),
  express.raw({ type: 'multipart/form-data', limit: '12mb' }),
  async (req, res) => {
    try {
      const empId = req.params.id;
      const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
      const parsed = documentStorage.parseUploadPayload(req);

      const created = await documentStorage.uploadEmployeeDocument(ctx, {
        employeeId: empId,
        categoryCode: parsed.categoryCode,
        buffer: parsed.buffer,
        originalFilename: parsed.originalFilename,
        declaredMime: parsed.declaredMime,
        issuedBy: parsed.issuedBy,
        expiresAt: parsed.expiresAt,
        notes: parsed.notes,
        initialStatus: parsed.initialStatus,
        actorEmail: req.user?.email || 'system',
        actorRole: req.user?.canonicalRole || 'ADMIN'
      });

      await security.recordAuditLog(ctx, {
        actorEmail: req.user?.email || 'system',
        actorRole: req.user?.canonicalRole || 'ADMIN',
        action: 'DOCUMENT_UPLOADED',
        targetType: 'employee_document',
        targetId: created.docUid,
        details: `Uploaded '${created.categoryCode}' v${created.versionNumber} for ${empId} (${created.detectedFormat}, ${created.byteSize} bytes).`,
        metadata: {
          employeeId: empId,
          categoryCode: created.categoryCode,
          versionNumber: created.versionNumber,
          sha256: created.sha256Checksum
        },
        req
      });

      const signed = buildSignedDocumentUrl(created, 120, 'inline');
      return res.status(201).json({
        success: true,
        document: toPublicDocumentDto(created),
        signedUrl: signed ? signed.url : null,
        signedUrlExpiresAt: signed ? signed.expiresAt : null
      });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) console.error('Error uploading employee document:', err);
      return res.status(status).json({ error: err.message || 'Failed to upload document.', code: err.code || undefined });
    }
  }
);

app.post('/api/employees/:id/documents/:categoryCode/status', authenticateToken, security.requirePermission('documents:verify'), async (req, res) => {
  try {
    const empId = req.params.id;
    const categoryCode = String(req.params.categoryCode || '').trim();
    const body = req.body || {};
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };

    const updated = await documentStorage.setCategoryDocumentStatus(ctx, empId, categoryCode, {
      status: body.status,
      rejectionReason: body.rejectionReason,
      notes: body.notes,
      expiresAt: body.expiresAt,
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN'
    });
    if (!updated) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DOCUMENT_STATUS_UPDATED',
      targetType: 'employee_document',
      targetId: updated.docUid,
      details: `Set ${empId} '${categoryCode}' v${updated.versionNumber} status to ${updated.status}.`,
      req
    });

    return res.json({ success: true, document: toPublicDocumentDto(updated) });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update category document status.' });
  }
});

async function handleDocumentStatusUpdate(req, res) {
  try {
    const docUid = req.params.docUid;
    const body = req.body || {};
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const updated = await documentStorage.updateDocumentStatus(ctx, docUid, {
      status: body.status,
      rejectionReason: body.rejectionReason,
      notes: body.notes,
      expiresAt: body.expiresAt,
      actorEmail: req.user?.email || 'system'
    });
    if (!updated) {
      return res.status(404).json({ error: 'Document not found.' });
    }

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DOCUMENT_STATUS_UPDATED',
      targetType: 'employee_document',
      targetId: updated.docUid,
      details: `Updated document ${docUid} (${updated.categoryCode} v${updated.versionNumber}) status to ${updated.status}.`,
      req
    });

    return res.json({ success: true, document: toPublicDocumentDto(updated) });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update document verification status.' });
  }
}

app.patch('/api/documents/:docUid/status', authenticateToken, security.requirePermission('documents:verify'), handleDocumentStatusUpdate);
app.post('/api/documents/:docUid/status', authenticateToken, security.requirePermission('documents:verify'), handleDocumentStatusUpdate);

app.get('/api/documents/:docUid/signed-url', authenticateToken, security.requirePermission('documents:read'), async (req, res) => {
  try {
    const docUid = req.params.docUid;
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const doc = await documentStorage.getDocumentByUid(ctx, docUid);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    if (!doc.hasBinaryFile) {
      return res.status(404).json({ error: 'No binary file attached to this document record.' });
    }

    const reqTtl = parseInt(req.query.ttl || '120', 10);
    const safeTtl = Number.isFinite(reqTtl) ? Math.max(1, Math.min(900, reqTtl)) : 120;
    const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';
    const signed = buildSignedDocumentUrl(doc, safeTtl, disposition);

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DOCUMENT_SIGNED_URL_ISSUED',
      targetType: 'employee_document',
      targetId: doc.docUid,
      details: `Issued ${safeTtl}s signed download URL for ${doc.employeeId} (${doc.categoryCode} v${doc.versionNumber}).`,
      req
    });

    return res.json({
      success: true,
      docUid: doc.docUid,
      signedUrl: signed.url,
      expiresAt: signed.expiresAt,
      ttlSeconds: signed.ttlSeconds
    });
  } catch (err) {
    console.error('Error generating signed document URL:', err);
    return res.status(500).json({ error: 'Failed to generate signed document URL.' });
  }
});

app.get('/api/documents/:docUid/file', async (req, res) => {
  try {
    const docUid = req.params.docUid;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

    if (sig) {
      const checkSig = documentStorage.verifySignedDownloadToken(sig, { docUid, signingSecret: JWT_SECRET });
      if (!checkSig.valid) {
        return res.status(403).json({
          error: checkSig.reason === 'SIGNED_URL_EXPIRED'
            ? 'Signed document URL has expired.'
            : 'Invalid or tampered document download signature.',
          code: checkSig.reason
        });
      }
      req._docDisposition = checkSig.payload?.disp === 'attachment' ? 'attachment' : 'inline';
    } else {
      // Un-signed access is strictly denied for unauthenticated users (401) and non-HR roles (403)
      const token = req.cookies?.auth_token || (req.headers?.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
      if (!token) {
        return res.status(401).json({ error: 'Unauthorized: Authentication or valid signed URL required.' });
      }
      let authed = null;
      try {
        authed = await resolveAuthenticatedUser(token);
      } catch (_) {}
      if (!authed) {
        return res.status(401).json({ error: 'Unauthorized: Invalid session token.' });
      }
      if (!security.hasPermission(authed.canonicalRole, 'documents:read')) {
        return res.status(403).json({ error: `Forbidden: Role '${authed.canonicalRole}' lacks permission 'documents:read'.` });
      }
      req.user = authed;
      req._docDisposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';
    }

    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const doc = await documentStorage.getDocumentByUid(ctx, docUid);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    const fileInfo = documentStorage.resolvePrivateDocumentFile(doc);
    if (!fileInfo.exists) {
      return res.status(fileInfo.securityViolation ? 403 : 404).json({ error: 'Private document binary not available.', code: fileInfo.reason });
    }

    const safeFilename = String(fileInfo.originalFilename || `${doc.docUid}.bin`).replace(/[^A-Za-z0-9._-]/g, '_');
    res.setHeader('Content-Type', fileInfo.mimeType);
    res.setHeader('Content-Disposition', `${req._docDisposition}; filename="${safeFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, no-cache');
    if (fileInfo.sha256Checksum) {
      res.setHeader('X-VSA-Doc-Sha256', String(fileInfo.sha256Checksum));
    }
    return fs.createReadStream(fileInfo.filePath).pipe(res);
  } catch (err) {
    console.error('Error serving private document file:', err);
    return res.status(500).json({ error: 'Failed to stream private document.' });
  }
});

// 2C. Duplicate Review Queue (Must precede /api/employees/:id so 'duplicates' is never captured as an ID)
app.get('/api/employees/duplicates', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  try {
    const statusFilter = String(req.query.status || 'OPEN').trim().toUpperCase();
    let flags = [];

    if (usePostgres && pool) {
      const conds = [];
      const vals = [];
      if (statusFilter && statusFilter !== 'ALL') {
        vals.push(statusFilter);
        conds.push(`f.status = $${vals.length}`);
      }
      const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const qRes = await pool.query(
        `SELECT f.*, e.data AS employee_data
         FROM duplicate_review_flags f
         JOIN employees e ON e.id = f.employee_id
         ${whereSql}
         ORDER BY f.created_at DESC
         LIMIT 200`,
        vals
      );
      flags = qRes.rows.map(r => {
        const emp = typeof r.employee_data === 'string' ? JSON.parse(r.employee_data) : (r.employee_data || {});
        const masked = security.maskEmployeeRecord(emp, req.user?.canonicalRole, { includeFullSensitive: false });
        return {
          id: r.id,
          employeeId: r.employee_id,
          employeeName: masked.name || emp.fullName || r.employee_id,
          mobile: masked.mobile || '',
          department: emp.department || '',
          matchedEmployeeIds: Array.isArray(r.matched_employee_ids) ? r.matched_employee_ids : [],
          signalTypes: Array.isArray(r.signal_types) ? r.signal_types : [],
          severity: r.severity || 'MEDIUM',
          details: r.details || {},
          status: r.status || 'OPEN',
          resolvedBy: r.resolved_by || null,
          resolutionNote: r.resolution_note || null,
          resolvedAt: r.resolved_at || null,
          createdAt: r.created_at
        };
      });
    } else {
      const db = readLocalDb();
      const rawFlags = Array.isArray(db.duplicate_review_flags) ? db.duplicate_review_flags : [];
      const empMap = new Map((db.employees || []).map(e => [e.id, e]));
      flags = rawFlags
        .filter(f => statusFilter === 'ALL' || String(f.status || 'OPEN').toUpperCase() === statusFilter)
        .map(f => {
          const emp = empMap.get(f.employeeId) || {};
          const masked = security.maskEmployeeRecord(emp, req.user?.canonicalRole, { includeFullSensitive: false });
          return {
            id: f.id,
            employeeId: f.employeeId,
            employeeName: masked.name || emp.fullName || f.employeeId,
            mobile: masked.mobile || '',
            department: emp.department || '',
            matchedEmployeeIds: Array.isArray(f.matchedEmployeeIds) ? f.matchedEmployeeIds : [],
            signalTypes: Array.isArray(f.signalTypes) ? f.signalTypes : [],
            severity: f.severity || 'MEDIUM',
            details: f.details || {},
            status: f.status || 'OPEN',
            resolvedBy: f.resolvedBy || null,
            resolutionNote: f.resolutionNote || null,
            resolvedAt: f.resolvedAt || null,
            createdAt: f.createdAt || null
          };
        });
    }

    return res.json({ success: true, total: flags.length, flags });
  } catch (err) {
    console.error('Error listing duplicate flags:', err);
    return res.status(500).json({ error: 'Failed to retrieve duplicate review queue.' });
  }
});

app.post('/api/employees/duplicates/:flagId/resolve', authenticateToken, security.requirePermission('employees:update'), async (req, res) => {
  try {
    const flagId = parseInt(req.params.flagId, 10);
    if (Number.isNaN(flagId)) {
      return res.status(400).json({ error: 'Invalid duplicate flag ID.' });
    }
    const rawAction = String(req.body?.status || req.body?.resolution || 'RESOLVED').trim().toUpperCase();
    const targetStatus = (rawAction === 'DISMISSED' || rawAction === 'FALSE_POSITIVE') ? 'DISMISSED' : 'RESOLVED';
    const note = String(req.body?.note || req.body?.resolutionNote || '').trim().slice(0, 500);
    const actorEmail = req.user?.email || 'system';
    const actorRole = req.user?.canonicalRole || 'ADMIN';

    let flagRecord = null;
    if (usePostgres && pool) {
      const updRes = await pool.query(
        `UPDATE duplicate_review_flags
         SET status = $2,
             resolved_by = $3,
             resolution_note = $4,
             resolved_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [flagId, targetStatus, actorEmail, note]
      );
      if (updRes.rows.length === 0) {
        return res.status(404).json({ error: 'Duplicate flag not found.' });
      }
      flagRecord = updRes.rows[0];

      // Clear duplicate_flag on employee if no other OPEN flags remain
      const remRes = await pool.query(
        `SELECT COUNT(*)::int AS open_count FROM duplicate_review_flags WHERE employee_id = $1 AND status = 'OPEN'`,
        [flagRecord.employee_id]
      );
      if ((remRes.rows[0]?.open_count || 0) === 0) {
        await pool.query(
          `UPDATE employees
           SET duplicate_flag = FALSE,
               data = jsonb_set(data, '{duplicateFlag}', 'false'::jsonb, true),
               updated_at = NOW()
           WHERE id = $1`,
          [flagRecord.employee_id]
        );
      }
    } else {
      const db = readLocalDb();
      if (!Array.isArray(db.duplicate_review_flags)) db.duplicate_review_flags = [];
      const found = db.duplicate_review_flags.find(f => Number(f.id) === flagId);
      if (!found) {
        return res.status(404).json({ error: 'Duplicate flag not found.' });
      }
      found.status = targetStatus;
      found.resolvedBy = actorEmail;
      found.resolutionNote = note;
      found.resolvedAt = new Date().toISOString();
      found.updatedAt = new Date().toISOString();
      flagRecord = found;

      const remainingOpen = db.duplicate_review_flags.some(f => f.employeeId === found.employeeId && f.status === 'OPEN');
      if (!remainingOpen) {
        const emp = (db.employees || []).find(e => e.id === found.employeeId);
        if (emp) {
          emp.duplicateFlag = false;
          emp.updatedAt = new Date().toISOString();
        }
      }
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail,
      actorRole,
      action: 'EMPLOYEE_DUPLICATE_FLAG_RESOLVED',
      targetType: 'duplicate_review_flag',
      targetId: String(flagId),
      details: `Marked duplicate flag #${flagId} as ${targetStatus}${note ? ` (${note})` : ''}.`,
      metadata: { flagId, employeeId: flagRecord.employee_id || flagRecord.employeeId, targetStatus },
      req
    });

    return res.json({ success: true, flag: flagRecord });
  } catch (err) {
    console.error('Error resolving duplicate flag:', err);
    return res.status(500).json({ error: 'Failed to resolve duplicate flag.' });
  }
});

// 3. Employee GET Details (Public for QR Code Verification with security token check)
app.get('/api/employees/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const empId = req.params.id;
  const token = req.query.token;

  try {
    let empData = null;
    try {
      if (usePostgres && pool) {
        const dbRes = await pool.query('SELECT data FROM employees WHERE id = $1', [empId]);
        if (dbRes.rows.length > 0) {
          empData = dbRes.rows[0].data;
        }
      } else {
        const db = readLocalDbSnapshot();
        const emp = db.employees.find(e => e.id === empId);
        if (emp) empData = emp;
      }
    } catch (err) {
      console.warn('⚠️ /api/employees/:id failed during cloud DB query. Falling back to local JSON.', err.message);
      const db = readLocalDbSnapshot();
      const emp = db.employees.find(e => e.id === empId);
      if (emp) empData = emp;
    }

    if (!empData) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    let adminSession = false;
    const rawSessionToken = req.cookies?.auth_token || (req.headers?.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
    if (rawSessionToken) {
      try {
        req.user = await resolveAuthenticatedUser(rawSessionToken);
        adminSession = security.hasPermission(req.user.canonicalRole, 'employees:read');
      } catch (authErr) {
        if (!token) {
          res.clearCookie('auth_token');
          return res.status(401).json({ error: authErr.message || 'Unauthorized: Invalid session.' });
        }
      }
    }

    // Security Check: If requester is not an authenticated staff role, verify QR token against authoritative id_cards
    if (!adminSession) {
      const tokenAuthorized = !String(empData.secureToken || '').startsWith('revoked-') &&
        await cardsLib.isTokenAuthorizedForEmployee({ usePostgres, pool, readLocalDb }, empId, token, empData);
      if (!tokenAuthorized) {
        return res.status(401).json({ error: 'Unauthorized: Invalid verification token.' });
      }
    }

    // Dynamically append verification token to image URLs so client can fetch them securely
    const responseData = JSON.parse(JSON.stringify(empData));
    const normStatus = employeesLib.normalizeEmployeeStatus(responseData.status || 'Active');
    if (normStatus.valid) {
      responseData.canonicalStatus = responseData.canonicalStatus || normStatus.canonicalStatus;
      responseData.isArchived = responseData.isArchived !== undefined ? Boolean(responseData.isArchived) : normStatus.isArchived;
    }
    responseData.duplicateFlag = Boolean(responseData.duplicateFlag);
    responseData.duplicateMatchIds = Array.isArray(responseData.duplicateMatchIds) ? responseData.duplicateMatchIds : [];

    if (responseData.photo && typeof responseData.photo === 'string' && responseData.photo.startsWith('/api/')) {
      const cleanPhoto = responseData.photo.split('?')[0];
      responseData.photo = `${cleanPhoto}?token=${responseData.secureToken || ''}`;
    }
    if (responseData.documents) {
      if (responseData.documents.photo && typeof responseData.documents.photo === 'string' && responseData.documents.photo.startsWith('/api/')) {
        const cleanPhoto = responseData.documents.photo.split('?')[0];
        responseData.documents.photo = `${cleanPhoto}?token=${responseData.secureToken || ''}`;
      }
      if (responseData.documents.signature && typeof responseData.documents.signature === 'string' && responseData.documents.signature.startsWith('/api/')) {
        const cleanSig = responseData.documents.signature.split('?')[0];
        responseData.documents.signature = `${cleanSig}?token=${responseData.secureToken || ''}`;
      }
    }

    // Privacy safeguard (F2-03): For unauthenticated QR verification requests, project only public card fields
    if (!adminSession) {
      const publicPhoto = responseData.documents?.photo || responseData.photo || '';
      return res.json({
        id: responseData.id,
        name: responseData.name,
        fatherName: responseData.fatherName || '',
        relationType: responseData.relationType || 'Father',
        department: responseData.department || '',
        designation: responseData.designation || '',
        status: responseData.status || 'Active',
        canonicalStatus: responseData.canonicalStatus || 'ACTIVE',
        bloodGroup: responseData.bloodGroup || '',
        joiningDate: responseData.joiningDate || '',
        cardIssueDate: responseData.cardIssueDate || '',
        cardValidity: responseData.cardValidity || 3,
        photo: publicPhoto,
        documents: {
          photo: publicPhoto
        }
      });
    }

    const maskedOrFull = security.maskEmployeeRecord(responseData, req.user.canonicalRole, { includeFullSensitive: true });
    return res.json(maskedOrFull);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Failed to retrieve employee.' });
  }
});

// Database Connection Status Endpoint
app.get('/api/db-status', authenticateToken, (req, res) => {
  res.json({
    success: true,
    usePostgres: usePostgres,
    postgresOnline: pool ? true : false,
    databaseType: usePostgres ? 'PostgreSQL (Cloud Database)' : 'Local Database File (Ephemeral Fallback)'
  });
});

// Health Check Endpoint (public — used by Render's health checker)
app.get('/api/health', async (req, res) => {
  let dbStatus = 'unknown';
  try {
    if (usePostgres && pool) {
      await pool.query('SELECT 1');
      dbStatus = 'postgresql_ok';
    } else {
      dbStatus = 'local_json_fallback';
    }
  } catch (e) {
    dbStatus = 'postgresql_error';
  }

  const uptimeSeconds = Math.floor(process.uptime());
  res.status(200).json({
    status: 'ok',
    uptime: uptimeSeconds,
    database: dbStatus,
    databaseMode: usePostgres ? 'postgres' : (dbResolution?.mode || 'local_json_fallback'),
    ...(NODE_ENV === 'production' && !usePostgres ? { productionWarning: 'CRITICAL: Production instance running on ephemeral local_json_fallback instead of PostgreSQL.' } : {}),
    timestamp: new Date().toISOString()
  });
});



// 4. Employee GET Directory List (Supports server-side FTS search, multi-filters, summary projection, offset & keyset pagination)
app.get('/api/employees', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  const firstParam = (val) => (Array.isArray(val) ? val[0] : val);
  const queryStartMs = Date.now();
  try {
    const pageRaw = firstParam(req.query.page);
    const limitRaw = firstParam(req.query.limit);
    const cursorRaw = firstParam(req.query.cursor || req.query.afterId);
    const pageParam = pageRaw ? parseInt(pageRaw, 10) : null;
    const limitParam = limitRaw ? parseInt(limitRaw, 10) : null;
    const cursor = cursorRaw ? String(cursorRaw).trim() : null;

    const searchRaw = firstParam(req.query.search || req.query.q);
    const search = searchRaw ? String(searchRaw).trim().toLowerCase() : null;
    const deptRaw = firstParam(req.query.department || req.query.dept);
    const department = deptRaw ? String(deptRaw).trim().toLowerCase() : null;
    const desigRaw = firstParam(req.query.designation || req.query.desig);
    const designation = desigRaw ? String(desigRaw).trim().toLowerCase() : null;
    const districtRaw = firstParam(req.query.district);
    const district = districtRaw ? String(districtRaw).trim().toLowerCase() : null;
    const stateRaw = firstParam(req.query.state);
    const state = stateRaw ? String(stateRaw).trim().toLowerCase() : null;
    const locRaw = firstParam(req.query.location || req.query.workLocation);
    const location = locRaw ? String(locRaw).trim().toLowerCase() : null;
    const statusRaw = firstParam(req.query.status);
    const status = statusRaw ? String(statusRaw).trim().toLowerCase() : null;
    const docCompleteRaw = firstParam(req.query.docComplete || req.query.doc_complete);
    const docComplete = docCompleteRaw ? String(docCompleteRaw).trim().toLowerCase() : null;
    const cardStatusRaw = firstParam(req.query.cardStatus || req.query.card_status);
    const cardStatus = cardStatusRaw ? String(cardStatusRaw).trim().toLowerCase() : null;
    const dateFromRaw = firstParam(req.query.dateFrom || req.query.joiningDateFrom);
    const dateFrom = dateFromRaw ? employeesLib.formatYmdDate(dateFromRaw) : null;
    const dateToRaw = firstParam(req.query.dateTo || req.query.joiningDateTo);
    const dateTo = dateToRaw ? employeesLib.formatYmdDate(dateToRaw) : null;
    const archivedRaw = firstParam(req.query.archived);
    const archivedParam = archivedRaw !== undefined ? String(archivedRaw).trim().toLowerCase() : null;
    const dupRaw = firstParam(req.query.duplicateFlag);
    const duplicateFlagParam = dupRaw !== undefined ? String(dupRaw).trim().toLowerCase() : null;
    const excludePending = String(firstParam(req.query.excludePending) || '').toLowerCase() === 'true';

    const isSummary = firstParam(req.query.fields) === 'summary';
    const isPaginated = pageParam !== null || limitParam !== null || Boolean(cursor);

    const page = Math.max(1, pageParam || 1);
    const limit = Math.min(5000, Math.max(1, limitParam || 50));
    const offset = (page - 1) * limit;

    const activeFilterSpec = {
      search,
      department,
      designation,
      district,
      state,
      location,
      status,
      archived: archivedParam,
      duplicateFlag: duplicateFlagParam,
      docComplete,
      cardStatus,
      dateFrom,
      dateTo,
      excludePending
    };

    const needsInMemoryCalc = Boolean(
      docComplete === 'complete' ||
      docComplete === 'incomplete' ||
      (cardStatus && cardStatus !== 'all') ||
      status === 'expired' ||
      dateFrom ||
      dateTo
    );

    let emps = [];
    let totalCount = 0;
    let hasMore = false;
    let nextCursor = null;

    try {
      if (usePostgres && pool) {
        const hasSqlFilter = Boolean(
          isPaginated || search || department || designation || district || state || location ||
          status || archivedParam || duplicateFlagParam || excludePending || needsInMemoryCalc
        );
        if (hasSqlFilter) {
          const conditions = [];
          const values = [];

          if (search) {
            const searchTokens = search.split(/\s+/).filter(Boolean).slice(0, 6);
            searchTokens.forEach((tok) => {
              values.push(`%${tok}%`);
              const sIdx = values.length;
              const digits = tok.replace(/\D/g, '');
              const alnum = tok.replace(/[^a-z0-9]/gi, '');
              let extraClause = '';
              if (digits.length >= 3) {
                values.push(`%${digits}%`);
                extraClause += ` OR regexp_replace(COALESCE(mobile_normalized, data->>'mobile', ''), '\\D', '', 'g') LIKE $${values.length}`;
              }
              if (alnum.length >= 2 && alnum !== tok) {
                values.push(`%${alnum}%`);
                extraClause += ` OR regexp_replace(LOWER(id), '[^a-z0-9]', '', 'g') LIKE $${values.length}`;
              }
              conditions.push(`(
                LOWER(id) LIKE $${sIdx} OR
                LOWER(COALESCE(full_name, data->>'name', data->>'fullName', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(father_or_guardian_name, data->>'fatherName', data->>'guardianName', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(mobile_normalized, data->>'mobile', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(department, data->>'department', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(designation, data->>'designation', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(work_location, data->>'workLocation', data->>'clientLocation', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(data->>'currentAddress', data->>'permanentAddress', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(data->>'district', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(data->>'state', '')) LIKE $${sIdx} OR
                LOWER(COALESCE(data->>'email', '')) LIKE $${sIdx}${extraClause}
              )`);
            });
          }

          if (department && department !== 'all') {
            values.push(department);
            conditions.push(`LOWER(COALESCE(department, data->>'department', '')) = $${values.length}`);
          }

          if (designation && designation !== 'all') {
            values.push(designation);
            conditions.push(`LOWER(COALESCE(designation, data->>'designation', '')) = $${values.length}`);
          }

          if (district && district !== 'all') {
            values.push(district);
            conditions.push(`LOWER(COALESCE(data->>'district', '')) = $${values.length}`);
          }

          if (state && state !== 'all') {
            values.push(state);
            conditions.push(`LOWER(COALESCE(data->>'state', '')) = $${values.length}`);
          }

          if (location && location !== 'all') {
            values.push(location);
            conditions.push(`LOWER(COALESCE(work_location, data->>'workLocation', data->>'clientLocation', assigned_office, '')) = $${values.length}`);
          }

          if (status && status !== 'all' && status !== 'expired') {
            if (status === 'archived') {
              conditions.push(`COALESCE(is_archived, FALSE) = TRUE`);
            } else {
              values.push(status);
              const stIdx = values.length;
              conditions.push(`(LOWER(COALESCE(status, data->>'status', '')) = $${stIdx} OR LOWER(COALESCE(canonical_status, '')) = $${stIdx})`);
            }
          }

          if (excludePending) {
            conditions.push(`COALESCE(status, data->>'status', 'Active') NOT IN ('Pending', 'Rejected')`);
          }

          if (archivedParam === 'true' || archivedParam === 'false') {
            values.push(archivedParam === 'true');
            conditions.push(`COALESCE(is_archived, (data->>'isArchived')::boolean, FALSE) = $${values.length}`);
          }

          if (duplicateFlagParam === 'true' || duplicateFlagParam === 'false') {
            values.push(duplicateFlagParam === 'true');
            conditions.push(`COALESCE(duplicate_flag, (data->>'duplicateFlag')::boolean, FALSE) = $${values.length}`);
          }

          const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

          if (needsInMemoryCalc) {
            const dbRes = await pool.query(`SELECT data FROM employees ${whereClause} ORDER BY id ASC`, values);
            let candidates = dbRes.rows.map(r => r.data).filter(e => employeesLib.matchesEmployeeFilters(e, activeFilterSpec));
            totalCount = candidates.length;
            if (cursor) {
              candidates = candidates.filter(e => e.id > cursor);
              emps = candidates.slice(0, limit);
              hasMore = candidates.length > limit;
              nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
            } else if (isPaginated) {
              emps = candidates.slice(offset, offset + limit);
              hasMore = offset + emps.length < totalCount;
              nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
            } else {
              emps = candidates;
            }
          } else if (cursor) {
            const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM employees ${whereClause}`, values);
            totalCount = countRes.rows[0]?.total || 0;

            const cursorCond = conditions.length > 0 ? `${whereClause} AND id > $${values.length + 1}` : `WHERE id > $${values.length + 1}`;
            const cursorVals = [...values, cursor, limit + 1];
            const dbRes = await pool.query(
              `SELECT data FROM employees ${cursorCond} ORDER BY id ASC LIMIT $${cursorVals.length}`,
              cursorVals
            );
            const rows = dbRes.rows.map(r => r.data);
            hasMore = rows.length > limit;
            emps = hasMore ? rows.slice(0, limit) : rows;
            nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
          } else {
            const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM employees ${whereClause}`, values);
            totalCount = countRes.rows[0]?.total || 0;

            let dataQuery = `SELECT data FROM employees ${whereClause} ORDER BY id ASC`;
            const dataVals = [...values];
            if (isPaginated) {
              dataVals.push(limit);
              dataVals.push(offset);
              dataQuery += ` LIMIT $${dataVals.length - 1} OFFSET $${dataVals.length}`;
            }
            const dbRes = await pool.query(dataQuery, dataVals);
            emps = dbRes.rows.map(r => r.data);
            hasMore = isPaginated && offset + emps.length < totalCount;
            nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
          }
        } else {
          const dbRes = await pool.query('SELECT data FROM employees ORDER BY id ASC');
          emps = dbRes.rows.map(r => r.data);
          totalCount = emps.length;
        }
      } else {
        const db = readLocalDbSnapshot();
        let allEmps = (db.employees || [])
          .filter(e => employeesLib.matchesEmployeeFilters(e, activeFilterSpec))
          .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

        totalCount = allEmps.length;
        if (cursor) {
          const afterCursor = allEmps.filter(e => String(e.id || '') > cursor);
          hasMore = afterCursor.length > limit;
          emps = afterCursor.slice(0, limit);
          nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
        } else if (isPaginated) {
          emps = allEmps.slice(offset, offset + limit);
          hasMore = offset + emps.length < totalCount;
          nextCursor = hasMore && emps.length > 0 ? emps[emps.length - 1].id : null;
        } else {
          emps = allEmps;
        }
      }
    } catch (err) {
      console.warn('⚠️ /api/employees failed during cloud DB query. Falling back to local JSON.', err.message);
      const db = readLocalDbSnapshot();
      const filtered = (db.employees || []).filter(e => employeesLib.matchesEmployeeFilters(e, activeFilterSpec));
      totalCount = filtered.length;
      emps = isPaginated ? filtered.slice(offset, offset + limit) : filtered;
    }

    // Process security tokens, field projections & mask sensitive PII in directory lists
    const processedEmps = emps.map(emp => {
      if (emp && emp.id && emp.secureToken) {
        employeeTokenMemoryCache.set(emp.id, emp.secureToken);
      }
      const normStatus = employeesLib.normalizeEmployeeStatus(emp.status || 'Active');
      const canonicalStatus = emp.canonicalStatus || (normStatus.valid ? normStatus.canonicalStatus : 'ACTIVE');
      const isArchived = emp.isArchived !== undefined ? Boolean(emp.isArchived) : (normStatus.valid ? normStatus.isArchived : false);
      const duplicateFlag = Boolean(emp.duplicateFlag);

      if (isSummary) {
        const rawPhoto = (emp.documents && emp.documents.photo) ? String(emp.documents.photo).split('?')[0] : '';
        const tokenPhoto = rawPhoto && rawPhoto.startsWith('/api/') ? `${rawPhoto}?token=${emp.secureToken || ''}` : rawPhoto;
        return {
          id: emp.id,
          name: emp.name || emp.fullName,
          fullName: emp.fullName || emp.name,
          fatherName: emp.fatherName,
          mobile: security.maskLast4(emp.mobile || '', 4),
          department: emp.department,
          designation: emp.designation,
          manpowerType: emp.manpowerType || '',
          workLocation: emp.workLocation || emp.clientLocation || '',
          clientLocation: emp.clientLocation || emp.workLocation || '',
          assignedOffice: emp.assignedOffice || '',
          deployment_project_id: emp.deployment_project_id || emp.deploymentProjectId || emp.projectId || '',
          deployment_project_slug: emp.deployment_project_slug || emp.deploymentProjectSlug || emp.projectSlug || '',
          deploymentProjectName: emp.deploymentProjectName || emp.projectName || '',
          district: emp.district || '',
          state: emp.state || '',
          status: emp.status || 'Active',
          canonicalStatus,
          isArchived,
          duplicateFlag,
          duplicateMatchIds: Array.isArray(emp.duplicateMatchIds) ? emp.duplicateMatchIds : [],
          bloodGroup: emp.bloodGroup,
          joiningDate: emp.joiningDate,
          cardIssueDate: emp.cardIssueDate || '',
          cardValidity: emp.cardValidity || 3,
          cardStatus: employeesLib.computeCardStatus(emp),
          documentationComplete: employeesLib.isDocumentationComplete(emp),
          documents: {
            photo: tokenPhoto || '',
            aadhaar: emp.documents?.aadhaar || 'Pending Verification',
            pan: emp.documents?.pan || 'Pending Verification',
            policeVerification: emp.documents?.policeVerification || 'Pending Verification'
          },
          secureToken: emp.secureToken,
          photoUrl: tokenPhoto || null
        };
      }

      const responseData = JSON.parse(JSON.stringify(emp));
      responseData.canonicalStatus = canonicalStatus;
      responseData.isArchived = isArchived;
      responseData.duplicateFlag = duplicateFlag;
      responseData.duplicateMatchIds = Array.isArray(responseData.duplicateMatchIds) ? responseData.duplicateMatchIds : [];
      if (responseData.documents) {
        if (responseData.documents.photo && responseData.documents.photo.startsWith('/api/')) {
          responseData.documents.photo = `${responseData.documents.photo.split('?')[0]}?token=${responseData.secureToken}`;
        }
        if (responseData.documents.signature && responseData.documents.signature.startsWith('/api/')) {
          responseData.documents.signature = `${responseData.documents.signature.split('?')[0]}?token=${responseData.secureToken}`;
        }
      }
      return security.maskEmployeeRecord(responseData, req.user?.canonicalRole, { includeFullSensitive: false });
    });

    const queryTimeMs = Date.now() - queryStartMs;
    res.setHeader('X-Total-Count', String(totalCount));
    res.setHeader('X-Query-Time-Ms', String(queryTimeMs));

    if (isPaginated) {
      return res.json({
        employees: processedEmps,
        total: totalCount,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(totalCount / limit)),
        nextCursor,
        hasMore,
        queryTimeMs
      });
    }

    return res.json(processedEmps);
  } catch (e) {
    console.error('Error loading guard directory:', e);
    return res.status(500).json({ error: 'Failed to load guard directory.' });
  }
});

// 5. Employee Create Profile
app.post('/api/employees', authenticateToken, security.requirePermission('employees:create'), async (req, res) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  const rawBody = { ...req.body };
  const candidateName = String(rawBody.name || rawBody.fullName || rawBody.employeeName || '').trim();
  if (!candidateName) {
    return res.status(400).json({ error: 'Employee name is required.' });
  }
  rawBody.name = candidateName;

  try {
    const empCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const explicitCode = String(rawBody.id || rawBody.employeeCode || '').trim();
    if (explicitCode) {
      let existingDup = false;
      if (usePostgres && pool) {
        const dupChk = await pool.query('SELECT 1 FROM employees WHERE UPPER(id) = UPPER($1) LIMIT 1', [explicitCode]);
        existingDup = dupChk.rows.length > 0;
      } else {
        const db = readLocalDb();
        existingDup = (db.employees || []).some((e) => String(e.id || '').toUpperCase() === explicitCode.toUpperCase());
      }
      if (existingDup) {
        return res.status(409).json({ error: `Duplicate employee code '${explicitCode}' already exists.` });
      }
    }

    const newEmp = employeesLib.normalizeEmployeePayload(rawBody, null);
    const empId = explicitCode || (await employeesLib.allocateNextEmployeeCode(empCtx));
    newEmp.id = empId;
    newEmp.employeeCode = empId;
    newEmp.secureToken = crypto.randomBytes(16).toString('hex');
    if (!newEmp.createdAt) {
      newEmp.createdAt = new Date().toISOString();
    }
    newEmp.updatedAt = new Date().toISOString();

    // Server-Side Compression and separation of Profile Photo and Signature
    let photoBase64 = null;
    let signatureBase64 = null;

    if (newEmp.documents) {
      if (newEmp.documents.photo && newEmp.documents.photo.startsWith('data:image/')) {
        newEmp.documents.photo = await compressImageBase64(newEmp.documents.photo, 300, null);
        photoBase64 = newEmp.documents.photo;
        newEmp.documents.photo = `/api/employees/${newEmp.id}/photo`;
      }
      if (newEmp.documents.signature && newEmp.documents.signature.startsWith('data:image/')) {
        newEmp.documents.signature = await compressImageBase64(newEmp.documents.signature, 300, 150, 'contain');
        signatureBase64 = newEmp.documents.signature;
        newEmp.documents.signature = `/api/employees/${newEmp.id}/signature`;
      }
    }

    const dupPreview = await employeesLib.detectEmployeeDuplicates(empCtx, newEmp, {
      excludeId: newEmp.id,
      persistFlag: false
    });
    newEmp.duplicateFlag = dupPreview.duplicateFlag;
    newEmp.duplicateMatchIds = dupPreview.duplicateMatchIds;

    const actorEmail = req.user?.email || 'admin';
    const actorRole = req.user?.canonicalRole || 'ADMIN';

    if (usePostgres && pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const insRes = await client.query(
          `INSERT INTO employees (id, data)
           VALUES ($1, $2)
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [newEmp.id, JSON.stringify(newEmp)]
        );
        if (insRes.rows.length === 0) {
          const retryId = await employeesLib.allocateNextEmployeeCode(empCtx);
          newEmp.id = retryId;
          newEmp.employeeCode = retryId;
          if (photoBase64) newEmp.documents.photo = `/api/employees/${retryId}/photo`;
          if (signatureBase64) newEmp.documents.signature = `/api/employees/${retryId}/signature`;
          await client.query('INSERT INTO employees (id, data) VALUES ($1, $2)', [retryId, JSON.stringify(newEmp)]);
        }

        if (photoBase64 || signatureBase64) {
          await client.query(
            `INSERT INTO employee_photos (employee_id, photo, signature)
             VALUES ($1, $2, $3)
             ON CONFLICT (employee_id) DO UPDATE
               SET photo = EXCLUDED.photo,
                   signature = EXCLUDED.signature,
                   updated_at = CURRENT_TIMESTAMP`,
            [newEmp.id, photoBase64, signatureBase64]
          );
        }

        if (dupPreview.duplicateFlag) {
          await employeesLib.detectEmployeeDuplicates(empCtx, newEmp, {
            excludeId: newEmp.id,
            persistFlag: true,
            client
          });
        }

        await employeesLib.persistEmployeeNormalizedData(empCtx, newEmp, {
          previousEmp: null,
          action: 'CREATE',
          actorEmail,
          actorRole,
          sourceEndpoint: 'POST /api/employees',
          reason: 'ADMIN_EMPLOYEE_CREATED',
          client
        });
        await cardsLib.issueInitialCardIfMissing(empCtx, newEmp, {
          client,
          actorEmail,
          source: 'admin_create'
        });

        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } else {
      if (photoBase64 || signatureBase64) {
        const photosDb = readPhotosDb();
        photosDb[newEmp.id] = { photo: photoBase64, signature: signatureBase64 };
        writePhotosDb(photosDb);
      }
      const latestDb = readLocalDb();
      latestDb.employees.push(newEmp);
      writeLocalDb(latestDb);

      if (dupPreview.duplicateFlag) {
        await employeesLib.detectEmployeeDuplicates(empCtx, newEmp, {
          excludeId: newEmp.id,
          persistFlag: true
        });
      }
      await employeesLib.persistEmployeeNormalizedData(empCtx, newEmp, {
        previousEmp: null,
        action: 'CREATE',
        actorEmail,
        actorRole,
        sourceEndpoint: 'POST /api/employees',
        reason: 'ADMIN_EMPLOYEE_CREATED'
      });
      await cardsLib.issueInitialCardIfMissing(empCtx, newEmp, {
        actorEmail,
        source: 'admin_create'
      });
    }
    invalidateEmployeeMediaCache(newEmp.id);
    if (newEmp.secureToken) {
      employeeTokenMemoryCache.set(newEmp.id, newEmp.secureToken);
    }

    // Trigger notification and audit log
    await recordNotification(
      'NEW_EMPLOYEE_ADDED',
      newEmp.id,
      newEmp.name,
      newEmp.department || 'General',
      `New employee created via Admin Dashboard by ${req.user?.email || 'admin'}.`
    );
    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'admin',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'EMPLOYEE_CREATED',
      targetType: 'employee',
      targetId: newEmp.id,
      details: `Created employee ${newEmp.name} (${newEmp.id}).`,
      req
    });

    // Dynamic token append for response
    const responseData = JSON.parse(JSON.stringify(newEmp));
    if (responseData.documents) {
      if (responseData.documents.photo && responseData.documents.photo.startsWith('/api/')) {
        responseData.documents.photo = `${responseData.documents.photo}?token=${responseData.secureToken}`;
      }
      if (responseData.documents.signature && responseData.documents.signature.startsWith('/api/')) {
        responseData.documents.signature = `${responseData.documents.signature}?token=${responseData.secureToken}`;
      }
    }

    return res.status(201).json(responseData);
  } catch (e) {
    console.error('Error creating employee:', e);
    return res.status(e.statusCode || 500).json({ error: e.message || 'Failed to register guard profile.' });
  }
});

function sanitizeGeminiApiKey(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^["']+|["']+$/g, '').trim();
}

function isPlausibleGeminiApiKey(raw) {
  const k = sanitizeGeminiApiKey(raw);
  return /^(AIza|AQ\.)[A-Za-z0-9._-]{15,}$/.test(k);
}

/**
 * Shared Gemini Model Invocation with Auto-Fallback
 * Uses primary model (gemini-3.8-flash, configurable via GEMINI_MODEL).
 * If Google returns a temporary 503 high-demand spike or per-model 429 quota, gracefully falls back to gemini-4-hydrogen / gemini-2.5-flash.
 */
async function generateWithGemini(apiKey, contents, options = {}) {
  const cleanKey = sanitizeGeminiApiKey(apiKey);
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(cleanKey);
  const primaryModel = (process.env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
  const fallbackModel = 'gemini-2.5-flash';
  const genCfgOpt = options.generationConfig ? { generationConfig: options.generationConfig } : {};

  try {
    const model = genAI.getGenerativeModel({ model: primaryModel, ...genCfgOpt });
    return await model.generateContent(contents);
  } catch (err) {
    const isTransientFailure = err.message && (
      err.message.includes('503') ||
      err.message.includes('429') ||
      err.message.includes('Quota exceeded') ||
      err.message.includes('high demand') ||
      err.message.includes('overloaded') ||
      err.message.includes('ResourceExhausted') ||
      err.message.includes('fetch failed') ||
      err.message.includes('ECONNRESET') ||
      err.message.includes('ETIMEDOUT')
    );
    if (isTransientFailure && primaryModel !== fallbackModel) {
      console.warn(`[Gemini AI] Primary model ${primaryModel} transient failure (${err.message.slice(0, 80)}...). Auto-falling back to ${fallbackModel}...`);
      const candidates = ['gemini-4-hydrogen', fallbackModel].filter((m) => m !== primaryModel);
      let lastErr = err;
      for (const candidate of candidates) {
        try {
          const fallbackGenModel = genAI.getGenerativeModel({ model: candidate, ...genCfgOpt });
          return await fallbackGenModel.generateContent(contents);
        } catch (fbErr) {
          lastErr = fbErr;
        }
      }
      throw lastErr;
    }
    throw err;
  }
}

// In-memory cache for dynamic DB-configured Gemini API Key
let cachedDbGeminiApiKey = null;
let lastDbKeyFetchTime = 0;

/**
 * Resolves the effective Google Gemini API Key in order of precedence:
 * 1. Explicit valid-format key in request header (x-gemini-api-key) or body/query (apiKey)
 * 2. Database settings table ('gemini_api_key') - persistent system configuration
 * 3. Environment variable (GEMINI_API_KEY) - server infrastructure fallback
 */
async function getEffectiveGeminiApiKey(req = null) {
  // 1. Explicit key in current request (ignore browser password autofill or masked previews like 'AQ.Ab8...1234')
  if (req) {
    const headerKey = req.headers && (req.headers['x-gemini-api-key'] || req.headers['authorization-gemini']);
    const bodyKey = req.body && typeof req.body === 'object' && req.body.apiKey;
    const queryKey = req.query && req.query.apiKey;
    const candidate = sanitizeGeminiApiKey(headerKey || bodyKey || queryKey);
    if (candidate && isPlausibleGeminiApiKey(candidate)) {
      return candidate;
    }
  }

  // 2. Database settings table (persisted across sessions & client devices)
  const now = Date.now();
  if (now - lastDbKeyFetchTime < 30000 && cachedDbGeminiApiKey !== null) {
    if (cachedDbGeminiApiKey) return cachedDbGeminiApiKey;
  } else if (usePostgres && pool) {
    try {
      const res = await pool.query("SELECT value FROM settings WHERE key = 'gemini_api_key'");
      lastDbKeyFetchTime = now;
      if (res.rows.length > 0 && res.rows[0].value) {
        let val = res.rows[0].value;
        if (typeof val === 'string') {
          try { val = JSON.parse(val); } catch (e) {}
        }
        const cleanedDb = sanitizeGeminiApiKey(val);
        if (cleanedDb.length > 5) {
          cachedDbGeminiApiKey = cleanedDb;
          return cachedDbGeminiApiKey;
        }
      }
      cachedDbGeminiApiKey = '';
    } catch (e) {
      console.warn('[Gemini AI] Failed to read gemini_api_key from settings:', e.message);
    }
  } else {
    try {
      const local = readLocalDb();
      if (local && local.settings && local.settings.gemini_api_key) {
        return sanitizeGeminiApiKey(local.settings.gemini_api_key);
      }
    } catch (e) {}
  }

  // 3. Environment variable fallback (process.env.GEMINI_API_KEY)
  const envKey = sanitizeGeminiApiKey(process.env.GEMINI_API_KEY || '');
  if (envKey) return envKey;

  return null;
}

// GET Gemini API Key Status
app.get('/api/settings/gemini-key', authenticateToken, security.requirePermission('ai:use'), async (req, res) => {
  try {
    const key = await getEffectiveGeminiApiKey(req);
    const hasKey = !!(key && key.length > 5);
    const preview = hasKey ? `${key.substring(0, 6)}...${key.substring(key.length - 4)}` : null;
    let source = 'none';
    if (req.headers && req.headers['x-gemini-api-key']) {
      source = 'request-header';
    } else if (cachedDbGeminiApiKey) {
      source = 'database';
    } else if (process.env.GEMINI_API_KEY) {
      source = 'environment';
    }
    return res.json({
      success: true,
      configured: hasKey,
      preview: preview,
      source: source
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to inspect Gemini settings: ' + err.message });
  }
});

// POST Gemini API Key Save / Update
app.post('/api/settings/gemini-key', authenticateToken, security.requirePermission('settings:write'), async (req, res) => {
  try {
    const { apiKey } = req.body;
    
    // Clearing key
    if (apiKey === null || apiKey === undefined || apiKey === '') {
      if (usePostgres && pool) {
        await pool.query("DELETE FROM settings WHERE key = 'gemini_api_key'");
      } else {
        const db = readLocalDb();
        if (db.settings) delete db.settings.gemini_api_key;
        writeLocalDb(db);
      }
      cachedDbGeminiApiKey = '';
      lastDbKeyFetchTime = Date.now();
      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: req.user?.email || 'admin',
        actorRole: req.user?.canonicalRole || 'SUPER_ADMIN',
        action: 'SETTINGS_GEMINI_KEY_CLEARED',
        targetType: 'settings',
        targetId: 'gemini_api_key',
        details: 'Cleared Gemini API key from system settings.',
        req
      });
      return res.json({ success: true, message: 'Gemini API key cleared successfully.', configured: false });
    }

    const trimmedKey = sanitizeGeminiApiKey(apiKey);
    if (!trimmedKey || trimmedKey.length < 10) {
      return res.status(400).json({ success: false, error: 'Invalid API key format. Please provide a valid Gemini API key.' });
    }

    // Verify key with Gemini before saving
    try {
      await generateWithGemini(trimmedKey, 'Respond OK in 1 word');
    } catch (testErr) {
      console.warn('[Gemini AI] Key verification returned warning during save:', testErr.message);
      const isTransient = testErr.message && (
        testErr.message.includes('503') ||
        testErr.message.includes('429') ||
        testErr.message.includes('Quota exceeded') ||
        testErr.message.includes('high demand') ||
        testErr.message.includes('overloaded') ||
        testErr.message.includes('ResourceExhausted')
      );
      if (!isTransient && (
        testErr.message.includes('API_KEY_INVALID') || 
        testErr.message.includes('API key not valid') || 
        testErr.message.includes('400')
      )) {
        return res.status(400).json({ success: false, error: 'Google Gemini API key validation failed: ' + testErr.message });
      }
    }

    if (usePostgres && pool) {
      await pool.query(
        'INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"',
        ['gemini_api_key', JSON.stringify(trimmedKey)]
      );
    } else {
      const db = readLocalDb();
      db.settings = db.settings || {};
      db.settings.gemini_api_key = trimmedKey;
      writeLocalDb(db);
    }

    cachedDbGeminiApiKey = trimmedKey;
    lastDbKeyFetchTime = Date.now();
    const preview = `${trimmedKey.substring(0, 6)}...${trimmedKey.substring(trimmedKey.length - 4)}`;

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'admin',
      actorRole: req.user?.canonicalRole || 'SUPER_ADMIN',
      action: 'SETTINGS_GEMINI_KEY_UPDATED',
      targetType: 'settings',
      targetId: 'gemini_api_key',
      details: 'Verified and updated server Gemini API key.',
      req
    });

    return res.json({
      success: true,
      message: 'Gemini API key verified and saved successfully to database!',
      configured: true,
      preview: preview
    });
  } catch (err) {
    console.error('Save Gemini API key error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save Gemini API key: ' + err.message });
  }
});

// POST Test Gemini API Key
app.post('/api/ai/test-key', authenticateToken, security.requirePermission('ai:use'), async (req, res) => {
  try {
    const key = (req.body && req.body.apiKey) ? req.body.apiKey.trim() : await getEffectiveGeminiApiKey(req);
    if (!key) {
      return res.status(400).json({ success: false, error: 'No Gemini API key provided or configured.' });
    }

    const result = await generateWithGemini(key, 'Respond OK in 1 word');
    const reply = result.response.text().trim();
    return res.json({
      success: true,
      message: 'Google Gemini API connection verified and active!',
      reply: reply
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      error: 'Gemini connection test failed: ' + (err.message || 'Unknown error')
    });
  }
});

// AI OCR Document Auto-Enrollment Endpoint
app.post('/api/employees/ocr', authenticateToken, security.requirePermission('employees:create'), async (req, res) => {
  const { image } = req.body;
  if (!image) {
    return res.status(400).json({ error: 'Image data is required.' });
  }

  const apiKey = await getEffectiveGeminiApiKey(req);
  if (!apiKey || apiKey.trim() === '') {
    return res.status(400).json({ error: 'Gemini API Key is not configured on the server. Please add GEMINI_API_KEY in Card Studio or Settings.' });
  }

  try {
    const matches = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return res.status(400).json({ error: 'Invalid image format. Must be base64 data URL.' });
    }

    const mimeType = matches[1];
    const base64Data = matches[2];
    const magicCheck = security.validateImageMagicBytes(Buffer.from(base64Data, 'base64'), mimeType);
    if (!magicCheck.valid) {
      return res.status(400).json({ error: magicCheck.reason });
    }

    const part = {
      inlineData: {
        data: base64Data,
        mimeType: mimeType
      }
    };

    const prompt = `Extract all available details from this identity document (Aadhaar or PAN) and return a JSON object with this exact schema. If any field is not present or readable, return an empty string for that field:
{
  "name": "Full name of the person",
  "fatherName": "Father's name of the person (or Husband's name)",
  "dob": "Date of Birth in YYYY-MM-DD format (if readable, otherwise exact string)",
  "gender": "Gender (Male/Female/Other)",
  "mobile": "Phone number if shown",
  "bloodGroup": "Blood group if shown",
  "permanentAddress": "Full permanent address if shown",
  "documentNumber": "Aadhaar Card number or PAN number"
}

Do not include markdown or code block tags. Return only the raw JSON.`;

    const result = await generateWithGemini(apiKey, [part, prompt]);
    const text = result.response.text().trim();
    
    const { parseGeminiJson, normalizeDate, normalizeAadhaar, normalizeMobile } = require('./formProcessor');
    const data = parseGeminiJson(text);
    if (data.dob) data.dob = normalizeDate(data.dob);
    if (data.mobile) data.mobile = normalizeMobile(data.mobile) || data.mobile;
    if (data.bloodGroup) data.bloodGroup = (data.bloodGroup || '').toUpperCase().trim();
    if (data.documentNumber) {
      const adh = normalizeAadhaar(data.documentNumber);
      if (adh.raw && adh.raw.length === 12) {
        data.aadhaar = adh.raw;
        data.aadhaarFormatted = adh.formatted;
        data.aadhaarLast4 = adh.last4;
      }
    }
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Gemini OCR error:', error);
    const isQuota = error.message && (
      error.message.includes('429') ||
      error.message.includes('quota') ||
      error.message.includes('Quota exceeded') ||
      error.message.includes('ResourceExhausted')
    );
    if (isQuota) {
      return res.status(429).json({ error: 'AI quota exceeded or rate limit reached. Please retry in a few moments.' });
    }
    return res.status(500).json({ error: 'AI processing failed: ' + error.message });
  }
});

// 5B. One-Shot Form Scanner
app.post('/api/employees/scan-form', authenticateToken, security.requirePermission('employees:create'), async (req, res) => {
  const { image } = req.body;
  if (!image) {
    return res.status(400).json({ error: 'Form image data is required.' });
  }
  if (typeof image === 'string' && image.startsWith('data:image/')) {
    const m = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (!m || m.length !== 3) {
      return res.status(400).json({ error: 'Invalid image data URI format.' });
    }
    const magicCheck = security.validateImageMagicBytes(Buffer.from(m[2], 'base64'), m[1], 10 * 1024 * 1024);
    if (!magicCheck.valid) {
      return res.status(400).json({ error: magicCheck.reason });
    }
  }

  const apiKey = await getEffectiveGeminiApiKey(req);
  if (!apiKey || apiKey.trim() === '') {
    return res.status(400).json({ error: 'Gemini API Key is not configured on the server. Please add GEMINI_API_KEY in Card Studio or Settings.' });
  }

  try {
    const { processRegistrationForm } = require('./formProcessor');
    const result = await processRegistrationForm(image, apiKey);
    return res.json(result);
  } catch (error) {
    console.error('Form Scanner error:', error);
    const isQuota = error.message && (
      error.message.includes('429') ||
      error.message.includes('quota') ||
      error.message.includes('Quota exceeded') ||
      error.message.includes('ResourceExhausted')
    );
    if (isQuota) {
      return res.status(429).json({ error: 'AI quota exceeded or rate limit reached. Please retry in a few moments.' });
    }
    return res.status(500).json({ error: 'Form processing failed: ' + error.message });
  }
});

// AI Template Designer Route (Gemini Multimodal layout generation)
app.post('/api/templates/generate-ai', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  const { prompt, image } = req.body;
  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Text prompt description is required.' });
  }

  const apiKey = await getEffectiveGeminiApiKey(req);
  if (!apiKey || apiKey.trim() === '') {
    return res.status(400).json({ error: 'Gemini API Key is not configured. Please enter your Gemini API key in Card Studio or Settings.' });
  }

  try {
    const contents = [];

    // If an image reference is supplied, parse it and pass to Gemini
    if (image && typeof image === 'string' && image.startsWith('data:image/')) {
      const matches = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (matches && matches.length === 3) {
        contents.push({
          inlineData: {
            data: matches[2],
            mimeType: matches[1]
          }
        });
      }
    }

    const systemPrompt = `You are an elite graphic designer and ID badge visual architect.
Your mission is to generate a print-ready, pixel-perfect ID card layout configuration that FAITHFULLY AND EXACTLY REPLICATES the visual style, geometric shapes, colors, and layout of the user's reference image (or detailed prompt).

Return a raw JSON object matching the exact schema below. If any color is not specified, use a matching harmonious option. Return ONLY the JSON object, do not include markdown, code blocks, or comments.

JSON Schema:
{
  "name": "A short descriptive name for this template",
  "layout": "vertical" or "horizontal",
  "cardTheme": "organic-wave" or "geometric-tech" or "modern-pill" or "creative-social" or "classic",
  "cardTitle": "Large display heading in header, e.g. 'SECURITY ID CARD', 'STUDENT ID CARD', 'IDENTITY CARD', 'STAFF PASS'",
  "photoShape": "circle" or "squircle" or "standard",
  "nameStyle": "clean" or "banner" or "boxed",
  "barcodePosition": "bottom-right" or "bottom-left" or "bottom-center",
  "font": "'Plus Jakarta Sans', sans-serif" or "'JetBrains Mono', monospace" or "'Inter', sans-serif" or "'Poppins', sans-serif",
  "backgroundColor": "Hex color code for background body",
  "headerBgColor": "Hex color code for header bar / wave",
  "accentColor": "Hex color code for borders/accents/rings",
  "headerText": "Agency brand name (default: 'VALLEY SECURITY AGENCY')",
  "subheaderText": "Sub-title text under agency logo (default: 'SHAHIDGUNJ SRINAGAR KASHMIR')",
  "logoSize": integer (30 to 100),
  "headerHeight": integer (60 to 150),
  "headerFontSize": integer (10 to 24),
  "photoWidth": integer (60 to 130),
  "photoHeight": integer (70 to 165),
  "qrSize": integer (50 to 150),
  "detailsFontSize": integer (6 to 13),
  "nameFontSize": integer (8 to 22),
  "designationFontSize": integer (6 to 18),
  "labelColor": "Hex color code for field names",
  "valueColor": "Hex color code for field values",
  "rowPadding": integer (1 to 10),
  "labelWidth": integer (10 to 85),
  "labelValueSpacing": integer (0 to 80),
  "logo": "preset-vsa-logo" or "preset-shield" or "preset-star" or "preset-eagle",
  "signature": "preset-vsa-sig" or "preset-sig1" or "preset-sig2",
  "fields": {
    "photo": boolean,
    "name": boolean,
    "designation": boolean,
    "department": boolean,
    "empid": boolean,
    "father": boolean,
    "phone": boolean,
    "email": boolean,
    "blood": boolean,
    "address": boolean,
    "signature": boolean,
    "qrcode": boolean,
    "barcode": boolean,
    "validity": boolean
  }
}

CRITICAL DESIGN ARCHETYPES & CONTRAST RULES (EXACT VISUAL REPLICATION):
1. THEME IDENTIFICATION FROM REFERENCE IMAGES (100% VISUAL CLONING):
   - "organic-wave" (Hanover & Tyke Wave Style):
     * Visual traits: Sweeping fluid dual-tone curved wave header, subtle background guilloche wave curves, circular photo cutout on the left overlapping the wave curve with a thick accent-colored outer ring, barcode positioned directly under the photo on the bottom-left, matching curved bottom wave accent, large two-line display title (e.g. 'STUDENT ID CARD' or 'SECURITY ID CARD') on the right of the top wave.
     * Settings: layout: "horizontal", cardTheme: "organic-wave", photoShape: "circle", barcodePosition: "bottom-left", nameStyle: "clean", backgroundColor: "#ffffff", headerBgColor: "#0d7a6e", accentColor: "#009688", labelColor: "#1e293b", valueColor: "#0f172a".
   - "geometric-tech" (Borcelle Tech Chevron Style):
     * Visual traits: Modern multi-layer angular chevrons (polygon clip-paths) at top and bottom, circular or squircle photo with bold accent ring, solid color rectangular name banner pill, centered barcode with 'ID.' label, high-tech security aesthetic.
     * Settings: layout: "vertical", cardTheme: "geometric-tech", photoShape: "circle", barcodePosition: "bottom-center", nameStyle: "banner", backgroundColor: "#ffffff", headerBgColor: "#0c2340", accentColor: "#2563eb", labelColor: "#475569", valueColor: "#0f172a".
   - "modern-pill" (Salford & Co. Corporate Green Pill Style):
     * Visual traits: Deep forest green rounded pill container on top-left displaying 'SECURITY ID CARD', squircle photo on left with barcode underneath, clean colon-aligned details table, striped geometric tech accent bar with green dots at bottom.
     * Settings: layout: "horizontal", cardTheme: "modern-pill", photoShape: "squircle", barcodePosition: "bottom-left", nameStyle: "clean", backgroundColor: "#ffffff", headerBgColor: "#006039", accentColor: "#006039", labelColor: "#1e293b", valueColor: "#0f172a".
   - "creative-social" (Indira Seruni Wave Style):
     * Visual traits: Japanese seigaiha wave pattern background, framed portrait card with handle, QR code on right, bottom barcode pill.
     * Settings: layout: "vertical", cardTheme: "creative-social", photoShape: "squircle", barcodePosition: "bottom-left", nameStyle: "boxed", backgroundColor: "#f8fafc", headerBgColor: "#78350f", accentColor: "#b45309".
   - "classic": Traditional structured rectangular enterprise security card.

2. CONTRAST & READABILITY DISCIPLINE (NEVER PRODUCE UNREADABLE CARDS):
   - High contrast is mandatory. NEVER use dark text on dark backgrounds or light text on light backgrounds.
   - For "organic-wave", "modern-pill", and "geometric-tech": The main card body backgroundColor MUST BE light/clean (#FFFFFF, #F8FAFC) so employee details, QR code, and barcode are razor-sharp. Do NOT flood the entire card with dark green or dark blue!
   - When backgroundColor is light, set labelColor to crisp slate (#1E293B or #475569) and valueColor to deep charcoal/black (#0F172A).
   - If backgroundColor is intentionally dark (#0B0F19, #0F172A), labelColor must be light muted (#94A3B8) and valueColor must be bright white (#FFFFFF).`;

    contents.push(prompt + "\n\n" + systemPrompt);

    const result = await generateWithGemini(apiKey, contents);
    const responseText = result.response.text().trim();
    
    const { parseGeminiJson } = require('./formProcessor');
    const data = parseGeminiJson(responseText);
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Gemini Design Generator error:', error);
    const errMsg = String(error.message || '');
    const isInvalidKey = errMsg.includes('API_KEY_INVALID') || errMsg.toLowerCase().includes('api key not valid');
    if (isInvalidKey) {
      return res.status(400).json({
        error: 'Gemini API key is invalid or expired (API_KEY_INVALID). Open Card Studio Key Settings or Settings -> Google Gemini AI Engine (or Render GEMINI_API_KEY env var) and save a valid AIza... or AQ.... key.'
      });
    }
    const isQuota = (
      errMsg.includes('429') ||
      errMsg.includes('quota') ||
      errMsg.includes('Quota exceeded') ||
      errMsg.includes('ResourceExhausted')
    );
    if (isQuota) {
      return res.status(429).json({ error: 'AI quota exceeded or rate limit reached. Please retry in a few moments.' });
    }
    return res.status(500).json({ error: 'AI design processing failed: ' + errMsg });
  }
});


// 6. Employee Update Profile
const ALLOWED_EMPLOYEE_STATUSES = employeesLib.ALLOWED_EMPLOYEE_STATUSES;

app.put('/api/employees/:id', authenticateToken, security.requirePermission('employees:update'), async (req, res) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  const empId = req.params.id;
  const updateData = { ...req.body };

  if (updateData.status !== undefined) {
    const checkSt = employeesLib.normalizeEmployeeStatus(updateData.status);
    if (!checkSt.valid) {
      return res.status(400).json({ error: checkSt.error });
    }
  }

  try {
    let existingEmp = null;
    const empCtx = { usePostgres, pool, readLocalDb, writeLocalDb };

    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT data FROM employees WHERE id = $1', [empId]);
      if (dbRes.rows.length > 0) {
        existingEmp = typeof dbRes.rows[0].data === 'string' ? JSON.parse(dbRes.rows[0].data) : dbRes.rows[0].data;
      }
    } else {
      const db = readLocalDb();
      existingEmp = db.employees.find(e => e.id === empId);
    }

    if (!existingEmp) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    if (updateData.status !== undefined && updateData.status !== existingEmp.status && !security.hasPermission(req.user.canonicalRole, 'employees:status')) {
      return res.status(403).json({ success: false, error: 'Forbidden: Role lacks employees:status permission.' });
    }

    // Preserve server-managed token & creation timestamp on profile edits, and deep-merge documents safely
    delete updateData.secureToken;
    const mergedEmp = employeesLib.normalizeEmployeePayload(updateData, existingEmp);
    mergedEmp.id = empId;
    mergedEmp.employeeCode = empId;
    mergedEmp.secureToken = existingEmp.secureToken || crypto.randomBytes(16).toString('hex');
    mergedEmp.updatedAt = new Date().toISOString();

    const prevHadPhoto = Boolean(existingEmp.documents && existingEmp.documents.photo);
    const prevHadSig = Boolean(existingEmp.documents && existingEmp.documents.signature);

    // Apply compression and separate updated photo or signature only if added/replaced/explicitly cleared
    let photoBase64 = null;
    let signatureBase64 = null;
    let updatePhoto = false;
    let updateSignature = false;

    if (mergedEmp.documents) {
      // Photo processing
      if (mergedEmp.documents.photo) {
        if (mergedEmp.documents.photo.startsWith('data:image/')) {
          mergedEmp.documents.photo = await compressImageBase64(mergedEmp.documents.photo, 300, null);
          photoBase64 = mergedEmp.documents.photo;
          mergedEmp.documents.photo = `/api/employees/${empId}/photo`;
          updatePhoto = true;
        } else if (mergedEmp.documents.photo.startsWith('/api/') || mergedEmp.documents.photo.startsWith('http')) {
          // Keep existing clean URL (strip ephemeral ?token= query param before persisting)
          mergedEmp.documents.photo = `/api/employees/${empId}/photo`;
        }
      } else if (prevHadPhoto) {
        // Explicit photo clear
        updatePhoto = true;
      }

      // Signature processing
      if (mergedEmp.documents.signature) {
        if (mergedEmp.documents.signature.startsWith('data:image/')) {
          mergedEmp.documents.signature = await compressImageBase64(mergedEmp.documents.signature, 300, 150, 'contain');
          signatureBase64 = mergedEmp.documents.signature;
          mergedEmp.documents.signature = `/api/employees/${empId}/signature`;
          updateSignature = true;
        } else if (mergedEmp.documents.signature.startsWith('/api/') || mergedEmp.documents.signature.startsWith('http')) {
          mergedEmp.documents.signature = `/api/employees/${empId}/signature`;
        }
      } else if (prevHadSig) {
        // Explicit signature clear
        updateSignature = true;
      }
    }

    const dupResult = await employeesLib.detectEmployeeDuplicates(empCtx, mergedEmp, {
      excludeId: empId,
      persistFlag: true
    });
    mergedEmp.duplicateFlag = dupResult.duplicateFlag;
    mergedEmp.duplicateMatchIds = dupResult.duplicateMatchIds;

    const actorEmail = req.user?.email || 'system';
    const actorRole = req.user?.canonicalRole || 'ADMIN';

    if (usePostgres && pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (updatePhoto || updateSignature) {
          const checkRes = await client.query('SELECT 1 FROM employee_photos WHERE employee_id = $1', [empId]);
          if (checkRes.rows.length > 0) {
            let query = 'UPDATE employee_photos SET updated_at = NOW()';
            const params = [empId];
            let paramIdx = 2;
            if (updatePhoto) {
              query += `, photo = $${paramIdx}`;
              params.push(photoBase64);
              paramIdx++;
            }
            if (updateSignature) {
              query += `, signature = $${paramIdx}`;
              params.push(signatureBase64);
              paramIdx++;
            }
            query += ` WHERE employee_id = $1`;
            await client.query(query, params);
          } else {
            await client.query('INSERT INTO employee_photos (employee_id, photo, signature) VALUES ($1, $2, $3)', [empId, photoBase64, signatureBase64]);
          }
        }
        await client.query('UPDATE employees SET data = $2, updated_at = NOW() WHERE id = $1', [empId, JSON.stringify(mergedEmp)]);
        await employeesLib.persistEmployeeNormalizedData(empCtx, mergedEmp, {
          previousEmp: existingEmp,
          action: 'UPDATE',
          actorEmail,
          actorRole,
          sourceEndpoint: 'PUT /api/employees/:id',
          client
        });
        if (mergedEmp.canonicalStatus === 'ACTIVE' && !mergedEmp.isArchived) {
          await cardsLib.activatePendingCardsForEmployees(empCtx, mergedEmp.id, { client });
        }
        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } else {
      if (updatePhoto || updateSignature) {
        const photosDb = readPhotosDb();
        if (!photosDb[empId]) photosDb[empId] = {};
        if (updatePhoto) {
          if (photoBase64) photosDb[empId].photo = photoBase64;
          else delete photosDb[empId].photo;
        }
        if (updateSignature) {
          if (signatureBase64) photosDb[empId].signature = signatureBase64;
          else delete photosDb[empId].signature;
        }
        writePhotosDb(photosDb);
      }
      const db = readLocalDb();
      const idx = db.employees.findIndex(e => e.id === empId);
      if (idx !== -1) {
        db.employees[idx] = mergedEmp;
        if (mergedEmp.canonicalStatus === 'ACTIVE' && !mergedEmp.isArchived) {
          await cardsLib.activatePendingCardsForEmployees(empCtx, mergedEmp.id, { dbRef: db });
        }
        writeLocalDb(db);
      }
      await employeesLib.persistEmployeeNormalizedData(empCtx, mergedEmp, {
        previousEmp: existingEmp,
        action: 'UPDATE',
        actorEmail,
        actorRole,
        sourceEndpoint: 'PUT /api/employees/:id'
      });
    }
    invalidateEmployeeMediaCache(empId);
    if (mergedEmp && mergedEmp.secureToken) {
      employeeTokenMemoryCache.set(empId, mergedEmp.secureToken);
    }

    // Trigger Telegram alert for Admin Dashboard update/approval
    await recordNotification(
      'EMPLOYEE_UPDATED',
      empId,
      mergedEmp.name,
      mergedEmp.department || 'General',
      `Employee profile ${mergedEmp.name} (${empId}) updated/approved in Admin Dashboard.`
    );

    // Dynamic token append for response
    const responseData = JSON.parse(JSON.stringify(mergedEmp));
    if (responseData.documents) {
      if (responseData.documents.photo && responseData.documents.photo.startsWith('/api/')) {
        responseData.documents.photo = `${responseData.documents.photo}?token=${responseData.secureToken}`;
      }
      if (responseData.documents.signature && responseData.documents.signature.startsWith('/api/')) {
        responseData.documents.signature = `${responseData.documents.signature}?token=${responseData.secureToken}`;
      }
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail,
      actorRole,
      action: 'EMPLOYEE_UPDATED',
      targetType: 'employee',
      targetId: empId,
      details: `Updated employee ${mergedEmp.name || empId} (status=${mergedEmp.status || 'Active'}).`,
      metadata: {
        previousStatus: existingEmp.status || null,
        newStatus: mergedEmp.status || null,
        photoUpdated: updatePhoto,
        signatureUpdated: updateSignature
      },
      req
    });

    return res.json(responseData);
  } catch (e) {
    console.error('Error updating employee:', e);
    return res.status(e.statusCode || 500).json({ error: e.message || 'Failed to update employee details.' });
  }
});

// 6B. Safe Employee Archival (Preserves documents, photos, renewals, and full audit history)
app.post('/api/employees/:id/archive', authenticateToken, security.requirePermission('employees:status'), async (req, res) => {
  const empId = req.params.id;
  const reason = String(req.body?.reason || 'ARCHIVED_BY_ADMIN').trim().slice(0, 300);
  try {
    const empCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const archivedEmp = await employeesLib.archiveEmployeeRecord(empCtx, empId, {
      reason,
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      req
    });
    if (!archivedEmp) {
      return res.status(404).json({ error: 'Employee not found.' });
    }
    return res.json({ success: true, archived: true, employee: archivedEmp });
  } catch (e) {
    console.error('Error archiving employee:', e);
    return res.status(500).json({ error: 'Failed to archive employee record.' });
  }
});

// 7. Employee Delete Profile
app.delete('/api/employees/:id', authenticateToken, security.requirePermission('employees:delete'), async (req, res) => {
  const empId = req.params.id;
  try {
    if (usePostgres && pool) {
      await pool.query('DELETE FROM employee_photos WHERE employee_id = $1', [empId]);
      await pool.query('DELETE FROM employees WHERE id = $1', [empId]);
    } else {
      const db = readLocalDb();
      const photosDb = readPhotosDb();
      delete photosDb[empId];
      writePhotosDb(photosDb);
      const idx = db.employees.findIndex(e => e.id === empId);
      if (idx !== -1) {
        db.employees.splice(idx, 1);
        writeLocalDb(db);
      }
    }
    invalidateEmployeeMediaCache(empId);
    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'EMPLOYEE_DELETED',
      targetType: 'employee',
      targetId: empId,
      details: `Deleted employee record ${empId}.`,
      req
    });
    return res.json({ success: true, message: 'Employee deleted successfully.' });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to delete employee.' });
  }
});

// 7B. Bulk Employee Delete
app.post('/api/employees/bulk-delete', authenticateToken, security.requirePermission('employees:delete'), async (req, res) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  let employeeIds = req.body.employeeIds;
  if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
    return res.status(400).json({ error: 'No employee IDs provided for bulk deletion.' });
  }
  const idCheck = validateStringIdArray(employeeIds, { min: 1, max: 500, label: 'employeeIds' });
  if (!idCheck.valid) {
    return res.status(400).json({ error: idCheck.error });
  }
  employeeIds = idCheck.ids;

  try {
    let deletedCount = 0;
    if (usePostgres && pool) {
      await pool.query('DELETE FROM employee_photos WHERE employee_id = ANY($1::text[])', [employeeIds]);
      const delRes = await pool.query('DELETE FROM employees WHERE id = ANY($1::text[])', [employeeIds]);
      deletedCount = delRes.rowCount || employeeIds.length;
    } else {
      const db = readLocalDb();
      const photosDb = readPhotosDb();
      employeeIds.forEach(id => {
        delete photosDb[id];
      });
      writePhotosDb(photosDb);
      const beforeLen = db.employees.length;
      db.employees = db.employees.filter(e => !employeeIds.includes(e.id));
      deletedCount = beforeLen - db.employees.length;
      writeLocalDb(db);
    }
    employeeIds.forEach(id => invalidateEmployeeMediaCache(id));
    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'EMPLOYEE_BULK_DELETED',
      targetType: 'employee',
      targetId: `${deletedCount}_records`,
      details: `Bulk deleted ${deletedCount} employee record(s).`,
      metadata: { count: deletedCount, employeeIds: employeeIds.slice(0, 50) },
      req
    });
    return res.json({ success: true, count: deletedCount, message: `Successfully deleted ${deletedCount} employee(s).` });
  } catch (e) {
    console.error('Error in bulk delete:', e);
    return res.status(500).json({ error: 'Failed to bulk delete employees.' });
  }
});

// 7C. Bulk Employee Status Update (Accept / Reject / Suspend / Fired / Left / Archived)
app.post('/api/employees/bulk-status', authenticateToken, security.requirePermission('employees:status'), async (req, res) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  const idCheck = validateStringIdArray(req.body.employeeIds, { min: 1, max: 500, label: 'employeeIds' });
  if (!idCheck.valid) {
    return res.status(400).json({ error: idCheck.error });
  }
  const employeeIds = idCheck.ids;
  const { status } = req.body;

  const normSt = employeesLib.normalizeEmployeeStatus(status);
  if (!status || !normSt.valid) {
    return res.status(400).json({ error: `Invalid target status: ${status || 'empty'}` });
  }
  const targetStatus = normSt.status;
  const canonicalStatus = normSt.canonicalStatus;
  const isArchived = Boolean(normSt.isArchived);
  const actorEmail = req.user?.email || 'system';

  try {
    let updatedCount = 0;
    if (usePostgres && pool) {
      const prevRes = await pool.query(
        'SELECT id, COALESCE(status, data->>\'status\') AS prev_status FROM employees WHERE id = ANY($1::text[])',
        [employeeIds]
      );
      const updRes = await pool.query(
        `UPDATE employees
         SET data = data || jsonb_strip_nulls(jsonb_build_object(
               'status', $1::text,
               'canonicalStatus', $2::text,
               'verificationStatus', CASE WHEN $2::text = 'ACTIVE' AND COALESCE(canonical_status, data->>'canonicalStatus') IN ('PENDING', 'DOCUMENTS_INCOMPLETE') THEN 'VERIFIED' ELSE NULL END,
               'isArchived', $3::boolean,
               'archivedAt', CASE WHEN $3::boolean THEN to_jsonb(to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE NULL END
             )),
             status = $1::text,
             canonical_status = $2::text,
             verification_status = CASE WHEN $2::text = 'ACTIVE' AND COALESCE(canonical_status, data->>'canonicalStatus') IN ('PENDING', 'DOCUMENTS_INCOMPLETE') THEN 'VERIFIED' ELSE verification_status END,
             is_archived = $3::boolean,
             archived_at = CASE WHEN $3::boolean THEN COALESCE(archived_at, NOW()) ELSE archived_at END,
             updated_by = $4::text,
             record_version = COALESCE(record_version, 1) + 1,
             updated_at = NOW()
         WHERE id = ANY($5::text[])`,
        [targetStatus, canonicalStatus, isArchived, actorEmail, employeeIds]
      );
      updatedCount = updRes.rowCount || 0;
      if (canonicalStatus === 'ACTIVE' && !isArchived) {
        await cardsLib.activatePendingCardsForEmployees({ usePostgres, pool, readLocalDb, writeLocalDb }, employeeIds);
      }
      for (const r of prevRes.rows) {
        await pool.query(
          `INSERT INTO employee_status_history (
             employee_id, from_status, to_status, canonical_status, reason, changed_by, metadata
           ) VALUES ($1, $2, $3, $4, 'BULK_STATUS_UPDATE', $5, $6::jsonb)`,
          [r.id, r.prev_status || null, targetStatus, canonicalStatus, actorEmail, JSON.stringify({ isArchived })]
        );
      }
    } else {
      const db = readLocalDb();
      if (!Array.isArray(db.employee_status_history)) db.employee_status_history = [];
      const nowIso = new Date().toISOString();
      (db.employees || []).forEach(emp => {
        if (employeeIds.includes(emp.id)) {
          const prevStatus = emp.status || null;
          const prevCanonical = emp.canonicalStatus || (prevStatus ? (employeesLib.normalizeEmployeeStatus(prevStatus).canonicalStatus || '') : '');
          emp.status = targetStatus;
          emp.canonicalStatus = canonicalStatus;
          if (canonicalStatus === 'ACTIVE' && (prevCanonical === 'PENDING' || prevCanonical === 'DOCUMENTS_INCOMPLETE')) {
            emp.verificationStatus = 'VERIFIED';
          }
          if (isArchived) {
            emp.isArchived = true;
            emp.archivedAt = emp.archivedAt || nowIso;
          } else {
            emp.isArchived = false;
          }
          emp.updatedAt = nowIso;
          db.employee_status_history.unshift({
            id: (db.employee_status_history[0]?.id || 0) + 1,
            employeeId: emp.id,
            fromStatus: prevStatus,
            toStatus: targetStatus,
            canonicalStatus,
            reason: 'BULK_STATUS_UPDATE',
            changedBy: actorEmail,
            changedAt: nowIso
          });
          updatedCount++;
        }
      });
      if (canonicalStatus === 'ACTIVE' && !isArchived) {
        await cardsLib.activatePendingCardsForEmployees({ usePostgres, pool, readLocalDb, writeLocalDb }, employeeIds, { dbRef: db });
      }
      writeLocalDb(db);
    }
    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'EMPLOYEE_BULK_STATUS',
      targetType: 'employee',
      targetId: targetStatus,
      details: `Bulk updated ${updatedCount} employee(s) to status '${targetStatus}'.`,
      metadata: { targetStatus, canonicalStatus, count: updatedCount, employeeIds: employeeIds.slice(0, 50) },
      req
    });
    return res.json({ success: true, count: updatedCount, status: targetStatus, canonicalStatus, message: `Successfully set ${updatedCount} employee(s) to ${targetStatus}.` });
  } catch (e) {
    console.error('Error in bulk status update:', e);
    return res.status(500).json({ error: 'Failed to bulk update status.' });
  }
});

// Asynchronous Git Sync utility function (saves backup and pushes to GitHub & Render)
let isGitSyncing = false;
let pendingGitSync = false;

async function syncDatabaseToGit() {
  // Security remediation (F1-01 / F1-05): Automated PII dump to db.json.backup and
  // shell-based git commits/pushes are permanently disabled. Use encrypted DB backups.
  return;
}

// 7.5. AI Dashboard Insights Endpoint (Protected)
app.get('/api/ai/dashboard-insights', authenticateToken, security.requirePermission('analytics:read'), async (req, res) => {
  try {
    const apiKey = (await getEffectiveGeminiApiKey(req) || '').trim();
    if (!apiKey) {
      return res.status(503).json({
        success: false,
        error: 'AI Insights service unconfigured or unavailable (GEMINI_API_KEY is missing).'
      });
    }

    // 1. Fetch all employees
    let employees = [];
    if (usePostgres && pool) {
      const dbRes = await pool.query('SELECT data FROM employees');
      employees = dbRes.rows.map(r => r.data);
    } else {
      employees = readLocalDb().employees || [];
    }

    // 2. Gather stats
    const totalEmployees = employees.length;
    const activeEmployees = employees.filter(e => e.status === 'Active').length;
    const pendingEmployees = employees.filter(e => e.status === 'Pending').length;

    const now = new Date();
    const alertThreshold = new Date();
    alertThreshold.setDate(now.getDate() + 30);
    
    let expiredOrExpiring = 0;
    let missingPoliceVerification = 0;
    let missingAadhaar = 0;
    const distribution = {};

    employees.forEach(emp => {
      // Calculate expiration date
      let cardIssue = emp.cardIssueDate || emp.joiningDate || '2026-06-04';
      let years = parseInt(emp.cardValidity || 3);
      let expDate = new Date(cardIssue);
      expDate.setFullYear(expDate.getFullYear() + years);
      
      if (emp.status === 'Active' && expDate <= alertThreshold) {
        expiredOrExpiring++;
      }

      // Department-wise distribution
      if (emp.status === 'Active' && emp.department) {
        distribution[emp.department] = (distribution[emp.department] || 0) + 1;
      }

      // Documents check
      if (emp.documents) {
        if (emp.documents.policeVerification === 'Pending') missingPoliceVerification++;
        if (emp.documents.aadhaar === 'Pending') missingAadhaar++;
      }
    });

    // 3. Prompt Gemini with auto-fallback

    const prompt = `You are the AI Operations Advisor for Valley Security Service Agency (VSSA), an elite corporate security guard provider in Kashmir.
Here is the current real-time operations database state for our guards:
- Total Employees: ${totalEmployees}
- Active Guards on Duty: ${activeEmployees}
- Pending Approvals: ${pendingEmployees}
- Expired/Expiring ID Cards: ${expiredOrExpiring}
- Missing Police Verification: ${missingPoliceVerification}
- Missing Aadhaar Card: ${missingAadhaar}
- Department-wise Active Deployments: ${JSON.stringify(distribution)}

Analyze this data and generate exactly 3 or 4 highly professional, brief, actionable insights for the HR Manager.
Each insight must follow a clean operations priority (e.g. Compliance alerts, staffing optimizations, or registration warnings). Do not write generic or verbose text. Keep it premium, direct, and concise.

Format the output strictly as a JSON object matching this schema:
{
  "insights": [
    {
      "type": "critical" | "warning" | "success" | "info",
      "title": "Short title describing the insight",
      "message": "Detailed actionable message (max 2 sentences)",
      "actionLabel": "Action button text (Optional)",
      "actionHash": "Shortcut hash (Optional, e.g. '#employees', '#templates', '#inbox')"
    }
  ]
}`;

    const generatePromise = generateWithGemini(apiKey, prompt, {
      generationConfig: { responseMimeType: 'application/json' }
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('AI request timed out after 5000ms')), 5000)
    );
    const result = await Promise.race([generatePromise, timeoutPromise]);
    const responseText = result.response.text().trim();
    
    const { parseGeminiJson } = require('./formProcessor');
    const parsedData = parseGeminiJson(responseText);
    return res.json({ success: true, insights: parsedData.insights || [] });

  } catch (err) {
    console.error('AI Dashboard Insights Error:', err.message);
    return res.status(503).json({ success: false, error: 'AI Insights service unavailable: ' + err.message });
  }
});

// 8. Classifications GET (Protected)
app.get('/api/classifications', authenticateToken, security.requirePermission('classifications:read'), async (req, res) => {
  try {
    return res.json(await getClassificationsPayload());
  } catch (e) {
    return res.status(500).json({ error: 'Failed to load classifications.' });
  }
});

// 9. Classifications POST Update (Protected)
app.post('/api/classifications', authenticateToken, security.requirePermission('classifications:write'), async (req, res) => {
  const { departments, designations, manpowerTypes } = req.body;
  try {
    if (usePostgres && pool) {
      if (departments) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['departments', JSON.stringify(departments)]);
      if (designations) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['designations', JSON.stringify(designations)]);
      if (manpowerTypes) await pool.query('INSERT INTO settings (key, "value") VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET "value" = EXCLUDED."value"', ['manpowerTypes', JSON.stringify(manpowerTypes)]);
    } else {
      const db = readLocalDb();
      db.departments = departments || [];
      db.designations = designations || [];
      db.manpowerTypes = manpowerTypes || [];
      writeLocalDb(db);
    }
    // Trigger background Git Sync to GitHub and Render
    syncDatabaseToGit();

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'CLASSIFICATIONS_UPDATED',
      targetType: 'settings',
      targetId: 'classifications',
      details: `Updated classifications taxonomy (${Array.isArray(departments) ? departments.length : 0} depts, ${Array.isArray(designations) ? designations.length : 0} designations).`,
      req
    });

    return res.json({ success: true, departments, designations, manpowerTypes });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to update classifications.' });
  }
});

// 10. Templates GET (Protected)
const OFFICE_TEMPLATE_SEED = {
  id: 'tpl-office',
  name: 'office',
  cardTitle: 'ADMIN',
  layout: 'horizontal',
  cardTheme: 'organic-wave',
  photoShape: 'circle',
  nameStyle: 'clean',
  barcodePosition: 'bottom-center',
  font: "'Playfair Display', 'Georgia', serif",
  backgroundColor: '#ffffff',
  headerBgColor: '#7a0c0c',
  accentColor: '#c8102e',
  labelColor: '#64748b',
  valueColor: '#c8102e',
  headerText: 'VALLEY SECURITY AGENCY',
  subheaderText: 'SHAHIDGUNJ SRINAGAR 7889311608',
  logoSize: 42,
  headerHeight: 65,
  headerFontSize: 12,
  photoWidth: 115,
  photoHeight: 115,
  photoTopOffset: 12,
  qrSize: 62,
  detailsFontSize: 8.5,
  nameFontSize: 18,
  designationFontSize: 11,
  rowPadding: 2,
  labelWidth: 38,
  labelValueSpacing: 6,
  logo: 'preset-vsa-logo',
  signature: 'preset-vsa-sig',
  fields: {
    photo: true,
    name: true,
    designation: true,
    department: true,
    empid: true,
    father: true,
    phone: true,
    email: false,
    blood: true,
    address: true,
    signature: true,
    qrcode: true,
    barcode: true,
    validity: true
  },
  fieldOrder: ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone'],
  isVisualTemplate: true
};

app.get('/api/templates', authenticateToken, security.requirePermission('templates:read'), async (req, res) => {
  try {
    const includeArchived = String(req.query.includeArchived || '').toLowerCase() === 'true';
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const templates = await templatesLib.listTemplates(tplCtx, {
      includeArchived,
      officeSeed: OFFICE_TEMPLATE_SEED,
      sharpFn: sharp,
      onOfficeReseed: () => console.log('Auto-reseeded missing office template into templates collection')
    });
    return res.json(templates);
  } catch (e) {
    console.error('Failed to load badge templates:', e);
    return res.status(500).json({ error: 'Failed to load badge templates.' });
  }
});

app.get('/api/templates/:id/versions', authenticateToken, security.requirePermission('templates:read'), async (req, res) => {
  try {
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const versions = await templatesLib.getTemplateVersions(tplCtx, req.params.id);
    return res.json({ success: true, templateId: req.params.id, versions });
  } catch (e) {
    console.error('Failed to load template versions:', e);
    return res.status(500).json({ error: 'Failed to load template versions.' });
  }
});

// 11. Templates POST Save (Protected, Immutable Design Versioning + Sharp Compression)
app.post('/api/templates', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  const rawTpl = req.body;
  if (rawTpl.elements !== undefined && !Array.isArray(rawTpl.elements)) {
    return res.status(400).json({ error: 'Template elements must be an array.' });
  }
  try {
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const actorEmail = req.user?.email || 'system';
    const savedTpl = await templatesLib.persistTemplateWithVersioning(tplCtx, rawTpl, {
      actorEmail,
      sharpFn: sharp
    });

    syncDatabaseToGit();

    await security.recordAuditLog(tplCtx, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'TEMPLATE_SAVED',
      targetType: 'template',
      targetId: savedTpl.id,
      details: `Saved ID card template '${savedTpl.name || savedTpl.id}' (v${savedTpl.activeVersionNumber || 1}, ${savedTpl.cardStandard} ${savedTpl.widthMm}x${savedTpl.heightMm}mm).`,
      metadata: { versionNumber: savedTpl.activeVersionNumber, cardStandard: savedTpl.cardStandard },
      req
    });

    return res.json(savedTpl);
  } catch (e) {
    console.error('Failed to save template:', e);
    return res.status(e.statusCode || 500).json({ error: e.message || 'Failed to save template.' });
  }
});

app.post('/api/templates/:id/duplicate', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  try {
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const actorEmail = req.user?.email || 'system';
    const cloned = await templatesLib.duplicateTemplate(tplCtx, req.params.id, {
      newName: req.body?.name || null,
      actorEmail,
      sharpFn: sharp
    });
    if (!cloned) return res.status(404).json({ error: 'Source template not found.' });

    await security.recordAuditLog(tplCtx, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'TEMPLATE_DUPLICATED',
      targetType: 'template',
      targetId: cloned.id,
      details: `Duplicated template '${req.params.id}' to '${cloned.name}' (${cloned.id}).`,
      req
    });

    return res.status(201).json({ success: true, template: cloned });
  } catch (e) {
    console.error('Failed to duplicate template:', e);
    return res.status(500).json({ error: 'Failed to duplicate template.' });
  }
});

app.post('/api/templates/:id/set-default', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  try {
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const actorEmail = req.user?.email || 'system';
    const updated = await templatesLib.setDefaultTemplate(tplCtx, req.params.id, { actorEmail });
    if (!updated) return res.status(404).json({ error: 'Template not found.' });

    await security.recordAuditLog(tplCtx, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'TEMPLATE_SET_DEFAULT',
      targetType: 'template',
      targetId: req.params.id,
      details: `Set '${updated.name || req.params.id}' as default ID card template.`,
      req
    });

    return res.json({ success: true, template: updated });
  } catch (e) {
    console.error('Failed to set default template:', e);
    return res.status(500).json({ error: 'Failed to set default template.' });
  }
});

app.post('/api/templates/:id/restore-version', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  try {
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    let versionId = req.body?.versionId;
    if (!versionId && req.body?.versionNumber !== undefined) {
      const vers = await templatesLib.getTemplateVersions(tplCtx, req.params.id);
      const matched = vers.find((v) => Number(v.versionNumber) === Number(req.body.versionNumber));
      if (matched) versionId = matched.id;
    }
    if (!versionId) return res.status(400).json({ error: 'versionId or valid versionNumber is required.' });

    const actorEmail = req.user?.email || 'system';
    const restored = await templatesLib.restoreTemplateVersion(tplCtx, req.params.id, versionId, {
      actorEmail,
      sharpFn: sharp
    });
    if (!restored) return res.status(404).json({ error: 'Template version not found.' });

    await security.recordAuditLog(tplCtx, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'TEMPLATE_VERSION_RESTORED',
      targetType: 'template',
      targetId: req.params.id,
      details: `Restored version #${versionId} on template '${restored.name || req.params.id}'.`,
      req
    });

    return res.json({ success: true, template: restored });
  } catch (e) {
    console.error('Failed to restore template version:', e);
    return res.status(500).json({ error: 'Failed to restore template version.' });
  }
});

app.post('/api/templates/:id/archive', authenticateToken, security.requirePermission('templates:write'), async (req, res) => {
  try {
    const archived = req.body?.archived !== undefined ? Boolean(req.body.archived) : true;
    const tplCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const actorEmail = req.user?.email || 'system';
    const updated = await templatesLib.archiveTemplate(tplCtx, req.params.id, { archived, actorEmail });
    if (!updated) return res.status(404).json({ error: 'Template not found.' });

    await security.recordAuditLog(tplCtx, {
      actorEmail,
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: archived ? 'TEMPLATE_ARCHIVED' : 'TEMPLATE_UNARCHIVED',
      targetType: 'template',
      targetId: req.params.id,
      details: `${archived ? 'Archived' : 'Restored'} template '${updated.name || req.params.id}'.`,
      req
    });

    return res.json({ success: true, template: updated });
  } catch (e) {
    console.error('Failed to archive template:', e);
    return res.status(e.statusCode || 500).json({ error: e.message || 'Failed to archive template.' });
  }
});

// 12. Templates DELETE (Protected)
app.delete('/api/templates/:id', authenticateToken, security.requirePermission('templates:delete'), async (req, res) => {
  const tplId = req.params.id;
  try {
    if (usePostgres && pool) {
      await pool.query('DELETE FROM id_card_templates WHERE id = $1', [tplId]).catch(() => {});
      await pool.query('DELETE FROM templates WHERE id = $1', [tplId]);
    } else {
      const db = readLocalDb();
      if (!db.templates) db.templates = [];
      const idx = db.templates.findIndex(t => t.id === tplId);
      if (idx !== -1) {
        db.templates.splice(idx, 1);
      }
      if (Array.isArray(db.id_card_templates)) {
        db.id_card_templates = db.id_card_templates.filter(t => t.id !== tplId);
      }
      if (Array.isArray(db.id_card_design_versions)) {
        db.id_card_design_versions = db.id_card_design_versions.filter(v => v.templateId !== tplId);
      }
      writeLocalDb(db);
    }
    syncDatabaseToGit();

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'TEMPLATE_DELETED',
      targetType: 'template',
      targetId: tplId,
      details: `Deleted ID card template '${tplId}'.`,
      req
    });

    return res.json({ success: true, message: 'Template deleted.' });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to delete template.' });
  }
});

// 12B. Authoritative Server Vector PDF Generator for Single / Duplex CR80 & Custom ID Cards
app.post('/api/cards/export-pdf', authenticateToken, security.requirePermission('templates:read'), async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object.' });
    }
    const body = req.body;
    const empId = body.employeeId || body.employee?.id || '';
    if (body.employee !== undefined && body.employee !== null && !isPlainObject(body.employee)) {
      return res.status(400).json({ error: 'employee payload must be a JSON object.' });
    }
    if (!empId && !body.employee) {
      return res.status(400).json({ error: 'employeeId or employee payload is required.' });
    }
    const tplId = body.templateId || body.template?.id || '';
    const versionId = body.versionId || null;
    if (body.side !== undefined && !['front', 'back', 'duplex'].includes(body.side)) {
      return res.status(400).json({ error: "Invalid side parameter. Expected 'front', 'back', or 'duplex'." });
    }
    const side = body.side || 'duplex';
    if (body.orientation !== undefined && body.orientation !== null && !['portrait', 'landscape'].includes(String(body.orientation).toLowerCase())) {
      return res.status(400).json({ error: "Invalid orientation parameter. Expected 'portrait' or 'landscape'." });
    }
    const validityYears = body.validityYears || null;
    const issueDate = body.issueDate || null;
    const includeBleed = Boolean(body.includeBleed);
    const cropMarks = Boolean(body.cropMarks);
    const orientation = body.orientation ? String(body.orientation).toLowerCase() : null;

    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };

    let emp = body.employee && typeof body.employee === 'object' ? JSON.parse(JSON.stringify(body.employee)) : null;
    if (empId) {
      if (usePostgres && pool) {
        const empRes = await pool.query('SELECT data FROM employees WHERE id = $1', [empId]);
        if (empRes.rows.length > 0) {
          emp = typeof empRes.rows[0].data === 'string' ? JSON.parse(empRes.rows[0].data) : empRes.rows[0].data;
        }
        const photoRes = await pool.query('SELECT photo, signature FROM employee_photos WHERE employee_id = $1', [empId]);
        if (photoRes.rows.length > 0 && emp) {
          if (photoRes.rows[0].photo) emp.photoDataUri = photoRes.rows[0].photo;
          if (photoRes.rows[0].signature) emp.signatureDataUri = photoRes.rows[0].signature;
        }
      } else {
        const db = readLocalDb();
        const found = (db.employees || []).find(e => e.id === empId);
        if (found) emp = JSON.parse(JSON.stringify(found));
        const photosDb = readPhotosDb();
        if (emp && photosDb[empId]) {
          if (photosDb[empId].photo) emp.photoDataUri = photosDb[empId].photo;
          if (photosDb[empId].signature) emp.signatureDataUri = photosDb[empId].signature;
        }
      }
    }

    if (!emp) {
      return res.status(404).json({ error: 'Employee not found for PDF export.' });
    }

    let tpl = body.template && typeof body.template === 'object'
      ? body.template
      : (tplId ? await templatesLib.getTemplateByVersion(ctx, tplId, versionId) : null);
    if (!tpl) {
      if (body.templateId && String(body.templateId).trim() !== '' && String(body.templateId).trim() !== 'tpl-default') {
        return res.status(404).json({ error: `Requested ID card template '${tplId}' not found.` });
      }
      const allTpls = await templatesLib.listTemplates(ctx, { includeArchived: false, officeSeed: OFFICE_TEMPLATE_SEED });
      tpl = allTpls.find(t => t.isDefault) || allTpls[0] || OFFICE_TEMPLATE_SEED;
    }

    const host = req.get('host') || 'valley-security-system1.onrender.com';
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const baseUrl = `${proto}://${host}`;

    const result = await cardPdfRenderer.renderEmployeeCardPdf({
      employee: emp,
      template: tpl,
      side,
      validityYears: validityYears || emp.cardValidity || tpl.defaultValidityYears || 3,
      issueDate: issueDate || emp.cardIssueDate || null,
      baseUrl,
      includeBleed,
      cropMarks,
      orientation,
      sharpFn: sharp
    });

    const safeFileId = String(emp.id || 'Card').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="VSA_ID_Card_${safeFileId}.pdf"`);
    res.setHeader('X-VSA-Card-Standard', String(result.cardStandard || 'CR80'));
    res.setHeader('X-VSA-Page-Count', String(result.pageCount));
    return res.send(result.buffer);
  } catch (err) {
    console.error('Error generating vector PDF ID card:', err);
    return res.status(500).json({ error: 'Failed to generate vector PDF ID card.' });
  }
});

// 12C. Phase 6 (P6-02) Async Bulk Vector ID Card Job Queue & Print-Ready PDF Artifact Pipeline
app.post('/api/bulk-jobs', authenticateToken, security.requirePermission('cards:generate'), async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object.' });
    }
    const body = req.body;
    let employeeIds = null;
    if (body.employeeIds !== undefined && body.employeeIds !== null) {
      const idCheck = validateStringIdArray(body.employeeIds, { min: 1, max: 5000, label: 'employeeIds' });
      if (!idCheck.valid) {
        return res.status(400).json({ error: idCheck.error });
      }
      employeeIds = idCheck.ids;
    }
    if (body.filters !== undefined && body.filters !== null && !isPlainObject(body.filters)) {
      return res.status(400).json({ error: 'filters must be a JSON object.' });
    }
    const filters = body.filters || {};
    if (body.outputMode !== undefined && body.outputMode !== null && !['cr80-single', 'a4-sheet'].includes(body.outputMode)) {
      return res.status(400).json({ error: "Invalid outputMode. Expected 'cr80-single' or 'a4-sheet'." });
    }
    const outputMode = body.outputMode || 'a4-sheet';
    const allowedLayouts = ['8up', '9up', '10up', '4up', '1up'];
    if (body.layoutType !== undefined && body.layoutType !== null && !allowedLayouts.includes(String(body.layoutType).toLowerCase())) {
      return res.status(400).json({ error: 'Invalid layoutType.' });
    }
    const layoutType = body.layoutType ? String(body.layoutType).toLowerCase() : null;
    if (body.duplexMode !== undefined && body.duplexMode !== null && !['duplex-mirrored', 'front-only', 'back-only'].includes(body.duplexMode)) {
      return res.status(400).json({ error: "Invalid duplexMode. Expected 'duplex-mirrored', 'front-only', or 'back-only'." });
    }
    const duplexMode = body.duplexMode || 'duplex-mirrored';

    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const host = req.get('host') || 'valley-security-system1.onrender.com';
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const baseUrl = `${proto}://${host}`;

    const job = await bulkJobs.enqueueBulkCardJob(ctx, {
      employeeIds,
      filters,
      templateId: body.templateId || '',
      templateVersionId: body.templateVersionId || null,
      outputMode,
      layoutType,
      duplexMode,
      validityYears: body.validityYears || null,
      issueDate: body.issueDate || null,
      includeBleed: Boolean(body.includeBleed),
      cropMarks: body.cropMarks !== false,
      crosshairs: body.crosshairs !== false,
      orientation: body.orientation || null,
      requirePhoto: Boolean(body.requirePhoto),
      allowInactive: Boolean(body.allowInactive),
      baseUrl,
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      readPhotosDb,
      officeSeed: OFFICE_TEMPLATE_SEED,
      sharpFn: sharp,
      onComplete: async (finishedJob) => {
        try {
          await security.recordAuditLog(ctx, {
            actorEmail: req.user?.email || 'system',
            actorRole: req.user?.canonicalRole || 'ADMIN',
            action: finishedJob?.status === 'FAILED' ? 'BULK_CARD_JOB_FAILED' : 'BULK_CARD_JOB_COMPLETED',
            targetType: 'bulk_operation',
            targetId: finishedJob?.id || '',
            details: `Bulk ${outputMode} PDF job finished (${finishedJob?.succeededItems || 0}/${finishedJob?.totalItems || 0} succeeded, ${finishedJob?.failedItems || 0} failed).`,
            req
          });
        } catch (_) {}
      }
    });

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'BULK_CARD_JOB_QUEUED',
      targetType: 'bulk_operation',
      targetId: job.id,
      details: `Queued bulk ${outputMode} PDF job (${employeeIds ? employeeIds.length + ' selected' : 'filtered batch'}).`,
      req
    });

    return res.status(202).json({ success: true, job });
  } catch (err) {
    console.error('Error queueing bulk PDF job:', err);
    return res.status(500).json({ error: 'Failed to queue bulk ID card PDF job.' });
  }
});

app.get('/api/bulk-jobs', authenticateToken, security.requirePermission(['cards:generate', 'cards:print', 'audit:read']), async (req, res) => {
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    let jobs = await bulkJobs.listBulkJobs(ctx, req.query.limit || 30);
    if (req.query.status) {
      const targetStatus = String(req.query.status).trim().toUpperCase();
      jobs = jobs.filter((j) => String(j.status || '').toUpperCase() === targetStatus);
    }
    return res.json({ jobs });
  } catch (err) {
    console.error('Error listing bulk jobs:', err);
    return res.status(500).json({ error: 'Failed to list bulk jobs.' });
  }
});

app.get('/api/bulk-jobs/:jobId', authenticateToken, security.requirePermission(['cards:generate', 'cards:print', 'audit:read']), async (req, res) => {
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const job = await bulkJobs.getBulkJob(ctx, req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Bulk job not found.' });
    return res.json({ job });
  } catch (err) {
    console.error('Error fetching bulk job:', err);
    return res.status(500).json({ error: 'Failed to fetch bulk job.' });
  }
});

app.get('/api/bulk-jobs/:jobId/download', authenticateToken, security.requirePermission('cards:print'), async (req, res) => {
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const job = await bulkJobs.getBulkJob(ctx, req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Bulk job not found.' });
    if (!job.downloadable || !job.artifactPath) {
      return res.status(409).json({ error: `Job is not ready for download (status: ${job.status}).`, status: job.status });
    }

    const artifactsRoot = path.resolve(bulkJobs.resolveArtifactsDir());
    const resolvedArtifact = path.resolve(job.artifactPath);
    if (!resolvedArtifact.startsWith(artifactsRoot + path.sep) && resolvedArtifact !== artifactsRoot) {
      return res.status(403).json({ error: 'Invalid artifact storage path.' });
    }
    if (!fs.existsSync(resolvedArtifact)) {
      return res.status(404).json({ error: 'Bulk PDF artifact file missing from storage.' });
    }

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'BULK_CARD_PDF_DOWNLOADED',
      targetType: 'bulk_operation',
      targetId: job.id,
      details: `Downloaded bulk PDF artifact '${job.artifactFilename || path.basename(resolvedArtifact)}'.`,
      req
    });

    const downloadName = String(job.artifactFilename || `${job.id}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-VSA-Job-Id', String(job.id));
    if (job.artifactSha256) res.setHeader('X-VSA-Sha256', String(job.artifactSha256));
    res.setHeader('X-VSA-Output-Mode', String(job.outputMode || 'a4-sheet'));
    return fs.createReadStream(resolvedArtifact).pipe(res);
  } catch (err) {
    console.error('Error downloading bulk job artifact:', err);
    return res.status(500).json({ error: 'Failed to download bulk job PDF.' });
  }
});

// 12D. Synchronous Print-Ready Multi-Up A4 / CR80 Batch Vector PDF Export (small/medium batches <= 80 cards)
app.post('/api/cards/export-sheet-pdf', authenticateToken, security.requirePermission('cards:print'), async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object.' });
    }
    const body = req.body;
    let employeeIds = null;
    if (body.employeeIds !== undefined && body.employeeIds !== null) {
      const idCheck = validateStringIdArray(body.employeeIds, { min: 1, max: 5000, label: 'employeeIds' });
      if (!idCheck.valid) {
        return res.status(400).json({ error: idCheck.error });
      }
      employeeIds = idCheck.ids;
    }
    if (body.filters !== undefined && body.filters !== null && !isPlainObject(body.filters)) {
      return res.status(400).json({ error: 'filters must be a JSON object.' });
    }
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const candidates = await bulkJobs.resolveBatchEmployees(ctx, {
      employeeIds,
      filters: body.filters || {}
    }, readPhotosDb);

    if (candidates.length === 0) {
      return res.status(404).json({ error: 'No matching employees found for batch PDF export.' });
    }
    if (candidates.length > 80) {
      return res.status(400).json({ error: 'Batch exceeds 80 guards; use POST /api/bulk-jobs for asynchronous processing.' });
    }

    const requirePhoto = Boolean(body.requirePhoto);
    const allowInactive = Boolean(body.allowInactive);
    const validEmployees = [];
    let failedCount = 0;
    for (const emp of candidates) {
      const v = !emp._missingFromDb && pdfGenerator.validateEmployeeForBatchPdf(emp, { requirePhoto, allowInactive });
      if (v && v.valid) validEmployees.push(emp);
      else failedCount++;
    }
    if (validEmployees.length === 0) {
      return res.status(400).json({ error: 'All matching records failed batch PDF validation.' });
    }

    let tpl = body.templateId ? await templatesLib.getTemplateByVersion(ctx, body.templateId, body.templateVersionId || null) : null;
    if (!tpl) {
      if (body.templateId && String(body.templateId).trim() !== '' && String(body.templateId).trim() !== 'tpl-default') {
        return res.status(404).json({ error: `Requested ID card template '${body.templateId}' not found.` });
      }
      const allTpls = await templatesLib.listTemplates(ctx, { includeArchived: false, officeSeed: OFFICE_TEMPLATE_SEED, sharpFn: sharp });
      tpl = allTpls.find((t) => t.isDefault) || allTpls[0] || OFFICE_TEMPLATE_SEED;
    }

    const host = req.get('host') || 'valley-security-system1.onrender.com';
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const baseUrl = `${proto}://${host}`;

    const result = await pdfGenerator.generateBulkCardsPdf({
      employees: validEmployees,
      template: tpl,
      outputMode: body.outputMode === 'cr80-single' ? 'cr80-single' : 'a4-sheet',
      layoutType: body.layoutType || null,
      duplexMode: ['duplex-mirrored', 'front-only', 'back-only'].includes(body.duplexMode) ? body.duplexMode : 'duplex-mirrored',
      validityYears: body.validityYears || null,
      issueDate: body.issueDate || null,
      baseUrl,
      includeBleed: Boolean(body.includeBleed),
      cropMarks: body.cropMarks !== false,
      crosshairs: body.crosshairs !== false,
      orientation: body.orientation || null,
      sharpFn: sharp
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="VSA_Print_Sheet_${result.layoutType}_${validEmployees.length}_Cards.pdf"`);
    res.setHeader('X-VSA-Succeeded-Count', String(validEmployees.length));
    res.setHeader('X-VSA-Failed-Count', String(failedCount));
    res.setHeader('X-VSA-Page-Count', String(result.pageCount));
    res.setHeader('X-VSA-Sha256', String(result.sha256));
    return res.send(result.buffer);
  } catch (err) {
    console.error('Error exporting batch sheet PDF:', err);
    return res.status(500).json({ error: 'Failed to generate batch sheet PDF.' });
  }
});

// Resolve colloquial/location query to official name using Gemini
app.get('/api/resolve-official-name', authenticateToken, security.requirePermission('ai:use'), async (req, res) => {
  const query = req.query.query;
  if (!query) {
    return res.status(400).json({ error: 'Query is required.' });
  }

  const apiKey = (await getEffectiveGeminiApiKey(req) || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      success: false,
      error: 'AI service unconfigured or unavailable (GEMINI_API_KEY is missing).'
    });
  }

  try {
    const prompt = `You are a geographical and administrative resolver. Given a query describing a place, landmark, or government office (often with typos or colloquial phrasing like 'ag office srinagar' or 'eifle tower'), resolve it to its exact, standardized, official, formal name (without any address details, coordinates, or description).
    
    Examples:
    - 'eifle tower' -> 'Eiffel Tower'
    - 'ag office srinagar' -> 'Principal Accountant General (A&E)'
    - 'children hospital' -> 'Children Hospital'
    - 'accountant general office' -> 'Principal Accountant General (A&E)'
    - 'nift srinagar' -> 'National Institute of Fashion Technology, Srinagar'
    - 'children hospital bemina' -> 'Children Hospital'
    
    Query: '${query}'
    
    Respond strictly with a JSON object matching this schema:
    {
      "officialName": "The official name of the place"
    }`;

    const generatePromise = generateWithGemini(apiKey, prompt, {
      generationConfig: { responseMimeType: 'application/json' }
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('AI request timed out after 5000ms')), 5000)
    );
    const result = await Promise.race([generatePromise, timeoutPromise]);
    const responseText = result.response.text().trim();
    
    const { parseGeminiJson } = require('./formProcessor');
    const data = parseGeminiJson(responseText);
    return res.json({ success: true, officialName: data.officialName });
  } catch (error) {
    console.error('Resolve official name error:', error.message);
    // Safe fallback: capitalize and return
    const fallback = query.toUpperCase().trim();
    return res.json({ success: true, officialName: fallback, warning: 'Failed to connect to AI. Used uppercase fallback.' });
  }
});

// Batch audit current departments list using Gemini
app.get('/api/audit-departments', authenticateToken, security.requirePermission('ai:use'), async (req, res) => {
  const apiKey = (await getEffectiveGeminiApiKey(req) || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      success: false,
      error: 'AI service unconfigured or unavailable (GEMINI_API_KEY is missing).'
    });
  }

  try {
    let depts = [];
    if (usePostgres && pool) {
      const settingsRes = await pool.query("SELECT * FROM settings WHERE key = 'departments'");
      if (settingsRes.rows.length > 0) {
        depts = settingsRes.rows[0].value;
      }
    } else {
      const db = readLocalDb();
      depts = db.departments || [];
    }

    if (!Array.isArray(depts) || depts.length === 0) {
      return res.json({ success: true, audit: {} });
    }

    const prompt = `You are an administrative data auditor. You are given a list of current department names.
    For each name, resolve it to its exact, standardized, official, formal name (without any address details, coordinates, or description).
    If a name is already completely official, standard, and correct, keep it exactly as is.
    
    Current list of departments: ${JSON.stringify(depts)}
    
    Respond strictly with a JSON object where the keys are the input department names, and the values are their corresponding official names:
    {
      "Current Name 1": "Official Name 1",
      "Current Name 2": "Official Name 2"
    }`;

    const generatePromise = generateWithGemini(apiKey, prompt, {
      generationConfig: { responseMimeType: 'application/json' }
    });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('AI request timed out after 5000ms')), 5000)
    );
    const result = await Promise.race([generatePromise, timeoutPromise]);
    const responseText = result.response.text().trim();
    
    const { parseGeminiJson } = require('./formProcessor');
    const auditMap = parseGeminiJson(responseText);
    return res.json({ success: true, audit: auditMap });
  } catch (error) {
    console.error('Audit departments error:', error.message);
    return res.status(503).json({ success: false, error: 'Failed to run department audit: ' + error.message });
  }
});

// Rename a department (updates settings list and all assigned employees)
app.post('/api/rename-department', authenticateToken, security.requirePermission('classifications:write'), async (req, res) => {
  const { oldName, newName } = req.body;
  if (!oldName || !newName) {
    return res.status(400).json({ error: 'oldName and newName are required.' });
  }

  try {
    // 1. Update settings in PostgreSQL
    if (usePostgres && pool) {
      const settingsRes = await pool.query("SELECT * FROM settings WHERE key = 'departments'");
      if (settingsRes.rows.length > 0) {
        let depts = settingsRes.rows[0].value;
        if (Array.isArray(depts)) {
          depts = depts.map(d => d === oldName ? newName : d);
          depts = [...new Set(depts)];
          await pool.query("UPDATE settings SET value = $1 WHERE key = 'departments'", [JSON.stringify(depts)]);
        }
      }
      
      // Update employees in PostgreSQL in a single atomic batch query
      await pool.query(`
        UPDATE employees
        SET data = jsonb_set(data, '{department}', to_jsonb($1::text))
        WHERE data->>'department' = $2
      `, [newName, oldName]);
    }

    // 2. Update local db.json cache
    if (fs.existsSync(DB_PATH)) {
      const localDb = readLocalDb();
      if (localDb.departments && Array.isArray(localDb.departments)) {
        localDb.departments = localDb.departments.map(d => d === oldName ? newName : d);
        localDb.departments = [...new Set(localDb.departments)];
      }
      if (localDb.employees && Array.isArray(localDb.employees)) {
        localDb.employees.forEach(emp => {
          if (emp.department === oldName) {
            emp.department = newName;
          }
        });
      }
      writeLocalDb(localDb);
    }

    // Trigger background Git Sync
    syncDatabaseToGit();

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPARTMENT_RENAMED',
      targetType: 'settings',
      targetId: oldName,
      details: `Renamed department '${oldName}' -> '${newName}'.`,
      metadata: { oldName, newName },
      req
    });

    return res.json({ success: true, message: `Successfully renamed '${oldName}' to '${newName}' everywhere.` });
  } catch (error) {
    console.error('Rename department error:', error);
    return res.status(500).json({ error: 'Failed to rename department: ' + error.message });
  }
});

// Authoritative Public QR / ID Card Verification Endpoint (Phase 5: P5-02)
async function handlePublicCardVerify(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const empId = req.query.id;
    const token = req.query.token;
    const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '';
    const userAgent = req.headers['user-agent'] || '';
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const result = await cardsLib.verifyCardRequest(ctx, {
      empId,
      token,
      clientIp,
      userAgent,
      sourceChannel: 'QR_WEB'
    });
    const { httpStatus, ...payload } = result;
    return res.status(httpStatus || 200).json(payload);
  } catch (err) {
    console.error('Public card verification error:', err);
    return res.status(500).json({ valid: false, verdict: 'ERROR', error: 'Verification service temporarily unavailable.' });
  }
}

app.get('/api/verify-card', verificationLimiter, handlePublicCardVerify);
app.get('/api/cards/verify', verificationLimiter, handlePublicCardVerify);

// GET /api/employees/:id/cards - Fetch immutable card issuance, revocation & verification history
app.get('/api/employees/:id/cards', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const data = await cardsLib.getEmployeeCards(ctx, req.params.id);
    return res.json({ success: true, employeeId: req.params.id, ...data });
  } catch (err) {
    console.error('Error fetching employee cards:', err);
    return res.status(500).json({ error: 'Failed to retrieve ID card history.' });
  }
});

// POST /api/employees/:id/renew-card - Renew and extend card validity (optionally rotate QR token)
app.post('/api/employees/:id/renew-card', authenticateToken, security.requirePermission('cards:renew'), async (req, res) => {
  const empId = req.params.id;
  const { validityYears, renewalFee, paymentMethod, rotateToken, templateId, templateVersionId } = req.body || {};

  const parsedYears = parseInt(validityYears, 10);
  const parsedFee = renewalFee === undefined || renewalFee === null || renewalFee === '' ? NaN : Number(renewalFee);
  if (Number.isNaN(parsedYears) || parsedYears < 1 || parsedYears > 10 || Number.isNaN(parsedFee) || parsedFee < 0) {
    return res.status(400).json({ error: 'Valid validityYears (1-10) and renewalFee (>= 0) are required.' });
  }

  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const result = await cardsLib.issueReplacementOrRenewal(ctx, {
      empId,
      mode: 'RENEW',
      validityYears: parsedYears,
      fee: parsedFee,
      paymentMethod: paymentMethod || '',
      rotateToken: Boolean(rotateToken),
      templateId: templateId || null,
      templateVersionId: templateVersionId || null,
      actorEmail: req.user?.email || 'system',
      onTokenChanged: (id, tok) => {
        if (tok) employeeTokenMemoryCache.set(id, tok);
        else employeeTokenMemoryCache.delete(id);
      }
    });

    syncDatabaseToGit();

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'CARD_RENEWED',
      targetType: 'employee',
      targetId: empId,
      details: `Renewed ID card for ${result.employee.name || empId} for ${parsedYears} year(s)${result.rotatedToken ? ' with new QR token' : ''}.`,
      metadata: { validityYears: parsedYears, fee: parsedFee, rotatedToken: result.rotatedToken, cardUid: result.card?.cardUid || null },
      req
    });

    const maskedEmp = security.maskEmployeeRecord(result.employee, req.user?.canonicalRole || 'VIEWER', { includeFullSensitive: false });
    return res.json({
      success: true,
      message: `Card for ${result.employee.name || empId} renewed successfully for ${parsedYears} years.`,
      employee: maskedEmp,
      card: result.card,
      rotatedToken: result.rotatedToken
    });
  } catch (error) {
    console.error('Card renewal error:', error);
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to renew card: ' + error.message });
  }
});

// POST /api/employees/:id/replace-card - Replace lost/damaged card (immediately revokes prior QR token)
app.post('/api/employees/:id/replace-card', authenticateToken, security.requirePermission('cards:renew'), async (req, res) => {
  const empId = req.params.id;
  const { reasonCode, reasonDetails, validityYears, replacementFee, templateId, templateVersionId } = req.body || {};
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const result = await cardsLib.issueReplacementOrRenewal(ctx, {
      empId,
      mode: 'REPLACE',
      validityYears: validityYears || 3,
      fee: replacementFee || 0,
      reasonCode: reasonCode || 'LOST',
      reasonDetails: reasonDetails || '',
      rotateToken: true,
      templateId: templateId || null,
      templateVersionId: templateVersionId || null,
      actorEmail: req.user?.email || 'system',
      onTokenChanged: (id, tok) => {
        if (tok) employeeTokenMemoryCache.set(id, tok);
        else employeeTokenMemoryCache.delete(id);
      }
    });

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'CARD_REPLACED',
      targetType: 'employee',
      targetId: empId,
      details: `Issued replacement card ${result.card?.cardUid || ''} for ${result.employee.name || empId} (Reason: ${reasonCode || 'LOST'}). Prior QR invalidated.`,
      metadata: { reasonCode: reasonCode || 'LOST', cardUid: result.card?.cardUid || null },
      req
    });

    const maskedEmp = security.maskEmployeeRecord(result.employee, req.user?.canonicalRole || 'VIEWER', { includeFullSensitive: false });
    return res.json({
      success: true,
      message: `Replacement ID card issued (${result.card?.cardUid || ''}). Previous QR token is now permanently revoked.`,
      employee: maskedEmp,
      card: result.card
    });
  } catch (error) {
    console.error('Card replacement error:', error);
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to replace ID card.' });
  }
});

// Shared card revocation handler
async function handleCardRevoke(req, res, { empId = null, cardId = null } = {}) {
  const { reasonCode, reasonDetails } = req.body || {};
  try {
    const ctx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const result = await cardsLib.revokeEmployeeCard(ctx, {
      empId,
      cardId,
      reasonCode: reasonCode || 'ADMIN_REVOKED',
      reasonDetails: reasonDetails || '',
      actorEmail: req.user?.email || 'system',
      onTokenChanged: (id, tok) => {
        if (tok) employeeTokenMemoryCache.set(id, tok);
        else employeeTokenMemoryCache.delete(id);
      }
    });

    await security.recordAuditLog(ctx, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'CARD_REVOKED',
      targetType: 'id_card',
      targetId: result.revokedCard?.cardUid || String(result.revokedCard?.id || result.employeeId),
      details: `Revoked ID card ${result.revokedCard?.cardUid || ''} for ${result.employeeId} (Reason: ${reasonCode || 'ADMIN_REVOKED'}).`,
      metadata: { employeeId: result.employeeId, cardId: result.revokedCard?.id, reasonCode: reasonCode || 'ADMIN_REVOKED' },
      req
    });

    return res.json({
      success: true,
      message: `ID card ${result.revokedCard?.cardUid || ''} revoked. QR verification will now report REVOKED.`,
      revokedCard: result.revokedCard,
      employeeId: result.employeeId
    });
  } catch (error) {
    console.error('Card revocation error:', error);
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to revoke ID card.' });
  }
}

app.post('/api/employees/:id/revoke-card', authenticateToken, security.requirePermission('cards:revoke'), async (req, res) => {
  return handleCardRevoke(req, res, { empId: req.params.id, cardId: req.body?.cardId || null });
});

app.post('/api/cards/:cardId/revoke', authenticateToken, security.requirePermission('cards:revoke'), async (req, res) => {
  return handleCardRevoke(req, res, { cardId: req.params.cardId });
});

// GET /api/card-renewals - Fetch card renewal transactions history
app.get('/api/card-renewals', authenticateToken, security.requirePermission('employees:read'), async (req, res) => {
  try {
    if (usePostgres && pool) {
      const renewalsRes = await pool.query('SELECT * FROM card_renewals ORDER BY renewal_date DESC');
      const renewals = renewalsRes.rows.map(row => ({
        id: row.id,
        employee_id: row.employee_id,
        employee_name: row.employee_name,
        department: row.department,
        renewal_date: row.renewal_date,
        validity_years: row.validity_years,
        fee: parseFloat(row.fee),
        notes: row.notes
      }));
      return res.json(renewals);
    } else {
      const db = readLocalDb();
      const renewals = db.cardRenewals || [];
      // Sort descending by date
      const sorted = [...renewals].sort((a, b) => new Date(b.renewal_date) - new Date(a.renewal_date));
      return res.json(sorted);
    }
  } catch (error) {
    console.error('Fetch card renewals error:', error);
    return res.status(500).json({ error: 'Failed to fetch renewals history: ' + error.message });
  }
});

// 13. System Database Dump GET (Protected)
app.get('/api/db', authenticateToken, security.requirePermission('db:export'), async (req, res) => {
  try {
    let dbPayload = null;
    let shouldRunFallback = false;

    if (usePostgres && pool) {
      try {
        const empsRes = await pool.query('SELECT data FROM employees');
        const photosRes = await pool.query('SELECT employee_id, photo, signature FROM employee_photos');
        const clientsRes = await pool.query('SELECT data FROM clients');
        const templatesRes = await pool.query('SELECT data FROM templates');
        // SECURITY: Do NOT fetch password column — hashes must never leave the server
        const usersRes = await pool.query('SELECT email, data FROM users');
        const depts = await pool.query('SELECT "value" FROM settings WHERE key = \'departments\'');
        const desigs = await pool.query('SELECT "value" FROM settings WHERE key = \'designations\'');
        const manpower = await pool.query('SELECT "value" FROM settings WHERE key = \'manpowerTypes\'');

        // Create a map for fast lookup of photos/signatures
        const photosMap = {};
        photosRes.rows.forEach(r => {
          photosMap[r.employee_id] = r;
        });

        dbPayload = {
          employees: empsRes.rows.map(r => {
            const emp = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
            const photoRec = photosMap[emp.id];
            if (photoRec) {
              if (!emp.documents) emp.documents = {};
              if (photoRec.photo) emp.documents.photo = photoRec.photo;
              if (photoRec.signature) emp.documents.signature = photoRec.signature;
            }
            return emp;
          }),
          clients: clientsRes.rows.map(r => r.data),
          assetsCatalog: [],
          departments: depts.rows.length > 0 ? depts.rows[0].value : [],
          designations: desigs.rows.length > 0 ? desigs.rows[0].value : [],
          manpowerTypes: manpower.rows.length > 0 ? manpower.rows[0].value : [],
          templates: templatesRes.rows.map(r => r.data),
          // SECURITY: password field intentionally excluded from backup export
          users: usersRes.rows.map(r => {
            const uData = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
            return { email: r.email, name: uData?.name, role: uData?.role, createdAt: uData?.createdAt };
          })
        };

        // Merge assets catalog from settings if present
        const catalogRes = await pool.query('SELECT "value" FROM settings WHERE key = \'assetsCatalog\'');
        dbPayload.assetsCatalog = catalogRes.rows.length > 0 ? catalogRes.rows[0].value : [];
      } catch (err) {
        console.warn('⚠️ /api/db failed during cloud DB query. Triggering local fallback.', err.message);
        shouldRunFallback = true;
      }
    } else {
      shouldRunFallback = true;
    }

    if (shouldRunFallback) {
      const localDb = readLocalDb();
      const photosDb = readPhotosDb();
      localDb.employees = (localDb.employees || []).map(emp => {
        const photoRec = photosDb[emp.id];
        if (photoRec) {
          if (!emp.documents) emp.documents = {};
          if (photoRec.photo) emp.documents.photo = photoRec.photo;
          if (photoRec.signature) emp.documents.signature = photoRec.signature;
        }
        return emp;
      });
      if (Array.isArray(localDb.users)) {
        localDb.users = localDb.users.map(u => ({ email: u.email, name: u.name, role: u.role, active: u.active !== false, createdAt: u.createdAt }));
      }
      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: req.user?.email || 'system',
        actorRole: req.user?.canonicalRole || 'SUPER_ADMIN',
        action: 'DB_EXPORTED',
        targetType: 'database',
        targetId: 'full_export_local',
        details: `Exported local database snapshot (${localDb.employees.length} employees).`,
        metadata: { employeeCount: localDb.employees.length },
        req
      });
      return res.json(localDb);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'SUPER_ADMIN',
      action: 'DB_EXPORTED',
      targetType: 'database',
      targetId: 'full_export_postgres',
      details: `Exported PostgreSQL database snapshot (${(dbPayload.employees || []).length} employees).`,
      metadata: { employeeCount: (dbPayload.employees || []).length },
      req
    });

    return res.json(dbPayload);
  } catch (e) {
    return res.status(500).json({ error: 'Failed to export database backup.' });
  }
});

// 14. System Database Import POST (Protected)
app.post('/api/db/import', authenticateToken, security.requirePermission('db:import'), async (req, res) => {
  const incoming = req.body;
  if (!incoming.employees) {
    return res.status(400).json({ success: false, error: 'Invalid database backup format.' });
  }

  try {
    if (usePostgres && pool) {
      // SAFETY: Wrap entire import in a transaction so a mid-import crash cannot leave an empty DB
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        await client.query('DELETE FROM employee_photos');
        await client.query('DELETE FROM employees');
        await client.query('DELETE FROM clients');
        await client.query('DELETE FROM templates');
        // Preserve system settings (kill switch, seeding flags) — only wipe classification data
        await client.query("DELETE FROM settings WHERE key IN ('departments','designations','manpowerTypes','assetsCatalog')");

        if (incoming.departments) await client.query('INSERT INTO settings (key, "value") VALUES ($1, $2)', ['departments', JSON.stringify(incoming.departments)]);
        if (incoming.designations) await client.query('INSERT INTO settings (key, "value") VALUES ($1, $2)', ['designations', JSON.stringify(incoming.designations)]);
        if (incoming.manpowerTypes) await client.query('INSERT INTO settings (key, "value") VALUES ($1, $2)', ['manpowerTypes', JSON.stringify(incoming.manpowerTypes)]);
        if (incoming.assetsCatalog) await client.query('INSERT INTO settings (key, "value") VALUES ($1, $2)', ['assetsCatalog', JSON.stringify(incoming.assetsCatalog)]);

        // NOTE: Users are intentionally NOT deleted/replaced during import to prevent accidental lockout
        for (const t of (incoming.templates || [])) {
          await client.query('INSERT INTO templates (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [t.id, JSON.stringify(t)]);
        }

        for (const c of (incoming.clients || [])) {
          await client.query('INSERT INTO clients (name, data) VALUES ($1, $2) ON CONFLICT DO NOTHING', [c.name, JSON.stringify(c)]);
        }

        for (const emp of (incoming.employees || [])) {
          await client.query('INSERT INTO employees (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [emp.id, JSON.stringify(emp)]);
        }

        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK');
        throw txErr;
      } finally {
        client.release();
      }
    } else {
      writePhotosDb({}); // Clear local photos database
      writeLocalDb(incoming);
    }
    
    // Automatically trigger migration to separate any imported base64 photos/signatures
    await runImageMigration();
    clearAllEmployeeMediaCache();
    await warmEmployeeMediaCache();

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'SUPER_ADMIN',
      action: 'DB_IMPORTED',
      targetType: 'database',
      targetId: 'full_import',
      details: `Imported database snapshot (${(incoming.employees || []).length} employees, ${(incoming.templates || []).length} templates).`,
      metadata: {
        employeeCount: (incoming.employees || []).length,
        templateCount: (incoming.templates || []).length
      },
      req
    });
    
    return res.json({ success: true, message: 'Database imported successfully.' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ success: false, error: 'Database import failed.' });
  }
});

// 15. LAN IP Endpoint (Public)
function getLANIP() {
  const networkInterfaces = os.networkInterfaces();
  let fallbackIp = 'localhost';
  const virtualRegex = /(virtualbox|vmware|vbox|wsl|vethernet|host-only|hostonly|hyper-v|hyperv|loopback|vpn)/i;
  let candidates = [];
  
  for (const interfaceName in networkInterfaces) {
    const interfaces = networkInterfaces[interfaceName];
    const isVirtual = virtualRegex.test(interfaceName);
    
    for (const face of interfaces) {
      if (face.family === 'IPv4' && !face.internal) {
        const isVirtualSubnet = face.address.startsWith('192.168.56.') || face.address.startsWith('169.254.');
        candidates.push({
          address: face.address,
          name: interfaceName,
          isVirtual: isVirtual || isVirtualSubnet,
          isWifiOrEthernet: /wifi|wi-fi|ethernet|wlan/i.test(interfaceName)
        });
      }
    }
  }
  
  candidates.sort((a, b) => {
    if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
    if (a.isWifiOrEthernet !== b.isWifiOrEthernet) return a.isWifiOrEthernet ? -1 : 1;
    return 0;
  });
  
  if (candidates.length > 0) return candidates[0].address;
  return fallbackIp;
}

const SYSTEM_VERSION = '1.0.1';

app.get('/api/system-version', (req, res) => {
  res.json({ version: SYSTEM_VERSION });
});

app.get('/api/lan-ip', (req, res) => {
  res.json({ lanIp: `${getLANIP()}:${PORT}` });
});

app.get('/api/system-diagnostics', authenticateToken, security.requirePermission('audit:read'), (req, res) => {
  const mem = process.memoryUsage();
  return res.json({
    success: true,
    version: SYSTEM_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    memory: {
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external
    },
    caches: {
      photos: employeePhotoMemoryCache.stats(),
      signatures: employeeSignatureMemoryCache.stats(),
      tokens: employeeTokenMemoryCache.stats()
    }
  });
});

// ============================================================================
// DEPLOYMENT PROJECTS & TENDER ONBOARDING APIS
// ============================================================================

// Public: Get project info by slug for registration page
app.get('/api/public/project-info/:slug', apiLimiter, async (req, res) => {
  try {
    const slug = req.params.slug;
    const project = await getDeploymentProject(slug);
    if (!project || project.data?.status === 'Archived') {
      return res.status(404).json({ error: 'Deployment project not found or inactive.' });
    }

    const allowedDesignations = resolveProjectAllowedDesignations(project);
    return res.json({
      id: project.id,
      name: project.name,
      slug: project.slug,
      clientName: project.data?.clientName || '',
      location: project.data?.location || '',
      department: project.data?.department || project.name,
      designation: allowedDesignations[0] || project.data?.designation || 'Security Guard',
      allowedDesignations,
      instructions: project.data?.instructions || '',
      targetGuards: Number(project.data?.targetGuards) || 0
    });
  } catch (err) {
    console.error('Error fetching public project info:', err);
    return res.status(500).json({ error: 'Error loading project info.' });
  }
});

// Protected: List all deployment projects with live stats
app.get('/api/deployment-projects', authenticateToken, security.requirePermission('deployments:read'), async (req, res) => {
  try {
    let projects = [];

    if (usePostgres && pool) {
      try {
        const pRes = await pool.query(`
          SELECT 
            p.id, 
            p.name, 
            p.slug, 
            p.data, 
            p.created_at, 
            p.updated_at,
            COUNT(e.id) AS total_registered,
            COUNT(e.id) FILTER (WHERE (e.data->>'status') IN ('Active', 'Approved')) AS approved_count,
            COUNT(e.id) FILTER (WHERE (e.data->>'status') = 'Pending') AS pending_count,
            COUNT(e.id) FILTER (WHERE (e.data->>'status') = 'Rejected') AS rejected_count
          FROM deployment_projects p
          LEFT JOIN employees e ON (e.data->>'deployment_project_id') = p.id
          GROUP BY p.id, p.name, p.slug, p.data, p.created_at, p.updated_at
          ORDER BY p.created_at DESC
        `);

        projects = pRes.rows.map(row => {
          const data = typeof row.data === 'string' ? JSON.parse(row.data) : (row.data || {});
          const targetGuards = Number(data.targetGuards) || 0;
          const totalRegistered = parseInt(row.total_registered, 10) || 0;
          const approvedCount = parseInt(row.approved_count, 10) || 0;
          const pendingCount = parseInt(row.pending_count, 10) || 0;
          const rejectedCount = parseInt(row.rejected_count, 10) || 0;
          const progressPercent = targetGuards > 0 ? Math.min(100, Math.round((totalRegistered / targetGuards) * 100)) : 0;

          const allowedDesignations = resolveProjectAllowedDesignations({ id: row.id, name: row.name, slug: row.slug, data });
          return {
            id: row.id,
            name: row.name,
            slug: row.slug,
            clientName: data.clientName || '',
            location: data.location || '',
            department: data.department || row.name,
            designation: allowedDesignations[0] || data.designation || 'Security Guard',
            allowedDesignations,
            targetGuards,
            deadline: data.deadline || '',
            status: data.status || 'Active',
            notes: data.notes || '',
            instructions: data.instructions || '',
            stats: {
              totalRegistered,
              approvedCount,
              pendingCount,
              rejectedCount,
              targetGuards,
              progressPercent
            },
            inviteUrl: `/register.html?project=${encodeURIComponent(row.slug)}`,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          };
        });
      } catch (err) {
        console.warn('⚠️ /api/deployment-projects postgres query failed, falling back:', err.message);
      }
    }

    if (projects.length === 0 && (!usePostgres || !pool)) {
      const db = readLocalDb();
      const localProjects = Array.isArray(db.deployment_projects) ? db.deployment_projects : [];
      const emps = Array.isArray(db.employees) ? db.employees : [];

      projects = localProjects.map(p => {
        const pData = p.data || p;
        const targetGuards = Number(pData.targetGuards) || 0;
        const projectEmps = emps.filter(e => e.deployment_project_id === p.id || (e.data && e.data.deployment_project_id === p.id));
        const totalRegistered = projectEmps.length;
        const approvedCount = projectEmps.filter(e => e.status === 'Active' || e.status === 'Approved').length;
        const pendingCount = projectEmps.filter(e => e.status === 'Pending').length;
        const rejectedCount = projectEmps.filter(e => e.status === 'Rejected').length;
        const progressPercent = targetGuards > 0 ? Math.min(100, Math.round((totalRegistered / targetGuards) * 100)) : 0;

        const allowedDesignations = resolveProjectAllowedDesignations({ id: p.id, name: p.name, slug: p.slug, data: pData });
        return {
          id: p.id,
          name: p.name,
          slug: p.slug,
          clientName: pData.clientName || '',
          location: pData.location || '',
          department: pData.department || p.name,
          designation: allowedDesignations[0] || pData.designation || 'Security Guard',
          allowedDesignations,
          targetGuards,
          deadline: pData.deadline || '',
          status: pData.status || 'Active',
          notes: pData.notes || '',
          instructions: pData.instructions || '',
          stats: {
            totalRegistered,
            approvedCount,
            pendingCount,
            rejectedCount,
            targetGuards,
            progressPercent
          },
          inviteUrl: `/register.html?project=${encodeURIComponent(p.slug)}`,
          createdAt: p.created_at || p.createdAt,
          updatedAt: p.updated_at || p.updatedAt
        };
      });
    }

    return res.json(projects);
  } catch (err) {
    console.error('Error fetching deployment projects:', err);
    return res.status(500).json({ error: 'Failed to fetch deployment projects.' });
  }
});

// Protected: Create new deployment project
app.post('/api/deployment-projects', authenticateToken, security.requirePermission('deployments:write'), async (req, res) => {
  try {
    const { name, clientName, location, targetGuards, department, designation, allowedDesignations, deadline, notes, instructions } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Project name is required.' });
    }

    const cleanName = name.trim();
    let baseSlug = slugify(cleanName) || 'deployment';
    let slug = baseSlug;

    const parsedAllowed = parseAllowedDesignationsInput(allowedDesignations).length > 0
      ? parseAllowedDesignationsInput(allowedDesignations)
      : ((typeof designation === 'string' && /[,;\n]/.test(designation)) ? parseAllowedDesignationsInput(designation) : []);

    const id = `proj_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const projectData = {
      clientName: (clientName || '').trim(),
      location: (location || '').trim(),
      department: (department || cleanName).trim(),
      designation: parsedAllowed[0] || (designation || 'Security Guard').trim(),
      ...(parsedAllowed.length > 0 ? { allowedDesignations: parsedAllowed, allowedDesignationsExplicit: true } : {}),
      targetGuards: Math.max(0, parseInt(targetGuards, 10) || 0),
      deadline: (deadline || '').trim(),
      status: 'Active',
      notes: (notes || '').trim(),
      instructions: (instructions || '').trim()
    };

    if (usePostgres && pool) {
      // Ensure unique slug
      let attempt = 1;
      while (true) {
        const slugCheck = await pool.query('SELECT id FROM deployment_projects WHERE slug = $1', [slug]);
        if (slugCheck.rows.length === 0) break;
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }

      await pool.query(
        'INSERT INTO deployment_projects (id, name, slug, data, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())',
        [id, cleanName, slug, JSON.stringify(projectData)]
      );
    } else {
      const db = readLocalDb();
      db.deployment_projects = db.deployment_projects || [];
      let attempt = 1;
      while (db.deployment_projects.some(p => p.slug === slug)) {
        attempt++;
        slug = `${baseSlug}-${attempt}`;
      }
      db.deployment_projects.push({
        id,
        name: cleanName,
        slug,
        data: projectData,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPLOYMENT_PROJECT_CREATED',
      targetType: 'deployment_project',
      targetId: id,
      details: `Created deployment project '${cleanName}' (${slug}).`,
      req
    });

    const resolvedCreatedDesignations = resolveProjectAllowedDesignations({
      id,
      name: cleanName,
      slug,
      data: projectData
    });
    return res.status(201).json({
      success: true,
      project: {
        id,
        name: cleanName,
        slug,
        ...projectData,
        designation: resolvedCreatedDesignations[0] || projectData.designation,
        allowedDesignations: resolvedCreatedDesignations,
        inviteUrl: `/register.html?project=${encodeURIComponent(slug)}`
      }
    });
  } catch (err) {
    console.error('Error creating deployment project:', err);
    return res.status(500).json({ error: 'Failed to create deployment project.' });
  }
});

// Protected: Get single deployment project with linked employees
app.get('/api/deployment-projects/:id', authenticateToken, security.requirePermission('deployments:read'), async (req, res) => {
  try {
    const project = await getDeploymentProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Deployment project not found.' });
    }

    const stats = await getProjectWithStats(project);

    // Fetch linked employees
    let employees = [];
    if (usePostgres && pool) {
      const empRes = await pool.query(
        `SELECT id, data FROM employees 
         WHERE (data->>'deployment_project_id') = $1
         ORDER BY (data->>'status') = 'Pending' DESC, id DESC`,
        [project.id]
      );
      employees = empRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      employees = (db.employees || []).filter(e => e.deployment_project_id === project.id || (e.data && e.data.deployment_project_id === project.id));
    }

    // Process image URLs with secure tokens and mask confidential PII by RBAC role
    const processedEmployees = employees.map(emp => {
      const copy = JSON.parse(JSON.stringify(emp));
      if (copy.documents?.photo?.startsWith('/api/')) {
        copy.documents.photo = `${copy.documents.photo}?token=${copy.secureToken || ''}`;
      }
      return security.maskEmployeeRecord(copy, req.user?.canonicalRole, { includeFullSensitive: false });
    });

    const allowedDesignations = resolveProjectAllowedDesignations(project);
    return res.json({
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        ...project.data,
        designation: allowedDesignations[0] || project.data?.designation || 'Security Guard',
        allowedDesignations,
        createdAt: project.created_at,
        updatedAt: project.updated_at,
        inviteUrl: `/register.html?project=${encodeURIComponent(project.slug)}`
      },
      stats,
      employees: processedEmployees
    });
  } catch (err) {
    console.error('Error fetching deployment project details:', err);
    return res.status(500).json({ error: 'Failed to fetch deployment project details.' });
  }
});

// Protected: Update deployment project
app.put('/api/deployment-projects/:id', authenticateToken, security.requirePermission('deployments:write'), async (req, res) => {
  try {
    const project = await getDeploymentProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Deployment project not found.' });
    }

    const { name, clientName, location, targetGuards, department, designation, allowedDesignations, deadline, status, notes, instructions } = req.body || {};
    const updatedName = name && typeof name === 'string' && name.trim() ? name.trim() : project.name;
    const hasAllowedUpdate = allowedDesignations !== undefined || (typeof designation === 'string' && /[,;\n]/.test(designation));
    const nextAllowed = allowedDesignations !== undefined
      ? parseAllowedDesignationsInput(allowedDesignations)
      : ((typeof designation === 'string' && /[,;\n]/.test(designation))
        ? parseAllowedDesignationsInput(designation)
        : project.data.allowedDesignations);
    const updatedData = {
      ...project.data,
      clientName: clientName !== undefined ? String(clientName).trim() : project.data.clientName,
      location: location !== undefined ? String(location).trim() : project.data.location,
      department: department !== undefined ? String(department).trim() : project.data.department,
      designation: (Array.isArray(nextAllowed) && nextAllowed.length > 0)
        ? nextAllowed[0]
        : (designation !== undefined ? String(designation).trim() : project.data.designation),
      ...(hasAllowedUpdate ? { allowedDesignations: nextAllowed, allowedDesignationsExplicit: true } : {}),
      targetGuards: targetGuards !== undefined ? Math.max(0, parseInt(targetGuards, 10) || 0) : project.data.targetGuards,
      deadline: deadline !== undefined ? String(deadline).trim() : project.data.deadline,
      status: ['Active', 'Completed', 'Archived'].includes(status) ? status : project.data.status || 'Active',
      notes: notes !== undefined ? String(notes).trim() : project.data.notes,
      instructions: instructions !== undefined ? String(instructions).trim() : project.data.instructions
    };

    if (usePostgres && pool) {
      await pool.query(
        'UPDATE deployment_projects SET name = $1, data = $2, updated_at = NOW() WHERE id = $3',
        [updatedName, JSON.stringify(updatedData), project.id]
      );
    } else {
      const db = readLocalDb();
      const idx = (db.deployment_projects || []).findIndex(p => p.id === project.id);
      if (idx !== -1) {
        db.deployment_projects[idx].name = updatedName;
        db.deployment_projects[idx].data = updatedData;
        db.deployment_projects[idx].updated_at = new Date().toISOString();
        writeLocalDb(db);
      }
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPLOYMENT_PROJECT_UPDATED',
      targetType: 'deployment_project',
      targetId: project.id,
      details: `Updated deployment project '${updatedName}' (status=${updatedData.status}).`,
      req
    });

    const resolvedUpdatedDesignations = resolveProjectAllowedDesignations({
      id: project.id,
      name: updatedName,
      slug: project.slug,
      data: updatedData
    });
    return res.json({
      success: true,
      project: {
        id: project.id,
        name: updatedName,
        slug: project.slug,
        ...updatedData,
        allowedDesignations: resolvedUpdatedDesignations
      }
    });
  } catch (err) {
    console.error('Error updating deployment project:', err);
    return res.status(500).json({ error: 'Failed to update deployment project.' });
  }
});

// Protected: Delete or Archive deployment project
app.delete('/api/deployment-projects/:id', authenticateToken, security.requirePermission('deployments:write'), async (req, res) => {
  try {
    const project = await getDeploymentProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Deployment project not found.' });
    }

    // Check if any employees are linked
    let linkedCount = 0;
    if (usePostgres && pool) {
      const chk = await pool.query("SELECT COUNT(id) FROM employees WHERE (data->>'deployment_project_id') = $1", [project.id]);
      linkedCount = parseInt(chk.rows[0].count, 10) || 0;
    } else {
      const db = readLocalDb();
      linkedCount = (db.employees || []).filter(e => e.deployment_project_id === project.id || (e.data && e.data.deployment_project_id === project.id)).length;
    }

    if (linkedCount > 0) {
      // Archive to preserve employee association
      const updatedData = { ...project.data, status: 'Archived' };
      if (usePostgres && pool) {
        await pool.query('UPDATE deployment_projects SET data = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(updatedData), project.id]);
      } else {
        const db = readLocalDb();
        const idx = (db.deployment_projects || []).findIndex(p => p.id === project.id);
        if (idx !== -1) {
          db.deployment_projects[idx].data = updatedData;
          writeLocalDb(db);
        }
      }
      await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
        actorEmail: req.user?.email || 'system',
        actorRole: req.user?.canonicalRole || 'ADMIN',
        action: 'DEPLOYMENT_PROJECT_ARCHIVED',
        targetType: 'deployment_project',
        targetId: project.id,
        details: `Archived deployment project '${project.name}' (${linkedCount} linked employees).`,
        req
      });
      return res.json({ success: true, archived: true, message: `Project has ${linkedCount} registered employee(s). It has been archived instead of deleted.` });
    }

    // If 0 employees, hard delete
    if (usePostgres && pool) {
      await pool.query('DELETE FROM deployment_projects WHERE id = $1', [project.id]);
    } else {
      const db = readLocalDb();
      db.deployment_projects = (db.deployment_projects || []).filter(p => p.id !== project.id);
      writeLocalDb(db);
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPLOYMENT_PROJECT_DELETED',
      targetType: 'deployment_project',
      targetId: project.id,
      details: `Deleted empty deployment project '${project.name}'.`,
      req
    });

    return res.json({ success: true, deleted: true, message: 'Deployment project deleted successfully.' });
  } catch (err) {
    console.error('Error deleting deployment project:', err);
    return res.status(500).json({ error: 'Failed to delete deployment project.' });
  }
});

// Protected: Bulk approve pending employees tagged for a deployment project
app.post('/api/deployment-projects/:id/bulk-approve', authenticateToken, security.requirePermission('deployments:approve'), async (req, res) => {
  try {
    const project = await getDeploymentProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Deployment project not found.' });
    }

    const { employeeIds } = req.body || {};
    const specificIds = Array.isArray(employeeIds) && employeeIds.length > 0 ? employeeIds : null;

    let approvedCount = 0;
    const approvedIds = [];

    const empCtx = { usePostgres, pool, readLocalDb, writeLocalDb };
    const actorEmail = req.user?.email || 'system';
    const actorRole = req.user?.canonicalRole || 'ADMIN';

    if (usePostgres && pool) {
      let query = `
        SELECT id, data FROM employees 
        WHERE (data->>'deployment_project_id') = $1 
          AND (data->>'status') = 'Pending'
      `;
      const params = [project.id];
      if (specificIds) {
        query += ` AND id = ANY($2::text[])`;
        params.push(specificIds);
      }

      const pendingRes = await pool.query(query, params);
      for (const row of pendingRes.rows) {
        const prevData = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        const empData = employeesLib.normalizeEmployeePayload({
          status: 'Active',
          verificationStatus: 'VERIFIED',
          isArchived: false,
          approvedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }, prevData);

        await pool.query('UPDATE employees SET data = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(empData), row.id]);
        await employeesLib.persistEmployeeNormalizedData(empCtx, empData, {
          previousEmp: prevData,
          action: 'UPDATE',
          actorEmail,
          actorRole,
          sourceEndpoint: 'POST /api/deployment-projects/:id/bulk-approve',
          reason: 'DEPLOYMENT_BULK_APPROVED'
        });
        await cardsLib.activatePendingCardsForEmployees(empCtx, row.id);
        approvedCount++;
        approvedIds.push(row.id);

        await recordNotification('EMPLOYEE_APPROVED', row.id, empData.name, empData.department, `Deployment guard ${empData.name} (${row.id}) approved for project ${project.name}.`);
      }
    } else {
      const db = readLocalDb();
      const emps = db.employees || [];
      const approvedTransitions = [];
      emps.forEach((emp, idx) => {
        const isProjectMatch = emp.deployment_project_id === project.id || (emp.data && emp.data.deployment_project_id === project.id);
        if (isProjectMatch && emp.status === 'Pending') {
          if (!specificIds || specificIds.includes(emp.id)) {
            const prevEmp = { ...emp };
            const updated = employeesLib.normalizeEmployeePayload({
              status: 'Active',
              verificationStatus: 'VERIFIED',
              isArchived: false,
              approvedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }, prevEmp);
            emps[idx] = updated;
            approvedTransitions.push({ prevEmp, updated });
            approvedCount++;
            approvedIds.push(updated.id);
          }
        }
      });
      if (approvedIds.length > 0) {
        await cardsLib.activatePendingCardsForEmployees(empCtx, approvedIds, { dbRef: db });
      }
      writeLocalDb(db);
      for (const item of approvedTransitions) {
        await employeesLib.persistEmployeeNormalizedData(empCtx, item.updated, {
          previousEmp: item.prevEmp,
          action: 'UPDATE',
          actorEmail,
          actorRole,
          sourceEndpoint: 'POST /api/deployment-projects/:id/bulk-approve',
          reason: 'DEPLOYMENT_BULK_APPROVED'
        });
      }
    }

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPLOYMENT_BULK_APPROVED',
      targetType: 'deployment_project',
      targetId: project.id,
      details: `Bulk approved ${approvedCount} guard(s) for deployment project '${project.name}'.`,
      metadata: { approvedCount, approvedIds: approvedIds.slice(0, 50) },
      req
    });

    return res.json({
      success: true,
      count: approvedCount,
      approvedCount,
      approvedIds,
      message: `Successfully approved ${approvedCount} guard${approvedCount === 1 ? '' : 's'} for ${project.name}.`
    });
  } catch (err) {
    console.error('Error in bulk approval:', err);
    return res.status(500).json({ error: 'Failed to bulk-approve employees.' });
  }
});

// Protected: Export deployment project candidate roster to CSV
app.get('/api/deployment-projects/:id/export', authenticateToken, security.requirePermission('deployments:export'), async (req, res) => {
  try {
    const project = await getDeploymentProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Deployment project not found.' });
    }

    let employees = [];
    if (usePostgres && pool) {
      const empRes = await pool.query(
        `SELECT id, data FROM employees 
         WHERE (data->>'deployment_project_id') = $1
         ORDER BY id ASC`,
        [project.id]
      );
      employees = empRes.rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
    } else {
      const db = readLocalDb();
      employees = (db.employees || []).filter(e => e.deployment_project_id === project.id || (e.data && e.data.deployment_project_id === project.id));
    }

    const sanitizeCsvCell = (val) => {
      let str = String(val === undefined || val === null ? '' : val).trim();
      // Prevent CSV formula injection (OWASP)
      if (/^[=+@\-\t\r|%]/.test(str)) {
        str = "'" + str;
      }
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        str = '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    const headers = ['Staff ID', 'Name', 'Father/Guardian Name', 'Designation', 'Department', 'Mobile Number', 'Gender', 'Blood Group', 'Status', 'Registered Date'];
    const rows = [headers.join(',')];

    for (const emp of employees) {
      const empId = emp.id || emp.employeeId || '';
      const name = emp.name || '';
      const fatherName = emp.fatherName || emp.father_name || '';
      const designation = emp.designation || project.data?.designation || 'Security Guard';
      const department = emp.department || project.data?.department || project.name || '';
      const mobile = emp.mobile || '';
      const gender = emp.gender || '';
      const blood = emp.bloodGroup || '';
      const status = emp.status || 'Pending';
      const regDate = emp.joiningDate || emp.createdAt || '';

      rows.push([
        sanitizeCsvCell(empId),
        sanitizeCsvCell(name),
        sanitizeCsvCell(fatherName),
        sanitizeCsvCell(designation),
        sanitizeCsvCell(department),
        sanitizeCsvCell(mobile),
        sanitizeCsvCell(gender),
        sanitizeCsvCell(blood),
        sanitizeCsvCell(status),
        sanitizeCsvCell(regDate)
      ].join(','));
    }

    const csvContent = '\uFEFF' + rows.join('\r\n');
    const safeSlug = (project.slug || project.name || 'deployment').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `roster_${safeSlug}_${new Date().toISOString().slice(0, 10)}.csv`;

    await security.recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb }, {
      actorEmail: req.user?.email || 'system',
      actorRole: req.user?.canonicalRole || 'ADMIN',
      action: 'DEPLOYMENT_ROSTER_EXPORTED',
      targetType: 'deployment_project',
      targetId: project.id,
      details: `Exported roster CSV (${employees.length} rows) for project '${project.name}'.`,
      metadata: { rowCount: employees.length },
      req
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csvContent);
  } catch (err) {
    console.error('Error exporting deployment project roster:', err);
    return res.status(500).json({ error: 'Failed to export candidate roster.' });
  }
});

function parseDataUriMediaBuffer(dataUri) {
  if (typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) return null;
  const matches = dataUri.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
  if (!matches || matches.length !== 3) return null;
  const mimeType = matches[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) return null;
  const buffer = Buffer.from(matches[2], 'base64');
  const etag = `"${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16)}"`;
  return { mimeType, buffer, etag };
}

// Automatically generate secureToken for any existing employee rows in local/PostgreSQL databases
async function ensureAllEmployeesHaveTokens() {
  try {
    if (usePostgres && pool) {
      const missingRes = await pool.query(
        "SELECT id, data FROM employees WHERE data->>'secureToken' IS NULL OR data->>'secureToken' = ''"
      );
      for (const row of missingRes.rows) {
        const empData = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (empData && !empData.secureToken) {
          empData.secureToken = crypto.randomBytes(16).toString('hex');
          await pool.query('UPDATE employees SET data = $1 WHERE id = $2', [JSON.stringify(empData), row.id]);
          console.log(`Generated secureToken for employee ${row.id} in PostgreSQL`);
        }
      }
      const warmRes = await pool.query(
        "SELECT id, data->>'secureToken' AS token FROM employees WHERE data->>'secureToken' IS NOT NULL LIMIT $1",
        [TOKEN_CACHE_MAX_ITEMS]
      );
      for (const row of warmRes.rows) {
        if (row.token) employeeTokenMemoryCache.set(row.id, row.token);
      }
    } else {
      const db = readLocalDb();
      let changed = false;
      for (const emp of (db.employees || [])) {
        if (!emp.secureToken) {
          emp.secureToken = crypto.randomBytes(16).toString('hex');
          changed = true;
          console.log(`Generated secureToken for employee ${emp.id} in Local DB`);
        }
        if (emp && emp.secureToken && employeeTokenMemoryCache.size < TOKEN_CACHE_MAX_ITEMS) {
          employeeTokenMemoryCache.set(emp.id, emp.secureToken);
        }
      }
      if (changed) {
        writeLocalDb(db);
      }
    }
  } catch (err) {
    console.error('Error generating secure tokens:', err.message);
  }
}

// Pre-warm bounded employee photo & signature LRU cache (capped by item count & byte budget)
async function warmEmployeeMediaCache() {
  try {
    const rawWarmLimit = Number(process.env.MEDIA_WARM_LIMIT);
    const warmLimit = Number.isFinite(rawWarmLimit)
      ? Math.max(0, Math.min(rawWarmLimit, MEDIA_CACHE_MAX_ITEMS))
      : Math.min(50, MEDIA_CACHE_MAX_ITEMS);
    if (warmLimit === 0) return;

    const maxWarmPhotoBytes = Math.floor(employeePhotoMemoryCache.maxBytes * 0.75);
    const maxWarmSigBytes = Math.floor(employeeSignatureMemoryCache.maxBytes * 0.75);
    let warmedPhotos = 0;
    let warmedSigs = 0;

    if (usePostgres && pool) {
      console.log(`⚡ Pre-warming up to ${warmLimit} employee media entries from PostgreSQL...`);
      const res = await pool.query(
        'SELECT employee_id, photo, signature FROM employee_photos LIMIT $1',
        [warmLimit]
      );
      for (const row of res.rows) {
        const parsedPhoto = parseDataUriMediaBuffer(row.photo);
        if (parsedPhoto && employeePhotoMemoryCache.totalBytes + parsedPhoto.buffer.length <= maxWarmPhotoBytes) {
          employeePhotoMemoryCache.set(row.employee_id, parsedPhoto);
          warmedPhotos++;
        } else if (!row.photo) {
          employeePhotoMemoryCache.set(row.employee_id, null);
        }

        const parsedSig = parseDataUriMediaBuffer(row.signature);
        if (parsedSig && employeeSignatureMemoryCache.totalBytes + parsedSig.buffer.length <= maxWarmSigBytes) {
          employeeSignatureMemoryCache.set(row.employee_id, parsedSig);
          warmedSigs++;
        } else if (!row.signature) {
          employeeSignatureMemoryCache.set(row.employee_id, null);
        }
      }
      console.log(`✅ Pre-warmed ${warmedPhotos} photos and ${warmedSigs} signatures in bounded LRU cache.`);
    } else {
      const photosDb = readPhotosDb();
      let seen = 0;
      for (const [empId, data] of Object.entries(photosDb || {})) {
        if (seen >= warmLimit) break;
        seen++;
        const parsedPhoto = parseDataUriMediaBuffer(data?.photo);
        if (parsedPhoto && employeePhotoMemoryCache.totalBytes + parsedPhoto.buffer.length <= maxWarmPhotoBytes) {
          employeePhotoMemoryCache.set(empId, parsedPhoto);
          warmedPhotos++;
        }
        const parsedSig = parseDataUriMediaBuffer(data?.signature);
        if (parsedSig && employeeSignatureMemoryCache.totalBytes + parsedSig.buffer.length <= maxWarmSigBytes) {
          employeeSignatureMemoryCache.set(empId, parsedSig);
          warmedSigs++;
        }
      }
    }
  } catch (err) {
    console.warn('⚠️ Could not pre-warm employee media cache (will load on demand):', err.message);
  }
}

// Express Error Handling Middleware: clean 400/413 JSON responses + internal PG error capture (no stack leaks)
app.use(async (err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err))) {
    return res.status(400).json({ error: 'Malformed JSON request body.' });
  }
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'Request payload exceeds allowed size limit.' });
  }
  console.error('Captured Route Error:', err);
  if (usePostgres && pool) {
    try {
      await pool.query('INSERT INTO server_errors (message, stack) VALUES ($1, $2)', [err.message || 'Route Error', err.stack || '']);
    } catch (dbErr) {
      console.error('Failed to log route error to database:', dbErr);
    }
  }
  return res.status(500).json({ error: 'Internal Server Error' });
});

// Capture and log process uncaught exceptions to PostgreSQL, then exit safely
process.on('uncaughtException', async (err) => {
  console.error('💥 Uncaught Exception — forcing clean exit:', err);
  if (usePostgres && pool) {
    try {
      await pool.query('INSERT INTO server_errors (message, stack) VALUES ($1, $2)', ['Uncaught Exception: ' + err.message, err.stack || '']);
    } catch (e) {}
  }
  // REQUIRED: Node.js process is in an undefined state after uncaughtException.
  // Render will automatically restart the container (keeps the service alive).
  process.exit(1);
});

// Capture and log process unhandled rejections to PostgreSQL
process.on('unhandledRejection', async (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  if (usePostgres && pool) {
    try {
      const msg = reason instanceof Error ? reason.message : String(reason);
      const stack = reason instanceof Error ? reason.stack : '';
      await pool.query('INSERT INTO server_errors (message, stack) VALUES ($1, $2)', ['Unhandled Rejection: ' + msg, stack]);
    } catch (e) {}
  }
});

// Background Reconnect Service to wake up and restore Postgres connection if it was suspended
let reconnectInterval = null;
function startDatabaseReconnectService() {
  if (reconnectInterval) return;
  reconnectInterval = setInterval(async () => {
    if (!usePostgres && dbUrl && pool) {
      console.log('🔄 [Reconnect Service] Checking PostgreSQL connection status...');
      try {
        await pool.query('SELECT 1');
        console.log('✅ [Reconnect Service] PostgreSQL is back online! Re-enabling cloud database.');
        usePostgres = true;
      } catch (err) {
        console.log(`❌ [Reconnect Service] PostgreSQL is still offline: ${err.message}`);
      }
    }
  }, 120000); // Check every 2 minutes
}

// Start Server
app.listen(PORT, async () => {
  await initDatabase();
  await runImageMigration();
  await ensureAllEmployeesHaveTokens();
  await warmEmployeeMediaCache();
  await loadSiteEnabledFromDb();
  startDatabaseReconnectService();
  console.log('================================================================');
  console.log(' VALLEY SECURITY AGENCY - EMPLOYEE MANAGEMENT & ID SYSTEM SERVER');
  console.log('================================================================');
  console.log(`[Local Server] Running locally at: http://localhost:${PORT}`);
  console.log(`[LAN Office Network] Scan/Access from your phone: http://${getLANIP()}:${PORT}`);
  console.log(`[Kill Switch] Configured – access URL is loaded from .env (KILL_SWITCH_KEY).`);
  console.log('================================================================');
});
