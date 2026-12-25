const { diagnostic } = require('./diagnostics');
/**
 * Authoritative ID Card Lifecycle, Token Validation & Verification Engine (Phase 5: P5-01 & P5-02)
 * Manages immutable `id_cards`, `id_card_revocations`, and `id_card_verifications` across PostgreSQL & Local JSON.
 */
const crypto = require('crypto');
const employeesLib = require('./employees');

const ALLOWED_REVOCATION_REASONS = new Set([
  'LOST',
  'STOLEN',
  'DAMAGED',
  'TERMINATED',
  'SUSPENDED',
  'SUPERSEDED',
  'ADMIN_REVOKED'
]);

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

function timingSafeMatch(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isValidEmployeeIdSyntax(rawId) {
  if (!rawId || typeof rawId !== 'string') return false;
  const trimmed = rawId.trim();
  return /^[A-Za-z0-9_-]{3,40}$/.test(trimmed);
}

function normalizeRevocationReason(rawReason, fallback = 'ADMIN_REVOKED') {
  const upper = String(rawReason || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (ALLOWED_REVOCATION_REASONS.has(upper)) return upper;
  return fallback;
}

function formatCardUid(empId, cardNumber) {
  const cleanId = String(empId || 'EMP').replace(/[^A-Za-z0-9_-]/g, '-');
  return `CARD-${cleanId}-${String(cardNumber || 1).padStart(2, '0')}`;
}

function resolveInitialCardDatesAndStatus(emp = {}, now = new Date()) {
  const issuedDateObj =
    employeesLib.parseFlexibleDate(emp.cardIssueDate) ||
    employeesLib.parseFlexibleDate(emp.joiningDate) ||
    employeesLib.parseFlexibleDate(emp.createdAt) ||
    now;

  const validityYears = Math.max(1, Math.min(10, parseInt(emp.cardValidity, 10) || 3));
  const expDateObj = new Date(issuedDateObj.getTime());
  expDateObj.setFullYear(expDateObj.getFullYear() + validityYears);

  const normStatus = employeesLib.normalizeEmployeeStatus(emp.status || 'Active');
  const canonical = normStatus.valid ? normStatus.canonicalStatus : 'ACTIVE';

  let cardStatus = 'ACTIVE';
  if (canonical === 'PENDING' || canonical === 'DOCUMENTS_INCOMPLETE') {
    cardStatus = 'PENDING';
  } else if (expDateObj.getTime() <= now.getTime()) {
    cardStatus = 'EXPIRED';
  }

  return {
    issuedAt: issuedDateObj.toISOString(),
    expiresAt: expDateObj.toISOString(),
    validityYears,
    status: cardStatus
  };
}

function ensureLocalCardArrays(db) {
  if (!Array.isArray(db.id_cards)) db.id_cards = [];
  if (!Array.isArray(db.id_card_revocations)) db.id_card_revocations = [];
  if (!Array.isArray(db.id_card_verifications)) db.id_card_verifications = [];
}

function mapPgCardRow(row, { includeSecretToken = false } = {}) {
  if (!row) return null;
  const out = {
    id: Number(row.id),
    cardUid: row.card_uid,
    employeeId: row.employee_id,
    cardNumber: Number(row.card_number || 1),
    templateId: row.template_id || null,
    templateVersionId: row.template_version_id ? Number(row.template_version_id) : null,
    status: row.status,
    issuedAt: row.issued_at instanceof Date ? row.issued_at.toISOString() : row.issued_at,
    expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
    validityYears: Number(row.validity_years || 3),
    issuedBy: row.issued_by || 'system',
    replacedByCardId: row.replaced_by_card_id ? Number(row.replaced_by_card_id) : null,
    revokedAt: row.revoked_at ? (row.revoked_at instanceof Date ? row.revoked_at.toISOString() : row.revoked_at) : null,
    revokedBy: row.revoked_by || null,
    revocationReason: row.revocation_reason || null,
    metadata: row.metadata || {},
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at
  };
  if (includeSecretToken) {
    out.qrToken = row.qr_token;
  }
  return out;
}

async function hasUnifiedCardTables(pool) {
  const res = await pool.query("SELECT to_regclass('id_cards') IS NOT NULL AS has_tbl");
  return Boolean(res.rows[0]?.has_tbl);
}

/**
 * Ensures an employee has at least one initial immutable row in `id_cards`.
 * Preserves existing `emp.secureToken` so laminated field cards remain valid.
 */
async function issueInitialCardIfMissing(ctx, emp, opts = {}) {
  if (!emp || !emp.id) return null;
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const client = opts.client || null;
  const issuedBy = opts.actorEmail || 'system';
  const now = new Date();
  const initial = resolveInitialCardDatesAndStatus(emp, now);
  const token = String(emp.secureToken || crypto.randomBytes(16).toString('hex')).trim();
  const tokenHash = sha256Hex(token);
  const cardUid = formatCardUid(emp.id, 1);

  if (usePostgres && (client || pool)) {
    const q = client || pool;
    if (!(await hasUnifiedCardTables(q))) return null;

    const existingRes = await q.query(
      'SELECT * FROM id_cards WHERE employee_id = $1 ORDER BY card_number DESC LIMIT 1',
      [emp.id]
    );
    if (existingRes.rows.length > 0) {
      return mapPgCardRow(existingRes.rows[0], { includeSecretToken: true });
    }

    const insRes = await q.query(
      `INSERT INTO id_cards (
        card_uid, employee_id, card_number, template_id, template_version_id,
        qr_token, qr_token_hash, status, issued_at, expires_at, validity_years,
        issued_by, metadata
      )
      VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT (employee_id, card_number) DO UPDATE SET updated_at = NOW()
      RETURNING *`,
      [
        cardUid,
        emp.id,
        opts.templateId || emp.cardTemplateId || null,
        opts.templateVersionId || null,
        token,
        tokenHash,
        opts.forceStatus || initial.status,
        initial.issuedAt,
        initial.expiresAt,
        initial.validityYears,
        issuedBy,
        JSON.stringify({ source: opts.source || 'auto_issue' })
      ]
    );
    return mapPgCardRow(insRes.rows[0], { includeSecretToken: true });
  }

  const db = opts.dbRef || readLocalDb();
  ensureLocalCardArrays(db);
  const existing = db.id_cards.filter((c) => c.employeeId === emp.id);
  if (existing.length > 0) {
    existing.sort((a, b) => Number(b.cardNumber || 1) - Number(a.cardNumber || 1));
    return existing[0];
  }

  const nextId = db.id_cards.reduce((mx, c) => Math.max(mx, Number(c.id || 0)), 0) + 1;
  const rec = {
    id: nextId,
    cardUid,
    employeeId: emp.id,
    cardNumber: 1,
    templateId: opts.templateId || emp.cardTemplateId || null,
    templateVersionId: opts.templateVersionId || null,
    qrToken: token,
    qrTokenHash: tokenHash,
    status: opts.forceStatus || initial.status,
    issuedAt: initial.issuedAt,
    expiresAt: initial.expiresAt,
    validityYears: initial.validityYears,
    issuedBy,
    replacedByCardId: null,
    revokedAt: null,
    revokedBy: null,
    revocationReason: null,
    metadata: { source: opts.source || 'auto_issue' },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
  db.id_cards.push(rec);
  if (!opts.dbRef) writeLocalDb(db);
  return rec;
}

/**
 * Checks whether a token is valid for legacy `/api/employees/:id?token=` and media endpoints.
 * Rejects any token whose card was explicitly REVOKED or REPLACED (without falling back to active).
 */
function employeeState(emp) {
  const normalized = employeesLib.normalizeEmployeeStatus(emp.status || 'Inactive');
  if (!normalized.valid || emp.isArchived || normalized.isArchived ||
      (emp.canonicalStatus && emp.canonicalStatus !== normalized.canonicalStatus)) return 'INACTIVE';
  if (normalized.canonicalStatus === 'ACTIVE' && emp.verificationStatus && emp.verificationStatus !== 'VERIFIED') return 'INACTIVE';
  return normalized.canonicalStatus;
}

async function isTokenAuthorizedForEmployee(ctx, empId, rawToken, empData = null) {
  if (!isValidEmployeeIdSyntax(empId) || !rawToken || typeof rawToken !== 'string' || rawToken.length > 256) return false;
  let emp, cards;
  if (ctx.usePostgres) {
    const {rows} = await ctx.pool.query(
      `SELECT e.data, e.is_archived, e.canonical_status, e.status AS employee_status, c.status, c.qr_token, c.expires_at
       FROM employees e LEFT JOIN id_cards c ON e.id=c.employee_id WHERE e.id=$1`, [empId]);
    if (!rows.length || rows[0].employee_status !== 'Active' || rows[0].is_archived || rows[0].canonical_status !== 'ACTIVE') return false;
    emp = rows[0].data;
    cards = rows.filter(r=>r.status).map(r=>({status:r.status,qrToken:r.qr_token,expiresAt:r.expires_at}));
  } else {
    const db = ctx.readLocalDb();
    emp = empData || db.employees.find(e=>e.id===empId);
    cards = (db.id_cards || []).filter(c=>c.employeeId===empId);
  }
  if (!emp || employeeState(emp) !== 'ACTIVE' || !timingSafeMatch(emp.secureToken, rawToken) || rawToken.startsWith('revoked-')) return false;
  if (!cards.length) return employeesLib.computeCardExpiryDate(emp)?.getTime() > Date.now();
  return cards.some(c=>c.status==='ACTIVE' && timingSafeMatch(c.qrToken,rawToken) && Date.parse(c.expiresAt)>Date.now());
}

async function recordVerificationLog(ctx, entry) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const nowIso = new Date().toISOString();
  const payload = {
    cardId: entry.cardId || null,
    employeeId: entry.employeeId ? String(entry.employeeId).slice(0, 64) : null,
    verdict: entry.verdict,
    tokenMatched: Boolean(entry.tokenMatched),
    sourceChannel: entry.sourceChannel || 'QR_WEB',
    clientIp: entry.clientIp ? String(entry.clientIp).slice(0, 64) : null,
    userAgent: entry.userAgent ? String(entry.userAgent).slice(0, 250) : null,
    verifiedAt: nowIso
  };

  if (usePostgres && pool) {
    try {
      if (await hasUnifiedCardTables(pool)) {
        await pool.query(
          `INSERT INTO id_card_verifications (
            card_id, employee_id, verdict, token_matched, source_channel, client_ip, user_agent, verified_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [
            payload.cardId,
            payload.employeeId,
            payload.verdict,
            payload.tokenMatched,
            payload.sourceChannel,
            payload.clientIp,
            payload.userAgent
          ]
        );
      }
    } catch (err) {
      console.warn('Warning recording verification audit log:', diagnostic(err));
    }
    return;
  }

  try {
    const db = readLocalDb();
    ensureLocalCardArrays(db);
    const nextId = db.id_card_verifications.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
    db.id_card_verifications.unshift({ id: nextId, ...payload });
    if (db.id_card_verifications.length > 5000) {
      db.id_card_verifications = db.id_card_verifications.slice(0, 5000);
    }
    writeLocalDb(db);
  } catch (err) {
    console.warn('Warning writing local verification log:', diagnostic(err));
  }
}

async function getValidScanStats(ctx, empId) {
  const { usePostgres, pool, readLocalDb } = ctx;
  const days = 36;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayMs = 24 * 60 * 60 * 1000;
  const buckets = new Array(days).fill(0);
  const bucketIndex = (ts) => {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return -1;
    const utcDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const diffDays = Math.round((todayUtc - utcDay) / dayMs);
    const idx = days - 1 - diffDays;
    return idx >= 0 && idx < days ? idx : -1;
  };

  if (usePostgres && pool) {
    try {
      if (await hasUnifiedCardTables(pool)) {
        const [totalRes, dailyRes] = await Promise.all([
          pool.query(
            "SELECT COUNT(*)::int AS total FROM id_card_verifications WHERE employee_id = $1 AND verdict = 'VALID'",
            [empId]
          ),
          pool.query(
            `SELECT DATE_TRUNC('day', verified_at AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS cnt
             FROM id_card_verifications
             WHERE employee_id = $1 AND verdict = 'VALID' AND verified_at >= NOW() - INTERVAL '36 days'
             GROUP BY 1 ORDER BY 1 ASC`,
            [empId]
          )
        ]);
        const totalValidScans = Number(totalRes.rows[0]?.total || 0);
        for (const r of dailyRes.rows) {
          const idx = bucketIndex(r.day);
          if (idx >= 0) buckets[idx] = Number(r.cnt || 0);
        }
        return { totalValidScans: Math.max(totalValidScans, 1), dailyValidScans: buckets };
      }
    } catch (err) {
      console.warn('Warning reading valid scan stats:', diagnostic(err));
    }
    return { totalValidScans: 1, dailyValidScans: buckets };
  }

  try {
    const db = readLocalDb();
    const rows = (db.id_card_verifications || []).filter(
      (r) => r.employeeId === empId && r.verdict === 'VALID'
    );
    for (const r of rows) {
      const idx = bucketIndex(r.verifiedAt);
      if (idx >= 0) buckets[idx] += 1;
    }
    return { totalValidScans: Math.max(rows.length, 1), dailyValidScans: buckets };
  } catch (err) {
    return { totalValidScans: 1, dailyValidScans: buckets };
  }
}

/**
 * Authoritative public QR / ID card verification endpoint engine (`P5-02`).
 * Supports: VALID, EXPIRED, REVOKED, INACTIVE_EMPLOYEE, INVALID_ID, NOT_FOUND, PENDING_VERIFICATION.
 * Zero sensitive PII leaked in any verdict.
 */
async function verifyCardRequest(ctx, { empId, token, clientIp = '', userAgent = '', sourceChannel = 'QR_WEB' }) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const cleanId = typeof empId === 'string' ? empId.trim() : '';
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  const verifiedAt = new Date().toISOString();

  if (!isValidEmployeeIdSyntax(cleanId)) {
    await recordVerificationLog(ctx, {
      cardId: null,
      employeeId: cleanId,
      verdict: 'INVALID_ID',
      tokenMatched: false,
      sourceChannel,
      clientIp,
      userAgent
    });
    return {
      httpStatus: 400,
      valid: false,
      verdict: 'INVALID_ID',
      message: 'Invalid employee identification format.',
      verifiedAt,
      card: null,
      guard: null
    };
  }

  const denial = {httpStatus:401,valid:false,verdict:'UNAUTHORIZED',
    message:'A valid official QR code is required.', verifiedAt, card:null, guard:null};
  if (!cleanToken || cleanToken.length > 256 || cleanToken.startsWith('revoked-')) return denial;
  let emp = null;
  let cards = [];

  if (usePostgres && pool) {
    const empRes = await pool.query('SELECT id, data, status, canonical_status, is_archived, secure_token, created_at FROM employees WHERE id = $1', [cleanId]);
    if (empRes.rows.length > 0) {
      const row = empRes.rows[0];
      emp = typeof row.data === 'string' ? JSON.parse(row.data) : { ...(row.data || {}) };
      emp.id = row.id;
      emp.canonicalStatus = emp.canonicalStatus || row.canonical_status;
      emp.isArchived = Boolean(emp.isArchived || !employeesLib.activeCardColumns(row));
      emp.secureToken = emp.secureToken || row.secure_token;
      emp.createdAt = emp.createdAt || row.created_at;

      if (await hasUnifiedCardTables(pool)) {
        const cRes = await pool.query(
          'SELECT * FROM id_cards WHERE employee_id = $1 ORDER BY card_number DESC',
          [cleanId]
        );
        cards = cRes.rows.map(r => mapPgCardRow(r,{includeSecretToken:true}));
      }
    }
  } else {
    const db = readLocalDb();
    ensureLocalCardArrays(db);
    const found = (db.employees || []).find((e) => e.id === cleanId);
    if (found) {
      emp = JSON.parse(JSON.stringify(found));
      let localCards = db.id_cards.filter((c) => c.employeeId === cleanId);
      cards = localCards.sort((a, b) => Number(b.cardNumber || 1) - Number(a.cardNumber || 1));
    }
  }

  if (!emp) {
    await recordVerificationLog(ctx, {
      cardId: null,
      employeeId: cleanId,
      verdict: 'NOT_FOUND',
      tokenMatched: false,
      sourceChannel,
      clientIp,
      userAgent
    });
    return denial;
  }

  // Legacy cards can be read without mutating the employee or issuing credentials on a GET.
  if (!cards.length && timingSafeMatch(emp.secureToken,cleanToken)) {
    cards = [{...resolveInitialCardDatesAndStatus(emp),id:null,cardUid:formatCardUid(emp.id,1),cardNumber:1,qrToken:cleanToken}];
  }
  // Match provided QR token against issued cards (prioritizing ACTIVE card if token matches both)
  let matchedCard = null;
  if (cleanToken) {
    const sortedCandidates = [...cards].sort((a, b) => {
      if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
      if (b.status === 'ACTIVE' && a.status !== 'ACTIVE') return 1;
      return Number(b.cardNumber || 1) - Number(a.cardNumber || 1);
    });
    matchedCard = sortedCandidates.find((c) => timingSafeMatch(c.qrToken, cleanToken)) || null;
  }

  if (!matchedCard) {
    await recordVerificationLog(ctx, {
      cardId: null,
      employeeId: cleanId,
      verdict: 'UNAUTHORIZED',
      tokenMatched: false,
      sourceChannel,
      clientIp,
      userAgent
    });
    return denial;
  }

  const now = new Date();
  const expiresObj = matchedCard.expiresAt ? new Date(matchedCard.expiresAt) : employeesLib.computeCardExpiryDate(emp);
  const canonicalEmpStatus = employeeState(emp);

  let verdict = 'VALID';
  let message = 'Active official ID card verified.';
  let replacedByUid = null;

  if (matchedCard.replacedByCardId) {
    const repl = cards.find((c) => Number(c.id) === Number(matchedCard.replacedByCardId));
    if (repl) replacedByUid = repl.cardUid;
  }

  if (matchedCard.status === 'REVOKED' || matchedCard.status === 'REPLACED') {
    verdict = 'REVOKED';
    message = matchedCard.status === 'REPLACED'
      ? 'This ID card was replaced by a newer issuance and its QR token is permanently invalidated.'
      : 'This ID card has been officially revoked and is no longer valid.';
  } else if (canonicalEmpStatus === 'PENDING' || canonicalEmpStatus === 'DOCUMENTS_INCOMPLETE' || matchedCard.status === 'PENDING') {
    verdict = 'PENDING_VERIFICATION';
    message = 'Employee verification is pending approval. Card is not yet active for duty.';
  } else if (emp.isArchived || canonicalEmpStatus !== 'ACTIVE' || !['ACTIVE','EXPIRED'].includes(matchedCard.status) || !timingSafeMatch(emp.secureToken, cleanToken) || Number.isNaN(expiresObj.getTime())) {
    verdict = 'INACTIVE_EMPLOYEE';
    message = 'This employee is not cleared for duty.';
  } else if (matchedCard.status === 'EXPIRED' || (!Number.isNaN(expiresObj.getTime()) && expiresObj.getTime() <= now.getTime())) {
    verdict = 'EXPIRED';
    message = 'ID card validity period has expired. Card renewal is required.';
    if (matchedCard.status === 'ACTIVE' && matchedCard.id) {
      matchedCard.status = 'EXPIRED';
      if (usePostgres && pool && (await hasUnifiedCardTables(pool))) {
        await pool.query("UPDATE id_cards SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1 AND status = 'ACTIVE'", [matchedCard.id]);
      } else if (!usePostgres) {
        const db = readLocalDb();
        ensureLocalCardArrays(db);
        const row = db.id_cards.find((c) => Number(c.id) === Number(matchedCard.id));
        if (row && row.status === 'ACTIVE') {
          row.status = 'EXPIRED';
          row.updatedAt = now.toISOString();
          writeLocalDb(db);
        }
      }
    }
  }

  await recordVerificationLog(ctx, {
    cardId: matchedCard.id,
    employeeId: emp.id,
    verdict,
    tokenMatched: true,
    sourceChannel,
    clientIp,
    userAgent
  });

  const publicPhotoUrl = verdict === 'VALID' && (emp.documents?.photo || emp.photo)
    ? `/api/employees/${encodeURIComponent(emp.id)}/photo?token=${encodeURIComponent(cleanToken)}` : '';

  const cardSummary = {
    id: matchedCard.id,
    cardUid: matchedCard.cardUid,
    cardNumber: matchedCard.cardNumber,
    status: matchedCard.status,
    issuedAt: matchedCard.issuedAt,
    expiresAt: matchedCard.expiresAt,
    validityYears: matchedCard.validityYears,
    revokedAt: matchedCard.revokedAt || null,
    replacedByCardUid: replacedByUid
  };

  // Strictly project non-sensitive card fields (zero Aadhaar, bank, mobile, email, address, signature, or tokens)
  const guardProjection = verdict !== 'VALID' ? {id:emp.id} : {
    id:emp.id, name:emp.name || emp.fullName || emp.id,
    department:emp.department || '', designation:emp.designation || '', status:'Active',
    canonicalStatus:'ACTIVE', photo:publicPhotoUrl
  };

  const responsePayload = {
    httpStatus: 200,
    valid: verdict === 'VALID',
    verdict,
    message,
    verifiedAt,
    card: cardSummary,
    guard: guardProjection
  };

  // Creator edition is strictly server-gated on valid cryptographic token match for VSA-1526 (or VSA_CREATOR_EMPLOYEE_ID).
  const creatorEmpId = String(process.env.VSA_CREATOR_EMPLOYEE_ID || 'VSA-1526').trim().toUpperCase();
  if (verdict === 'VALID' && creatorEmpId && String(emp.id || '').trim().toUpperCase() === creatorEmpId) {
    const stats = await getValidScanStats(ctx, emp.id);
    const fpHex = sha256Hex(`${matchedCard.cardUid || emp.id}:${matchedCard.issuedAt || ''}:${emp.id}`).slice(0, 8).toUpperCase();
    responsePayload.creatorEdition = {
      edition: '№ 001',
      badge: 'FOUNDER EDITION',
      label: 'SALIM BHAT — THE MIND BEHIND THE SYSTEM',
      tagline: 'What began as a vision became a system. What drives it forward is the belief that excellence is never the destination — it is the standard.',
      shaFingerprint: `${fpHex.slice(0, 4)}-${fpHex.slice(4, 8)}`,
      verifiedScans: stats.totalValidScans,
      dailyScans: stats.dailyValidScans
    };
  }

  return responsePayload;
}

/**
 * Fetches full card history, revocations, and recent verification logs for an employee (Admin/Staff view).
 */
async function getEmployeeCards(ctx, empId, { client = null } = {}) {
  const { usePostgres, pool, readLocalDb } = ctx;

  if (usePostgres && (client || pool)) {
    const q = client || pool;
    if (!(await hasUnifiedCardTables(q))) {
      return { cards: [], revocations: [], verifications: [], activeCard: null };
    }
    const empRes = await q.query('SELECT id, data, canonical_status, is_archived, secure_token, created_at FROM employees WHERE id = $1', [empId]);
    if (empRes.rows.length > 0) {
      const row = empRes.rows[0];
      const empData = typeof row.data === 'string' ? JSON.parse(row.data) : { ...(row.data || {}) };
      empData.id = row.id;
      empData.canonicalStatus = empData.canonicalStatus || row.canonical_status;
      empData.secureToken = empData.secureToken || row.secure_token;
      empData.createdAt = empData.createdAt || row.created_at;
      await issueInitialCardIfMissing(ctx, empData, { client: q, source: 'profile_fetch' });
    }

    const [cardsRes, revRes, verRes] = await Promise.all([
      q.query('SELECT * FROM id_cards WHERE employee_id = $1 ORDER BY card_number DESC, id DESC', [empId]),
      q.query('SELECT * FROM id_card_revocations WHERE employee_id = $1 ORDER BY revoked_at DESC, id DESC LIMIT 50', [empId]),
      q.query('SELECT id, card_id, employee_id, verdict, token_matched, source_channel, client_ip, verified_at FROM id_card_verifications WHERE employee_id = $1 ORDER BY verified_at DESC, id DESC LIMIT 50', [empId])
    ]);

    const cards = cardsRes.rows.map((r) => mapPgCardRow(r, { includeSecretToken: false }));
    const activeCard = cards.find((c) => c.status === 'ACTIVE') || cards[0] || null;
    return {
      cards,
      revocations: revRes.rows.map((r) => ({
        id: Number(r.id),
        cardId: Number(r.card_id),
        employeeId: r.employee_id,
        reasonCode: r.reason_code,
        reasonDetails: r.reason_details || '',
        revokedBy: r.revoked_by || 'system',
        replacedByCardId: r.replaced_by_card_id ? Number(r.replaced_by_card_id) : null,
        revokedAt: r.revoked_at instanceof Date ? r.revoked_at.toISOString() : r.revoked_at
      })),
      verifications: verRes.rows.map((r) => ({
        id: Number(r.id),
        cardId: r.card_id ? Number(r.card_id) : null,
        employeeId: r.employee_id,
        verdict: r.verdict,
        tokenMatched: Boolean(r.token_matched),
        sourceChannel: r.source_channel || 'QR_WEB',
        clientIp: r.client_ip || '',
        verifiedAt: r.verified_at instanceof Date ? r.verified_at.toISOString() : r.verified_at
      })),
      activeCard
    };
  }

  const db = readLocalDb();
  ensureLocalCardArrays(db);
  const emp = (db.employees || []).find((e) => e.id === empId);
  if (emp && !db.id_cards.some((c) => c.employeeId === empId)) {
    await issueInitialCardIfMissing(ctx, emp, { source: 'profile_fetch' });
  }
  const latestDb = readLocalDb();
  ensureLocalCardArrays(latestDb);
  const cards = latestDb.id_cards
    .filter((c) => c.employeeId === empId)
    .sort((a, b) => Number(b.cardNumber || 1) - Number(a.cardNumber || 1))
    .map(({ qrToken, qrTokenHash, ...safe }) => safe);
  const revocations = latestDb.id_card_revocations
    .filter((r) => r.employeeId === empId)
    .slice(0, 50);
  const verifications = latestDb.id_card_verifications
    .filter((v) => v.employeeId === empId)
    .slice(0, 50);
  const activeCard = cards.find((c) => c.status === 'ACTIVE') || cards[0] || null;
  return { cards, revocations, verifications, activeCard };
}

/**
 * Shared transactional card replacement/renewal engine.
 * - `mode = 'REPLACE'`: ALWAYS rotates QR token, marks prior active/expired card REPLACED, writes `id_card_revocations`.
 * - `mode = 'RENEW'`: Extends validity in a new immutable card row, writes `card_renewals`, rotates token if `rotateToken === true`.
 */
async function issueReplacementOrRenewal(ctx, {
  empId,
  mode = 'RENEW',
  validityYears = 3,
  fee = 0,
  paymentMethod = '',
  reasonCode = 'LOST',
  reasonDetails = '',
  rotateToken = false,
  templateId = null,
  templateVersionId = null,
  actorEmail = 'admin',
  onTokenChanged = null
}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const years = Math.max(1, Math.min(10, parseInt(validityYears, 10) || 3));
  const numericFee = Number.isFinite(Number(fee)) ? Math.max(0, Number(fee)) : 0;
  const shouldRotate = mode === 'REPLACE' || Boolean(rotateToken);
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const expiresAt = new Date(now.getTime());
  expiresAt.setFullYear(expiresAt.getFullYear() + years);

  const normalizedReason = mode === 'REPLACE'
    ? normalizeRevocationReason(reasonCode, 'LOST')
    : 'SUPERSEDED';

  if (usePostgres && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const empRes = await client.query('SELECT id, data, secure_token FROM employees WHERE id = $1 FOR UPDATE', [empId]);
      if (empRes.rows.length === 0) {
        const err = new Error('Employee not found.');
        err.statusCode = 404;
        throw err;
      }

      const emp = typeof empRes.rows[0].data === 'string'
        ? JSON.parse(empRes.rows[0].data)
        : { ...(empRes.rows[0].data || {}) };
      emp.id = empRes.rows[0].id;
      const oldToken = emp.secureToken || empRes.rows[0].secure_token || crypto.randomBytes(16).toString('hex');
      const nextToken = shouldRotate ? crypto.randomBytes(16).toString('hex') : oldToken;
      const nextTokenHash = sha256Hex(nextToken);

      emp.cardIssueDate = todayStr;
      emp.cardValidity = years;
      emp.secureToken = nextToken;

      await client.query(
        'UPDATE employees SET data = $1, secure_token = $2, updated_at = NOW() WHERE id = $3',
        [JSON.stringify(emp), nextToken, empId]
      );

      let newCard = null;
      if (await hasUnifiedCardTables(client)) {
        const prevCardsRes = await client.query(
          'SELECT * FROM id_cards WHERE employee_id = $1 ORDER BY card_number DESC',
          [empId]
        );
        const existingCards = prevCardsRes.rows;
        const maxNum = existingCards.reduce((mx, r) => Math.max(mx, Number(r.card_number || 0)), 0);
        const nextNum = maxNum + 1;
        const nextUid = formatCardUid(empId, nextNum);

        // Retire any current ACTIVE or EXPIRED card cleanly to REPLACED
        const toRetire = existingCards.filter((r) => r.status === 'ACTIVE' || r.status === 'EXPIRED' || r.status === 'PENDING');
        if (toRetire.length > 0) {
          await client.query(
            `UPDATE id_cards
             SET status = 'REPLACED',
                 revoked_at = CASE WHEN $2 THEN NOW() ELSE revoked_at END,
                 revoked_by = CASE WHEN $2 THEN $3 ELSE revoked_by END,
                 revocation_reason = CASE WHEN $2 THEN $4 ELSE COALESCE(revocation_reason, 'RENEWED') END,
                 updated_at = NOW()
             WHERE employee_id = $1 AND status IN ('ACTIVE', 'EXPIRED', 'PENDING')`,
            [empId, shouldRotate, actorEmail, reasonDetails || normalizedReason]
          );
        }

        const insRes = await client.query(
          `INSERT INTO id_cards (
            card_uid, employee_id, card_number, template_id, template_version_id,
            qr_token, qr_token_hash, status, issued_at, expires_at, validity_years,
            issued_by, metadata
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8, $9, $10, $11, $12)
          RETURNING *`,
          [
            nextUid,
            empId,
            nextNum,
            templateId || emp.cardTemplateId || null,
            templateVersionId || null,
            nextToken,
            nextTokenHash,
            now.toISOString(),
            expiresAt.toISOString(),
            years,
            actorEmail,
            JSON.stringify({ mode, fee: numericFee, reasonCode: normalizedReason, rotatedToken: shouldRotate })
          ]
        );
        newCard = mapPgCardRow(insRes.rows[0], { includeSecretToken: true });

        // Point superseded cards at replacement card and log explicit revocations when token rotated
        if (toRetire.length > 0) {
          await client.query(
            `UPDATE id_cards SET replaced_by_card_id = $1 WHERE id = ANY($2::bigint[])`,
            [newCard.id, toRetire.map((r) => r.id)]
          );
          if (shouldRotate) {
            const latestRetired = toRetire[0];
            await client.query(
              `INSERT INTO id_card_revocations (
                card_id, employee_id, reason_code, reason_details, revoked_by, replaced_by_card_id
              ) VALUES ($1, $2, $3, $4, $5, $6)`,
              [latestRetired.id, empId, normalizedReason, reasonDetails || paymentMethod || '', actorEmail, newCard.id]
            );
          }
        }
      }

      if (mode === 'RENEW' || numericFee > 0) {
        await client.query(
          'INSERT INTO card_renewals (employee_id, employee_name, department, validity_years, fee, notes) VALUES ($1, $2, $3, $4, $5, $6)',
          [empId, emp.name || empId, emp.department || '', years, numericFee, reasonDetails || paymentMethod || normalizedReason]
        );
      }

      await client.query('COMMIT');
      if (typeof onTokenChanged === 'function') onTokenChanged(empId, nextToken);
      return { employee: emp, card: newCard, rotatedToken: shouldRotate };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Local JSON mode
  const db = readLocalDb();
  ensureLocalCardArrays(db);
  const idx = (db.employees || []).findIndex((e) => e.id === empId);
  if (idx === -1) {
    const err = new Error('Employee not found.');
    err.statusCode = 404;
    throw err;
  }

  const emp = db.employees[idx];
  // Ensure card #1 exists before replacement so old token stays traceable as REPLACED
  if (!db.id_cards.some((c) => c.employeeId === empId)) {
    await issueInitialCardIfMissing(ctx, emp, { dbRef: db, source: 'pre_replace' });
  }

  const oldToken = emp.secureToken || crypto.randomBytes(16).toString('hex');
  const nextToken = shouldRotate ? crypto.randomBytes(16).toString('hex') : oldToken;
  const nextTokenHash = sha256Hex(nextToken);

  emp.cardIssueDate = todayStr;
  emp.cardValidity = years;
  emp.secureToken = nextToken;

  const existingCards = db.id_cards.filter((c) => c.employeeId === empId);
  const maxNum = existingCards.reduce((mx, c) => Math.max(mx, Number(c.cardNumber || 0)), 0);
  const nextNum = maxNum + 1;
  const nextCardId = db.id_cards.reduce((mx, c) => Math.max(mx, Number(c.id || 0)), 0) + 1;

  const toRetire = existingCards.filter((c) => c.status === 'ACTIVE' || c.status === 'EXPIRED' || c.status === 'PENDING');
  toRetire.forEach((c) => {
    c.status = 'REPLACED';
    c.replacedByCardId = nextCardId;
    if (shouldRotate) {
      c.revokedAt = now.toISOString();
      c.revokedBy = actorEmail;
      c.revocationReason = reasonDetails || normalizedReason;
    }
    c.updatedAt = now.toISOString();
  });

  const newCard = {
    id: nextCardId,
    cardUid: formatCardUid(empId, nextNum),
    employeeId: empId,
    cardNumber: nextNum,
    templateId: templateId || emp.cardTemplateId || null,
    templateVersionId: templateVersionId || null,
    qrToken: nextToken,
    qrTokenHash: nextTokenHash,
    status: 'ACTIVE',
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    validityYears: years,
    issuedBy: actorEmail,
    replacedByCardId: null,
    revokedAt: null,
    revokedBy: null,
    revocationReason: null,
    metadata: { mode, fee: numericFee, reasonCode: normalizedReason, rotatedToken: shouldRotate },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
  db.id_cards.push(newCard);

  if (shouldRotate && toRetire.length > 0) {
    toRetire.sort((a, b) => Number(b.cardNumber || 1) - Number(a.cardNumber || 1));
    const revId = db.id_card_revocations.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
    db.id_card_revocations.unshift({
      id: revId,
      cardId: toRetire[0].id,
      employeeId: empId,
      reasonCode: normalizedReason,
      reasonDetails: reasonDetails || paymentMethod || '',
      revokedBy: actorEmail,
      replacedByCardId: newCard.id,
      revokedAt: now.toISOString()
    });
  }

  if (mode === 'RENEW' || numericFee > 0) {
    if (!Array.isArray(db.cardRenewals)) db.cardRenewals = [];
    db.cardRenewals.push({
      id: db.cardRenewals.length + 1,
      employee_id: empId,
      employee_name: emp.name || empId,
      department: emp.department || '',
      renewal_date: now.toISOString(),
      validity_years: years,
      fee: numericFee,
      notes: reasonDetails || paymentMethod || normalizedReason
    });
  }

  writeLocalDb(db);
  if (typeof onTokenChanged === 'function') onTokenChanged(empId, nextToken);
  return { employee: emp, card: newCard, rotatedToken: shouldRotate };
}

/**
 * Explicitly revokes an employee's active card (or specific cardId) and immediately invalidates its QR token.
 */
async function revokeEmployeeCard(ctx, {
  empId = null,
  cardId = null,
  reasonCode = 'ADMIN_REVOKED',
  reasonDetails = '',
  actorEmail = 'admin',
  onTokenChanged = null
}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const reason = normalizeRevocationReason(reasonCode, 'ADMIN_REVOKED');
  const now = new Date();
  const sentinelToken = `revoked-${crypto.randomBytes(16).toString('hex')}`;

  if (usePostgres && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (!(await hasUnifiedCardTables(client))) {
        const err = new Error('ID Card tracking tables unavailable.');
        err.statusCode = 500;
        throw err;
      }

      let targetCard = null;
      if (cardId) {
        const cRes = await client.query('SELECT * FROM id_cards WHERE id = $1 FOR UPDATE', [Number(cardId)]);
        targetCard = cRes.rows[0] || null;
      } else if (empId) {
        const empRes = await client.query('SELECT id, data, secure_token, canonical_status, created_at FROM employees WHERE id = $1 FOR UPDATE', [empId]);
        if (empRes.rows.length === 0) {
          const err = new Error('Employee not found.');
          err.statusCode = 404;
          throw err;
        }
        const row = empRes.rows[0];
        const eData = typeof row.data === 'string' ? JSON.parse(row.data) : { ...(row.data || {}) };
        eData.id = row.id;
        eData.secureToken = eData.secureToken || row.secure_token;
        eData.createdAt = eData.createdAt || row.created_at;
        await issueInitialCardIfMissing(ctx, eData, { client, source: 'pre_revoke' });

        const cRes = await client.query(
          `SELECT * FROM id_cards
           WHERE employee_id = $1 AND status IN ('ACTIVE', 'EXPIRED', 'PENDING')
           ORDER BY (status = 'ACTIVE') DESC, card_number DESC
           LIMIT 1
           FOR UPDATE`,
          [empId]
        );
        targetCard = cRes.rows[0] || null;
      }

      if (!targetCard) {
        const err = new Error('No active or revocable ID card found.');
        err.statusCode = 404;
        throw err;
      }

      const targetEmpId = targetCard.employee_id;
      const updRes = await client.query(
        `UPDATE id_cards
         SET status = 'REVOKED',
             revoked_at = NOW(),
             revoked_by = $2,
             revocation_reason = $3,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [targetCard.id, actorEmail, reasonDetails || reason]
      );

      await client.query(
        `INSERT INTO id_card_revocations (
          card_id, employee_id, reason_code, reason_details, revoked_by
        ) VALUES ($1, $2, $3, $4, $5)`,
        [targetCard.id, targetEmpId, reason, reasonDetails || '', actorEmail]
      );

      // Rotate employee's live token to an unissued sentinel if no ACTIVE card remains so media & legacy endpoints immediately return 401
      const activeLeft = await client.query(
        "SELECT qr_token FROM id_cards WHERE employee_id = $1 AND status = 'ACTIVE' LIMIT 1",
        [targetEmpId]
      );
      const liveToken = activeLeft.rows[0]?.qr_token || sentinelToken;
      const empRowRes = await client.query('SELECT data FROM employees WHERE id = $1 FOR UPDATE', [targetEmpId]);
      if (empRowRes.rows.length > 0) {
        const empJson = typeof empRowRes.rows[0].data === 'string'
          ? JSON.parse(empRowRes.rows[0].data)
          : { ...(empRowRes.rows[0].data || {}) };
        empJson.secureToken = liveToken;
        await client.query(
          'UPDATE employees SET data = $1, secure_token = $2, updated_at = NOW() WHERE id = $3',
          [JSON.stringify(empJson), liveToken, targetEmpId]
        );
      }

      await client.query('COMMIT');
      if (typeof onTokenChanged === 'function') onTokenChanged(targetEmpId, activeLeft.rows[0]?.qr_token || null);
      return {
        revokedCard: mapPgCardRow(updRes.rows[0], { includeSecretToken: false }),
        employeeId: targetEmpId
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Local JSON mode
  const db = readLocalDb();
  ensureLocalCardArrays(db);
  if (empId && !db.id_cards.some((c) => c.employeeId === empId)) {
    const emp = (db.employees || []).find((e) => e.id === empId);
    if (!emp) {
      const err = new Error('Employee not found.');
      err.statusCode = 404;
      throw err;
    }
    await issueInitialCardIfMissing(ctx, emp, { dbRef: db, source: 'pre_revoke' });
  }

  let targetCard = null;
  if (cardId) {
    targetCard = db.id_cards.find((c) => Number(c.id) === Number(cardId)) || null;
  } else if (empId) {
    const candidates = db.id_cards
      .filter((c) => c.employeeId === empId && ['ACTIVE', 'EXPIRED', 'PENDING'].includes(c.status))
      .sort((a, b) => {
        if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
        if (b.status === 'ACTIVE' && a.status !== 'ACTIVE') return 1;
        return Number(b.cardNumber || 1) - Number(a.cardNumber || 1);
      });
    targetCard = candidates[0] || null;
  }

  if (!targetCard) {
    const err = new Error('No active or revocable ID card found.');
    err.statusCode = 404;
    throw err;
  }

  targetCard.status = 'REVOKED';
  targetCard.revokedAt = now.toISOString();
  targetCard.revokedBy = actorEmail;
  targetCard.revocationReason = reasonDetails || reason;
  targetCard.updatedAt = now.toISOString();

  const revId = db.id_card_revocations.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
  db.id_card_revocations.unshift({
    id: revId,
    cardId: targetCard.id,
    employeeId: targetCard.employeeId,
    reasonCode: reason,
    reasonDetails: reasonDetails || '',
    revokedBy: actorEmail,
    replacedByCardId: null,
    revokedAt: now.toISOString()
  });

  const activeLeft = db.id_cards.find((c) => c.employeeId === targetCard.employeeId && c.status === 'ACTIVE');
  const liveToken = activeLeft ? activeLeft.qrToken : sentinelToken;
  const emp = (db.employees || []).find((e) => e.id === targetCard.employeeId);
  if (emp) emp.secureToken = liveToken;

  writeLocalDb(db);
  if (typeof onTokenChanged === 'function') onTokenChanged(targetCard.employeeId, activeLeft ? activeLeft.qrToken : null);
  const { qrToken, qrTokenHash, ...safeCard } = targetCard;
  return { revokedCard: safeCard, employeeId: targetCard.employeeId };
}

/**
 * Promotes non-expired PENDING cards to ACTIVE when employees are approved,
 * preserving existing qr_token/qr_token_hash so already-printed cards validate immediately.
 */
async function activatePendingCardsForEmployees(ctx, employeeIds, { client = null, dbRef = null } = {}) {
  const ids = Array.from(new Set((Array.isArray(employeeIds) ? employeeIds : [employeeIds]).filter(Boolean)));
  if (ids.length === 0) return 0;
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;

  if (usePostgres && pool) {
    const q = client || pool;
    if (!(await hasUnifiedCardTables(q))) return 0;
    const r = await q.query(
      `UPDATE id_cards
       SET status = CASE WHEN expires_at IS NOT NULL AND expires_at <= NOW() THEN 'EXPIRED' ELSE 'ACTIVE' END,
           updated_at = NOW()
       WHERE employee_id = ANY($1::text[]) AND status = 'PENDING'`,
      [ids]
    );
    return r.rowCount || 0;
  }

  const db = dbRef || readLocalDb();
  ensureLocalCardArrays(db);
  const idSet = new Set(ids);
  const nowMs = Date.now();
  let updated = 0;
  for (const c of db.id_cards) {
    if (idSet.has(c.employeeId) && c.status === 'PENDING') {
      const expMs = c.expiresAt ? new Date(c.expiresAt).getTime() : NaN;
      c.status = (!Number.isNaN(expMs) && expMs <= nowMs) ? 'EXPIRED' : 'ACTIVE';
      c.updatedAt = new Date(nowMs).toISOString();
      updated++;
    }
  }
  if (updated > 0 && !dbRef) writeLocalDb(db);
  return updated;
}

async function loadLatestCards(pool, employees) {
  if (!employees.length || !(await hasUnifiedCardTables(pool))) return new Map();
  const result = await pool.query(`SELECT DISTINCT ON (employee_id)
      employee_id, card_number, status, expires_at
    FROM id_cards WHERE employee_id = ANY($1::text[])
    ORDER BY employee_id, card_number DESC, id DESC`, [employees.map(e => e.id)]);
  return employeesLib.latestCardsByEmployee(result.rows);
}

module.exports = {
  loadLatestCards,
  ALLOWED_REVOCATION_REASONS,
  sha256Hex,
  isValidEmployeeIdSyntax,
  normalizeRevocationReason,
  resolveInitialCardDatesAndStatus,
  issueInitialCardIfMissing,
  activatePendingCardsForEmployees,
  isTokenAuthorizedForEmployee,
  verifyCardRequest,
  getEmployeeCards,
  issueReplacementOrRenewal,
  revokeEmployeeCard
};
