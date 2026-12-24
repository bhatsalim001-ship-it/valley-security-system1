const { diagnostic } = require('./diagnostics');
/**
 * Valley Security Service Agency — Core Security, RBAC, PII Masking & Audit Module
 * Phase 1 Hardening Module
 */
const crypto = require('crypto');

const CANONICAL_ROLES = {
  SUPER_ADMIN: {
    name: 'SUPER_ADMIN',
    description: 'Complete system control, user/role management, backups, audit logs, and system settings.',
    permissions: ['*']
  },
  ADMIN: {
    name: 'ADMIN',
    description: 'Employee CRUD, document verification, ID card generation/revocation, templates, deployments, and exports.',
    permissions: [
      'employees:read',
      'employees:read_sensitive',
      'employees:create',
      'employees:update',
      'employees:delete',
      'employees:status',
      'employees:export',
      'documents:read',
      'documents:write',
      'documents:verify',
      'templates:read',
      'templates:write',
      'templates:delete',
      'cards:generate',
      'cards:print',
      'cards:renew',
      'cards:revoke',
      'deployments:read',
      'deployments:write',
      'deployments:approve',
      'deployments:export',
      'classifications:read',
      'classifications:write',
      'ai:use',
      'audit:read',
      'analytics:read'
    ]
  },
  HR: {
    name: 'HR',
    description: 'Employee onboarding, updates, status management, documents, and deployment approvals.',
    permissions: [
      'employees:read',
      'employees:read_sensitive',
      'employees:create',
      'employees:update',
      'employees:status',
      'employees:export',
      'documents:read',
      'documents:write',
      'documents:verify',
      'templates:read',
      'deployments:read',
      'deployments:write',
      'deployments:approve',
      'deployments:export',
      'classifications:read',
      'classifications:write',
      'analytics:read'
    ]
  },
  ID_CARD_OPERATOR: {
    name: 'ID_CARD_OPERATOR',
    description: 'Search employees (masked banking/IDs), preview/generate/print/renew ID cards.',
    permissions: [
      'employees:read',
      'templates:read',
      'cards:generate',
      'cards:print',
      'cards:renew',
      'deployments:read',
      'classifications:read',
      'analytics:read'
    ]
  },
  VIEWER: {
    name: 'VIEWER',
    description: 'Read-only access to masked employee listings, templates, deployments, and dashboards.',
    permissions: [
      'employees:read',
      'templates:read',
      'deployments:read',
      'classifications:read',
      'analytics:read'
    ]
  }
};

function normalizeRole(rawRole) {
  if (!rawRole || typeof rawRole !== 'string') return 'VIEWER';
  const trimmed = rawRole.trim();
  const upper = trimmed.toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'SUPERADMIN' || upper === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (upper === 'ADMINISTRATOR') return 'ADMIN';
  if (upper === 'HR_MANAGER' || upper === 'HR') return 'HR';
  if (upper === 'OPERATOR' || upper === 'ID_OPERATOR' || upper === 'ID_CARD_OPERATOR') return 'ID_CARD_OPERATOR';
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'VIEWER') return 'VIEWER';
  return 'VIEWER';
}

function getPermissionsForRole(roleName) {
  const canonical = normalizeRole(roleName);
  const spec = CANONICAL_ROLES[canonical] || CANONICAL_ROLES.VIEWER;
  return [...spec.permissions];
}

function hasPermission(roleName, requiredPermission) {
  const perms = getPermissionsForRole(roleName);
  if (perms.includes('*')) return true;
  if (!requiredPermission) return true;
  if (Array.isArray(requiredPermission)) {
    return requiredPermission.some((p) => perms.includes(p));
  }
  return perms.includes(requiredPermission);
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Authentication required.' });
    }
    const canonicalRole = normalizeRole(req.user.canonicalRole || req.user.role);
    if (!hasPermission(canonicalRole, permission)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: Role '${canonicalRole}' lacks required permission '${Array.isArray(permission) ? permission.join(' | ') : permission}'.`
      });
    }
    next();
  };
}

function maskLast4(val, prefixMask = 'XXXX-XXXX-') {
  if (val === null || val === undefined) return val;
  const s = String(val).trim();
  if (!s) return s;
  const clean = s.replace(/\s+/g, '');
  if (clean.length <= 4) return 'XXXX';
  return `${prefixMask}${clean.slice(-4)}`;
}

function maskEmployeeRecord(emp, roleName, { includeFullSensitive = false } = {}) {
  if (!emp || typeof emp !== 'object') return emp;
  const canReadSensitive = includeFullSensitive && hasPermission(roleName, 'employees:read_sensitive');
  if (canReadSensitive) return emp;

  const clone = JSON.parse(JSON.stringify(emp));
  if (clone.aadhaarNo) clone.aadhaarNo = maskLast4(clone.aadhaarNo, 'XXXX-XXXX-');
  if (clone.aadhaarNumber) clone.aadhaarNumber = maskLast4(clone.aadhaarNumber, 'XXXX-XXXX-');
  if (clone.bankAccount) clone.bankAccount = maskLast4(clone.bankAccount, 'XXXXXX');
  if (clone.bankDetails) clone.bankDetails = maskLast4(clone.bankDetails, 'XXXXXX');
  if (clone.uanNo) clone.uanNo = maskLast4(clone.uanNo, 'XXXXXXXX');
  if (clone.uanNumber) clone.uanNumber = maskLast4(clone.uanNumber, 'XXXXXXXX');
  if (clone.esic) clone.esic = maskLast4(clone.esic, 'XXXXXX');
  if (clone.esicNo) clone.esicNo = maskLast4(clone.esicNo, 'XXXXXX');
  if (!hasPermission(roleName, 'employees:read_sensitive')) {
    if (clone.ifsc) clone.ifsc = maskLast4(clone.ifsc, 'XXXXXXX');
    // Mask aliases as well as canonical fields and omit private nested content.
    for (const key of ['aadhaar','aadharNo','aadharNumber','uan','esicNumber','ipno','ifscCode','accountNumber']) {
      if (clone[key]) clone[key] = maskLast4(clone[key]);
    }
    for (const key of ['salary','salaryMonth','bankDetails','bankName','panNo','pan','clientDeviceId','submissionNonce','emergencyContactMobile','mobileNormalized','phone','contactNo','notes','email']) delete clone[key];
    if (clone.mobile) clone.mobile = maskLast4(clone.mobile,'XXXXXX');
    if (!hasPermission(roleName,'cards:generate')) {
      for (const key of ['secureToken','secure_token','dob','dateOfBirth','currentAddress','permanentAddress','address','signature','bloodGroup','fatherName','fatherOrGuardianName','guardianName']) delete clone[key];
      for (const key of ['photo','photoUrl']) if (typeof clone[key]==='string') clone[key]=clone[key].split('?')[0];
      if (clone.documents) clone.documents = {photo:String(clone.documents.photo || '').split('?')[0]};
    }
  }
  return clone;
}

const SENSITIVE_LOG_KEY_RE = /^(password|passwordHash|secret|jwtSecret|token|secureToken|apiKey|geminiApiKey|aadhaar|aadhaarNo|aadhaarNumber|bankAccount|bankDetails|uan|uanNo|uanNumber|esic|esicNo)$/i;

function redactForLog(value, depth = 0) {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/')) return `[DATA_URI length=${value.length}]`;
    return value.length > 400 ? value.slice(0, 400) + '...' : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_LOG_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactForLog(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function validateImageMagicBytes(buffer, declaredMime, maxBytes = 5 * 1024 * 1024) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { valid: false, reason: 'Empty or truncated image buffer.' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, reason: `Image payload exceeds maximum size (${Math.round(maxBytes / (1024 * 1024))} MB).` };
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (!isJpeg && !isPng && !isWebp) {
    return { valid: false, reason: 'File header magic bytes do not match JPEG, PNG, or WebP.' };
  }

  if (declaredMime) {
    const m = declaredMime.toLowerCase();
    if ((m.includes('jpeg') || m.includes('jpg')) && !isJpeg) {
      return { valid: false, reason: 'MIME type mismatch: declared JPEG does not match magic bytes.' };
    }
    if (m.includes('png') && !isPng) {
      return { valid: false, reason: 'MIME type mismatch: declared PNG does not match magic bytes.' };
    }
    if (m.includes('webp') && !isWebp) {
      return { valid: false, reason: 'MIME type mismatch: declared WebP does not match magic bytes.' };
    }
  }

  return {
    valid: true,
    detectedFormat: isJpeg ? 'jpeg' : isPng ? 'png' : 'webp'
  };
}

function sanitizeClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  const raw = typeof fwd === 'string' && fwd.length > 0 ? fwd.split(',')[0].trim() : (req?.ip || req?.socket?.remoteAddress || '');
  return String(raw).slice(0, 64);
}

async function initSecuritySchema(pool) {
  if (!pool) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      name TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS permissions (
      name TEXT PRIMARY KEY,
      description TEXT
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_name TEXT NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
      permission_name TEXT NOT NULL REFERENCES permissions(name) ON DELETE CASCADE,
      PRIMARY KEY (role_name, permission_name)
    )
  `);

  // Ensure audit_logs supports structured RBAC actors while preserving legacy rows/columns
  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      admin_email TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL
    )
  `);
  await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_role TEXT`);
  await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS target_type TEXT`);
  await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS target_id TEXT`);
  await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS ip_address TEXT`);
  await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS metadata JSONB`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (timestamp DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action)`);

  // Seed canonical roles & permissions idempotently
  const allPerms = new Set();
  for (const roleSpec of Object.values(CANONICAL_ROLES)) {
    await pool.query(
      'INSERT INTO roles (name, description) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description',
      [roleSpec.name, roleSpec.description]
    );
    for (const p of roleSpec.permissions) allPerms.add(p);
  }
  allPerms.add('users:manage');
  allPerms.add('db:export');
  allPerms.add('db:import');
  allPerms.add('settings:write');

  for (const permName of allPerms) {
    await pool.query(
      'INSERT INTO permissions (name, description) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING',
      [permName, `Permission ${permName}`]
    );
  }

  for (const roleSpec of Object.values(CANONICAL_ROLES)) {
    for (const p of roleSpec.permissions) {
      await pool.query(
        'INSERT INTO role_permissions (role_name, permission_name) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [roleSpec.name, p]
      );
    }
  }
}

async function recordAuditLog({ usePostgres, pool, readLocalDb, writeLocalDb, strictAudit }, {
  actorEmail = 'system',
  actorRole = 'SYSTEM',
  action,
  targetType = null,
  targetId = null,
  details = '',
  metadata = null,
  req = null
}) {
  if (!action) return;
  const safeMeta = metadata ? redactForLog(metadata) : {};
  const safeDetails = typeof details === 'string'
    ? details.slice(0, 500)
    : JSON.stringify(redactForLog(details)).slice(0, 500);
  const ip = sanitizeClientIp(req);

  try {
    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO audit_logs (admin_email, action, details, actor_role, target_type, target_id, ip_address, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          String(actorEmail || 'system').slice(0, 200),
          String(action).slice(0, 100),
          safeDetails || String(action),
          String(actorRole || 'SYSTEM').slice(0, 64),
          targetType ? String(targetType).slice(0, 64) : null,
          targetId ? String(targetId).slice(0, 128) : null,
          ip || null,
          JSON.stringify(safeMeta)
        ]
      );
    } else if (typeof readLocalDb === 'function' && typeof writeLocalDb === 'function') {
      const db = readLocalDb();
      if (!Array.isArray(db.audit_logs)) db.audit_logs = [];
      db.audit_logs.unshift({
        id: (db.audit_logs[0]?.id || 0) + 1,
        timestamp: new Date().toISOString(),
        admin_email: String(actorEmail || 'system'),
        actor_role: String(actorRole || 'SYSTEM'),
        action: String(action),
        target_type: targetType,
        target_id: targetId,
        details: safeDetails || String(action),
        ip_address: ip || null,
        metadata: safeMeta
      });
      if (db.audit_logs.length > 2000) db.audit_logs.length = 2000;
      writeLocalDb(db);
    }
  } catch (err) {
    if (strictAudit) throw err;
    console.warn('⚠️ Audit log write warning:', diagnostic(err));
  }
}

function resolveDatabaseUrlForRuntime(env = process.env) {
  if (env.VSA_TEST_MODE === '1' || env.NODE_ENV === 'test') {
    if (!env.TEST_DATABASE_URL) return {url:'', mode:'isolated_test_fallback'};
    const url = new URL(env.TEST_DATABASE_URL);
    if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
        !/^\/vsa_test_[a-z0-9_]+$/.test(url.pathname) || url.search !== '?sslmode=disable') {
      throw new Error('Use only a disposable loopback vsa_test_ database.');
    }
    return {url:url.href, mode:'test_postgres'};
  }
  const raw = env.DATABASE_URL ? env.DATABASE_URL.trim() : '';
  return { url: raw, mode: raw ? 'postgres' : 'local_json_fallback' };
}

module.exports = {
  CANONICAL_ROLES,
  normalizeRole,
  getPermissionsForRole,
  hasPermission,
  requirePermission,
  maskLast4,
  maskEmployeeRecord,
  redactForLog,
  validateImageMagicBytes,
  initSecuritySchema,
  recordAuditLog,
  resolveDatabaseUrlForRuntime
};
