/**
 * Private Employee Document Vault, Magic-Byte Validator & Short-Lived Signed URL Service (Phase 7: P7-01)
 * Supports PostgreSQL (`employee_documents`, `document_categories`) and Local JSON test mode,
 * non-destructive version replacement history, and HMAC-SHA256 signed private downloads.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const security = require('../lib/security');
const employeesLib = require('../lib/employees');

const ALLOWED_DOCUMENT_STATUSES = [
  'UPLOADED',
  'VERIFIED',
  'REJECTED',
  'EXPIRED',
  'MISSING',
  'PENDING_REVIEW'
];

const DEFAULT_DOCUMENT_CATEGORIES = [
  { code: 'aadhaar', displayName: 'Aadhaar Card', description: 'Government-issued Aadhaar identity document scan (PDF or Image).', isMandatory: true, requiredForDocComplete: true, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: false, sortOrder: 10 },
  { code: 'policeVerification', displayName: 'Police Verification Certificate', description: 'PSARA mandatory police character and antecedent clearance certificate.', isMandatory: true, requiredForDocComplete: true, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: true, sortOrder: 20 },
  { code: 'pan', displayName: 'PAN / Tax Identity Card', description: 'Permanent Account Number (PAN) or secondary identity verification.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: false, sortOrder: 30 },
  { code: 'photo', displayName: 'Passport Photograph', description: 'Verified high-resolution guard portrait photograph.', isMandatory: true, requiredForDocComplete: true, allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 5242880, requiresExpiry: false, sortOrder: 40 },
  { code: 'signature', displayName: 'Employee Signature', description: 'Specimen handwritten signature on plain white background.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 2097152, requiresExpiry: false, sortOrder: 50 },
  { code: 'educational', displayName: 'Educational / Qualification Certificate', description: 'Schooling, training, or security guard certification records.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: false, sortOrder: 60 },
  { code: 'medical', displayName: 'Medical Fitness Certificate', description: 'Annual physical and medical fitness clearance.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: true, sortOrder: 70 },
  { code: 'contract', displayName: 'Appointment / Deployment Agreement', description: 'Signed employment or site deployment undertaking.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: true, sortOrder: 80 },
  { code: 'other', displayName: 'Other Supporting Document', description: 'Additional compliance or operational verification document.', isMandatory: false, requiredForDocComplete: false, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxSizeBytes: 10485760, requiresExpiry: false, sortOrder: 90 }
];

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.vbe',
  '.js', '.mjs', '.cjs', '.msi', '.scr', '.com', '.pif', '.jar',
  '.html', '.htm', '.svg', '.php', '.py', '.rb'
]);

const LEGACY_STATUS_TO_CANONICAL = {
  uploaded: 'UPLOADED',
  verified: 'VERIFIED',
  completed: 'VERIFIED',
  approved: 'VERIFIED',
  rejected: 'REJECTED',
  failed: 'REJECTED',
  expired: 'EXPIRED',
  missing: 'MISSING',
  'not uploaded': 'MISSING',
  pending: 'PENDING_REVIEW',
  'pending verification': 'PENDING_REVIEW',
  pending_review: 'PENDING_REVIEW'
};

const CANONICAL_TO_LEGACY_LABEL = {
  VERIFIED: 'Verified',
  UPLOADED: 'Uploaded',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  MISSING: 'Missing',
  PENDING_REVIEW: 'Pending Verification'
};

function resolveDocumentsDir() {
  if (process.env.VSA_DOCS_DIR) {
    return path.resolve(process.env.VSA_DOCS_DIR);
  }
  if (process.env.VSA_TEST_MODE === '1') {
    return path.join(os.tmpdir(), 'vsa-test-private-docs');
  }
  return path.join(__dirname, '..', 'storage', 'private_documents');
}

function generateDocUid() {
  const ts = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `DOC-${ts}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function normalizeDocumentStatus(rawStatus, fallback = 'UPLOADED') {
  if (!rawStatus || typeof rawStatus !== 'string') return fallback;
  const trimmed = rawStatus.trim();
  const upper = trimmed.toUpperCase();
  if (ALLOWED_DOCUMENT_STATUSES.includes(upper)) return upper;
  const mapped = LEGACY_STATUS_TO_CANONICAL[trimmed.toLowerCase()];
  return mapped || null;
}

function formatCategoryRow(r) {
  if (!r) return null;
  return {
    code: r.code,
    displayName: r.display_name || r.displayName || r.code,
    description: r.description || '',
    isMandatory: Boolean(r.is_mandatory ?? r.isMandatory),
    requiredForDocComplete: Boolean(r.required_for_doc_complete ?? r.requiredForDocComplete),
    allowedMimeTypes: Array.isArray(r.allowed_mime_types || r.allowedMimeTypes)
      ? (r.allowed_mime_types || r.allowedMimeTypes)
      : ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxSizeBytes: Number(r.max_size_bytes || r.maxSizeBytes || 10485760),
    requiresExpiry: Boolean(r.requires_expiry ?? r.requiresExpiry),
    sortOrder: Number(r.sort_order ?? r.sortOrder ?? 100)
  };
}

function formatDocumentRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    docUid: r.doc_uid || r.docUid,
    employeeId: r.employee_id || r.employeeId,
    categoryCode: r.category_code || r.categoryCode,
    versionNumber: Number(r.version_number ?? r.versionNumber ?? 1),
    isCurrent: Boolean(r.is_current ?? r.isCurrent),
    status: r.status || 'UPLOADED',
    originalFilename: r.original_filename || r.originalFilename || null,
    storedFilename: r.stored_filename || r.storedFilename || null,
    storagePath: r.storage_path || r.storagePath || null,
    mimeType: r.mime_type || r.mimeType || null,
    detectedFormat: r.detected_format || r.detectedFormat || null,
    byteSize: Number(r.byte_size ?? r.byteSize ?? 0),
    sha256Checksum: r.sha256_checksum || r.sha256Checksum || null,
    hasBinaryFile: Boolean(r.storage_path || r.storagePath),
    issuedBy: r.issued_by || r.issuedBy || null,
    expiresAt: r.expires_at instanceof Date ? r.expires_at.toISOString().slice(0, 10) : (r.expires_at || r.expiresAt || null),
    notes: r.notes || null,
    rejectionReason: r.rejection_reason || r.rejectionReason || null,
    uploadedBy: r.uploaded_by || r.uploadedBy || 'system',
    uploadedByRole: r.uploaded_by_role || r.uploadedByRole || 'ADMIN',
    verifiedBy: r.verified_by || r.verifiedBy || null,
    verifiedAt: r.verified_at instanceof Date ? r.verified_at.toISOString() : (r.verified_at || r.verifiedAt || null),
    replacedByDocId: r.replaced_by_doc_id ?? r.replacedByDocId ?? null,
    metadata: r.metadata || {},
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : (r.created_at || r.createdAt || null),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : (r.updated_at || r.updatedAt || null)
  };
}

/**
 * Strictly validates file size, extension, executable signatures, and binary magic bytes.
 * Rejects EXE/ELF/Mach-O/script payloads even if renamed to .pdf/.jpg/.png.
 */
function validateDocumentFileBuffer(buffer, {
  originalFilename = '',
  declaredMime = '',
  allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  maxSizeBytes = 10 * 1024 * 1024
} = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, code: 'EMPTY_FILE', reason: 'Uploaded document file is empty.' };
  }
  if (buffer.length > maxSizeBytes) {
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      reason: `Document exceeds maximum allowed size of ${Math.round(maxSizeBytes / (1024 * 1024))} MB.`
    };
  }

  const safeOrig = path.basename(String(originalFilename || '').trim());
  const ext = path.extname(safeOrig).toLowerCase();
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return { valid: false, code: 'BLOCKED_EXTENSION', reason: `Dangerous file extension '${ext}' is prohibited.` };
  }

  // Reject executable / active script / archive binary headers unconditionally
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return { valid: false, code: 'EXECUTABLE_MAGIC_BYTES', reason: 'Rejected: MZ/PE executable binary detected via magic-byte inspection.' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    return { valid: false, code: 'EXECUTABLE_MAGIC_BYTES', reason: 'Rejected: ELF binary detected via magic-byte inspection.' };
  }
  if (buffer.length >= 4) {
    const h4 = buffer.subarray(0, 4).toString('hex').toLowerCase();
    if (['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe'].includes(h4)) {
      return { valid: false, code: 'EXECUTABLE_MAGIC_BYTES', reason: 'Rejected: Mach-O/Java binary header detected.' };
    }
    if (h4 === '504b0304' || h4 === '504b0506') {
      return { valid: false, code: 'ARCHIVE_REJECTED', reason: 'Rejected: ZIP/OOXML container not permitted as identity document.' };
    }
  }
  if (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) {
    return { valid: false, code: 'SCRIPT_REJECTED', reason: 'Rejected: Shebang executable script detected.' };
  }
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<script') || headText.startsWith('<svg')) {
    return { valid: false, code: 'HTML_SVG_REJECTED', reason: 'Rejected: HTML/SVG active content is prohibited.' };
  }

  // Detect true format from binary magic bytes
  const headAscii = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii');
  let detectedFormat = null;
  let detectedMime = null;
  let safeExt = null;

  if (headAscii.includes('%PDF-')) {
    if (!buffer.includes('%%EOF')) {
      return {
        valid: false,
        code: 'CORRUPTED_PDF',
        reason: 'Rejected: PDF file is truncated or corrupted (missing %%EOF trailer).'
      };
    }
    detectedFormat = 'pdf';
    detectedMime = 'application/pdf';
    safeExt = 'pdf';
  } else {
    const imgCheck = security.validateImageMagicBytes(buffer, '');
    if (imgCheck.valid) {
      detectedFormat = imgCheck.detectedFormat;
      detectedMime = imgCheck.detectedFormat === 'jpeg' ? 'image/jpeg' : (imgCheck.detectedFormat === 'png' ? 'image/png' : 'image/webp');
      safeExt = imgCheck.detectedFormat === 'jpeg' ? 'jpg' : imgCheck.detectedFormat;
    }
  }

  if (!detectedFormat || !detectedMime) {
    return {
      valid: false,
      code: 'UNRECOGNIZED_MAGIC_BYTES',
      reason: 'File header magic bytes do not match a valid PDF, JPEG, PNG, or WebP document.'
    };
  }

  const normalizedDeclaredMime = String(declaredMime || '').split(';')[0].trim().toLowerCase();
  if (normalizedDeclaredMime) {
    const mimeMatches =
      (detectedFormat === 'pdf' && normalizedDeclaredMime === 'application/pdf') ||
      (detectedFormat === 'jpeg' && (normalizedDeclaredMime === 'image/jpeg' || normalizedDeclaredMime === 'image/jpg')) ||
      (detectedFormat === 'png' && normalizedDeclaredMime === 'image/png') ||
      (detectedFormat === 'webp' && normalizedDeclaredMime === 'image/webp');
    if (!mimeMatches) {
      return {
        valid: false,
        code: 'MIME_MAGIC_MISMATCH',
        reason: `MIME mismatch: declared '${normalizedDeclaredMime}' does not match binary magic bytes (${detectedMime}).`
      };
    }
  }

  if (ext) {
    const extMatches =
      (detectedFormat === 'pdf' && ext === '.pdf') ||
      (detectedFormat === 'jpeg' && (ext === '.jpg' || ext === '.jpeg')) ||
      (detectedFormat === 'png' && ext === '.png') ||
      (detectedFormat === 'webp' && ext === '.webp');
    if (!extMatches) {
      return {
        valid: false,
        code: 'EXTENSION_MAGIC_MISMATCH',
        reason: `Extension mismatch: file extension '${ext}' does not match detected '${detectedFormat}' signature.`
      };
    }
  }

  const allowedSet = new Set((allowedMimes || []).map((m) => String(m).toLowerCase()));
  if (allowedSet.size > 0 && !allowedSet.has(detectedMime)) {
    return {
      valid: false,
      code: 'DISALLOWED_CATEGORY_MIME',
      reason: `Format '${detectedMime}' is not permitted for this document category.`
    };
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    valid: true,
    detectedFormat,
    detectedMime,
    safeExt,
    byteSize: buffer.length,
    sha256,
    safeOrigFilename: safeOrig || `document.${safeExt}`
  };
}

function createSignedDownloadToken({
  docUid,
  employeeId,
  versionNumber = 1,
  ttlSeconds = 120,
  disposition = 'inline',
  signingSecret
}) {
  if (!docUid || !signingSecret) {
    throw new Error('docUid and signingSecret are required to sign document URL.');
  }
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const clampedTtl = Math.min(900, Number(ttlSeconds));
  const ttl = Number.isFinite(clampedTtl) ? clampedTtl : 120;
  const expMs = nowMs + ttl * 1000;
  const payloadObj = {
    docUid: String(docUid),
    employeeId: String(employeeId || ''),
    v: Number(versionNumber || 1),
    disp: disposition === 'attachment' ? 'attachment' : 'inline',
    iat: nowSec,
    exp: Math.floor(expMs / 1000),
    expMs,
    n: crypto.randomBytes(8).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigHex = crypto.createHmac('sha256', String(signingSecret)).update(payloadB64).digest('hex');
  return {
    token: `${payloadB64}.${sigHex}`,
    expiresAt: new Date(expMs).toISOString(),
    ttlSeconds: ttl
  };
}

function verifySignedDownloadToken(token, { docUid, signingSecret }) {
  if (!token || typeof token !== 'string' || !token.includes('.') || !signingSecret) {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }
  const dotIdx = token.lastIndexOf('.');
  const payloadB64 = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!payloadB64 || !providedSig) {
    return { valid: false, reason: 'MALFORMED_SIGNATURE' };
  }
  const expectedSig = crypto.createHmac('sha256', String(signingSecret)).update(payloadB64).digest('hex');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch (_) {
    return { valid: false, reason: 'CORRUPT_PAYLOAD' };
  }
  if (!payload || String(payload.docUid) !== String(docUid)) {
    return { valid: false, reason: 'DOC_UID_MISMATCH' };
  }
  const nowMs = Date.now();
  if (typeof payload.expMs === 'number') {
    if (nowMs >= payload.expMs) {
      return { valid: false, reason: 'SIGNED_URL_EXPIRED' };
    }
  } else {
    const nowSec = Math.floor(nowMs / 1000);
    if (typeof payload.exp !== 'number' || nowSec >= payload.exp) {
      return { valid: false, reason: 'SIGNED_URL_EXPIRED' };
    }
  }
  return { valid: true, payload };
}

/**
 * Parses either JSON base64 payload or multipart/form-data raw buffer without external dependencies.
 */
function parseUploadPayload(req) {
  const ctype = String(req.headers['content-type'] || '');
  if (ctype.toLowerCase().startsWith('multipart/form-data') && Buffer.isBuffer(req.body)) {
    const boundaryMatch = ctype.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!boundaryMatch) {
      throw Object.assign(new Error('Invalid multipart boundary.'), { statusCode: 400 });
    }
    const boundary = `--${boundaryMatch[1] || boundaryMatch[2]}`;
    const delimBuf = Buffer.from(boundary, 'latin1');
    const fields = {};
    let filePart = null;

    let pos = req.body.indexOf(delimBuf);
    while (pos !== -1) {
      const nextPos = req.body.indexOf(delimBuf, pos + delimBuf.length);
      if (nextPos === -1) break;
      let part = req.body.subarray(pos + delimBuf.length, nextPos);
      if (part.subarray(0, 2).toString('latin1') === '\r\n') part = part.subarray(2);
      if (part.subarray(part.length - 2).toString('latin1') === '\r\n') part = part.subarray(0, part.length - 2);
      const headerEnd = part.indexOf(Buffer.from('\r\n\r\n', 'latin1'));
      if (headerEnd !== -1) {
        const headersText = part.subarray(0, headerEnd).toString('utf8');
        const contentBuf = part.subarray(headerEnd + 4);
        const nameMatch = headersText.match(/name="([^"]+)"/i);
        const fileMatch = headersText.match(/filename="([^"]*)"/i);
        const typeMatch = headersText.match(/content-type:\s*([^\r\n;]+)/i);
        if (nameMatch) {
          if (fileMatch) {
            filePart = {
              fieldName: nameMatch[1],
              filename: fileMatch[1],
              mimeType: typeMatch ? typeMatch[1].trim() : '',
              buffer: contentBuf
            };
          } else {
            fields[nameMatch[1]] = contentBuf.toString('utf8');
          }
        }
      }
      pos = nextPos;
    }

    if (!filePart) {
      throw Object.assign(new Error('Multipart upload missing file part.'), { statusCode: 400 });
    }
    return {
      categoryCode: fields.categoryCode || fields.category || 'other',
      originalFilename: fields.filename || filePart.filename,
      declaredMime: fields.mimeType || filePart.mimeType,
      buffer: filePart.buffer,
      issuedBy: fields.issuedBy || null,
      expiresAt: fields.expiresAt || null,
      notes: fields.notes || null,
      initialStatus: fields.status || 'UPLOADED'
    };
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawBase64 = body.contentBase64 || body.fileDataUri || body.dataUri || '';
  if (!rawBase64 || typeof rawBase64 !== 'string') {
    throw Object.assign(new Error('Missing document content (contentBase64 or multipart file required).'), { statusCode: 400 });
  }
  let declaredMime = body.mimeType || '';
  let b64Body = rawBase64;
  const dataUriMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUriMatch) {
    if (!declaredMime) declaredMime = dataUriMatch[1].trim();
    b64Body = dataUriMatch[2].trim();
  }
  const buffer = Buffer.from(b64Body, 'base64');
  return {
    categoryCode: body.categoryCode || body.category || 'other',
    originalFilename: body.filename || body.originalFilename || '',
    declaredMime,
    buffer,
    issuedBy: body.issuedBy || null,
    expiresAt: body.expiresAt || null,
    notes: body.notes || null,
    initialStatus: body.status || 'UPLOADED'
  };
}

async function hasDocsTables(pool) {
  if (!pool) return false;
  const r = await pool.query("SELECT to_regclass('employee_documents') IS NOT NULL AS exists");
  return Boolean(r.rows[0]?.exists);
}

async function listDocumentCategories(ctx) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const r = await pool.query('SELECT * FROM document_categories ORDER BY sort_order ASC, code ASC');
    return r.rows.map(formatCategoryRow);
  }
  const db = typeof readLocalDb === 'function' ? readLocalDb() : {};
  if (Array.isArray(db.document_categories) && db.document_categories.length > 0) {
    return db.document_categories.map(formatCategoryRow);
  }
  return DEFAULT_DOCUMENT_CATEGORIES.map(formatCategoryRow);
}

async function getCategorySpec(ctx, categoryCode) {
  const cats = await listDocumentCategories(ctx);
  return cats.find((c) => c.code === categoryCode) || null;
}

async function syncEmployeeLegacyDocField(ctx, employeeId, categoryCode, canonicalStatus) {
  const legacyKeyMap = {
    aadhaar: 'aadhaar',
    pan: 'pan',
    policeVerification: 'policeVerification'
  };
  const legacyKey = legacyKeyMap[categoryCode];
  if (!legacyKey) return;
  const legacyLabel = CANONICAL_TO_LEGACY_LABEL[canonicalStatus] || 'Pending Verification';

  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  if (usePostgres && pool) {
    const r = await pool.query('SELECT data FROM employees WHERE id = $1', [employeeId]);
    if (r.rows.length > 0) {
      const emp = typeof r.rows[0].data === 'string' ? JSON.parse(r.rows[0].data) : (r.rows[0].data || {});
      emp.documents = emp.documents && typeof emp.documents === 'object' ? emp.documents : {};
      emp.documents[legacyKey] = legacyLabel;
      await pool.query('UPDATE employees SET data = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(emp), employeeId]);
    }
    return;
  }
  const db = readLocalDb();
  const idx = (db.employees || []).findIndex((e) => e.id === employeeId);
  if (idx !== -1) {
    db.employees[idx].documents = db.employees[idx].documents || {};
    db.employees[idx].documents[legacyKey] = legacyLabel;
    writeLocalDb(db);
  }
}

async function listEmployeeDocuments(ctx, employeeId, { includeHistory = true, categoryCode = null } = {}) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const params = [employeeId];
    const conds = ['employee_id = $1'];
    if (!includeHistory) conds.push('is_current = TRUE');
    if (categoryCode) {
      params.push(categoryCode);
      conds.push(`category_code = $${params.length}`);
    }
    const r = await pool.query(
      `SELECT * FROM employee_documents WHERE ${conds.join(' AND ')} ORDER BY category_code ASC, version_number DESC`,
      params
    );
    return r.rows.map(formatDocumentRow);
  }

  const db = readLocalDb();
  const docs = Array.isArray(db.employee_documents) ? db.employee_documents : [];
  return docs
    .filter((d) => {
      if (d.employeeId !== employeeId) return false;
      if (!includeHistory && !d.isCurrent) return false;
      if (categoryCode && d.categoryCode !== categoryCode) return false;
      return true;
    })
    .sort((a, b) => {
      const cCmp = String(a.categoryCode || '').localeCompare(String(b.categoryCode || ''));
      if (cCmp !== 0) return cCmp;
      return Number(b.versionNumber || 0) - Number(a.versionNumber || 0);
    })
    .map(formatDocumentRow);
}

async function getDocumentByUid(ctx, docUid) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const r = await pool.query('SELECT * FROM employee_documents WHERE doc_uid = $1', [docUid]);
    return formatDocumentRow(r.rows[0] || null);
  }
  const db = readLocalDb();
  const found = (db.employee_documents || []).find((d) => d.docUid === docUid);
  return formatDocumentRow(found || null);
}

async function uploadEmployeeDocument(ctx, {
  employeeId,
  categoryCode = 'other',
  buffer,
  originalFilename = '',
  declaredMime = '',
  issuedBy = null,
  expiresAt = null,
  notes = null,
  initialStatus = 'UPLOADED',
  actorEmail = 'system',
  actorRole = 'ADMIN'
}) {
  if (!employeeId) {
    throw Object.assign(new Error('Employee ID is required.'), { statusCode: 400 });
  }
  const catSpec = await getCategorySpec(ctx, categoryCode);
  if (!catSpec) {
    throw Object.assign(new Error(`Unknown document category '${categoryCode}'.`), { statusCode: 400 });
  }
  const normStatus = normalizeDocumentStatus(initialStatus, 'UPLOADED');
  if (!normStatus || !['UPLOADED', 'PENDING_REVIEW', 'VERIFIED'].includes(normStatus)) {
    throw Object.assign(new Error(`Invalid initial document upload status '${initialStatus}'.`), { statusCode: 400 });
  }

  const checkRes = validateDocumentFileBuffer(buffer, {
    originalFilename,
    declaredMime,
    allowedMimes: catSpec.allowedMimeTypes,
    maxSizeBytes: catSpec.maxSizeBytes
  });
  if (!checkRes.valid) {
    throw Object.assign(new Error(checkRes.reason), { statusCode: 400, code: checkRes.code });
  }

  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const docsRoot = resolveDocumentsDir();
  const safeEmpDir = String(employeeId).replace(/[^A-Za-z0-9_-]/g, '_');
  const empStorageDir = path.join(docsRoot, safeEmpDir);
  fs.mkdirSync(empStorageDir, { recursive: true });

  const docUid = generateDocUid();
  const storedFilename = `${docUid}.${checkRes.safeExt}`;
  const storagePath = path.join(empStorageDir, storedFilename);
  const expiresClean = expiresAt && /^\d{4}-\d{2}-\d{2}/.test(String(expiresAt)) ? String(expiresAt).slice(0, 10) : null;

  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const empCheck = await client.query('SELECT id FROM employees WHERE id = $1', [employeeId]);
      if (empCheck.rows.length === 0) {
        throw Object.assign(new Error(`Employee '${employeeId}' not found.`), { statusCode: 404 });
      }

      const prevRes = await client.query(
        'SELECT id, version_number, is_current FROM employee_documents WHERE employee_id = $1 AND category_code = $2 ORDER BY version_number DESC',
        [employeeId, categoryCode]
      );
      const maxVer = prevRes.rows.length > 0 ? Number(prevRes.rows[0].version_number) : 0;
      const nextVersion = maxVer + 1;

      // Write private binary BEFORE committing DB transaction
      fs.writeFileSync(storagePath, buffer);

      // Temporarily clear old is_current flags cleanly so partial unique index accepts new current version
      const prevCurrentIds = prevRes.rows.filter((r) => r.is_current).map((r) => r.id);
      if (prevCurrentIds.length > 0) {
        await client.query(
          'UPDATE employee_documents SET is_current = FALSE, updated_at = NOW() WHERE id = ANY($1::bigint[])',
          [prevCurrentIds]
        );
      }

      const insRes = await client.query(
        `INSERT INTO employee_documents (
          doc_uid, employee_id, category_code, version_number, is_current, status,
          original_filename, stored_filename, storage_path, mime_type, detected_format,
          byte_size, sha256_checksum, issued_by, expires_at, notes,
          uploaded_by, uploaded_by_role, verified_by, verified_at, metadata
        ) VALUES (
          $1, $2, $3, $4, TRUE, $5,
          $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20
        ) RETURNING *`,
        [
          docUid,
          employeeId,
          categoryCode,
          nextVersion,
          normStatus,
          checkRes.safeOrigFilename,
          storedFilename,
          storagePath,
          checkRes.detectedMime,
          checkRes.detectedFormat,
          checkRes.byteSize,
          checkRes.sha256,
          issuedBy || null,
          expiresClean,
          notes || null,
          actorEmail,
          actorRole,
          normStatus === 'VERIFIED' ? actorEmail : null,
          normStatus === 'VERIFIED' ? new Date().toISOString() : null,
          JSON.stringify({ hasBinaryFile: true, previousVersionCount: maxVer })
        ]
      );
      const newDoc = insRes.rows[0];

      if (prevCurrentIds.length > 0) {
        await client.query(
          'UPDATE employee_documents SET replaced_by_doc_id = $1, updated_at = NOW() WHERE id = ANY($2::bigint[])',
          [newDoc.id, prevCurrentIds]
        );
      }

      await client.query('COMMIT');
      await syncEmployeeLegacyDocField(ctx, employeeId, categoryCode, normStatus);
      return formatDocumentRow(newDoc);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (fs.existsSync(storagePath)) {
        try { fs.unlinkSync(storagePath); } catch (_) {}
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Local JSON fallback mode
  const db = readLocalDb();
  const empExists = (db.employees || []).some((e) => e.id === employeeId);
  if (!empExists) {
    throw Object.assign(new Error(`Employee '${employeeId}' not found.`), { statusCode: 404 });
  }
  if (!Array.isArray(db.employee_documents)) db.employee_documents = [];

  const sameCat = db.employee_documents.filter((d) => d.employeeId === employeeId && d.categoryCode === categoryCode);
  const maxVer = sameCat.reduce((mx, d) => Math.max(mx, Number(d.versionNumber || 0)), 0);
  const nextVersion = maxVer + 1;
  const nextId = db.employee_documents.reduce((mx, d) => Math.max(mx, Number(d.id || 0)), 0) + 1;

  fs.writeFileSync(storagePath, buffer);

  const nowIso = new Date().toISOString();
  sameCat.forEach((d) => {
    if (d.isCurrent) {
      d.isCurrent = false;
      d.replacedByDocId = nextId;
      d.updatedAt = nowIso;
    }
  });

  const record = {
    id: nextId,
    docUid,
    employeeId,
    categoryCode,
    versionNumber: nextVersion,
    isCurrent: true,
    status: normStatus,
    originalFilename: checkRes.safeOrigFilename,
    storedFilename,
    storagePath,
    mimeType: checkRes.detectedMime,
    detectedFormat: checkRes.detectedFormat,
    byteSize: checkRes.byteSize,
    sha256Checksum: checkRes.sha256,
    issuedBy: issuedBy || null,
    expiresAt: expiresClean,
    notes: notes || null,
    rejectionReason: null,
    uploadedBy: actorEmail,
    uploadedByRole: actorRole,
    verifiedBy: normStatus === 'VERIFIED' ? actorEmail : null,
    verifiedAt: normStatus === 'VERIFIED' ? nowIso : null,
    replacedByDocId: null,
    metadata: { hasBinaryFile: true, previousVersionCount: maxVer },
    createdAt: nowIso,
    updatedAt: nowIso
  };

  db.employee_documents.push(record);
  writeLocalDb(db);
  await syncEmployeeLegacyDocField(ctx, employeeId, categoryCode, normStatus);
  return formatDocumentRow(record);
}

async function updateDocumentStatus(ctx, docUid, {
  status,
  rejectionReason = null,
  notes = undefined,
  expiresAt = undefined,
  actorEmail = 'system'
} = {}) {
  const normStatus = normalizeDocumentStatus(status, null);
  if (!normStatus) {
    throw Object.assign(
      new Error(`Invalid document status '${status}'. Allowed: ${ALLOWED_DOCUMENT_STATUSES.join(', ')}`),
      { statusCode: 400 }
    );
  }

  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const isReviewTerminal = ['VERIFIED', 'REJECTED'].includes(normStatus);
  const nowIso = new Date().toISOString();
  const expiresClean = expiresAt === undefined
    ? undefined
    : (expiresAt && /^\d{4}-\d{2}-\d{2}/.test(String(expiresAt)) ? String(expiresAt).slice(0, 10) : null);

  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const sets = ['status = $2', 'updated_at = NOW()'];
    const vals = [docUid, normStatus];
    if (isReviewTerminal) {
      vals.push(actorEmail);
      sets.push(`verified_by = $${vals.length}`, 'verified_at = NOW()');
    }
    if (rejectionReason !== undefined && rejectionReason !== null) {
      vals.push(String(rejectionReason).slice(0, 500));
      sets.push(`rejection_reason = $${vals.length}`);
    } else if (normStatus === 'VERIFIED') {
      sets.push('rejection_reason = NULL');
    }
    if (notes !== undefined) {
      vals.push(notes ? String(notes).slice(0, 500) : null);
      sets.push(`notes = $${vals.length}`);
    }
    if (expiresClean !== undefined) {
      vals.push(expiresClean);
      sets.push(`expires_at = $${vals.length}`);
    }

    const r = await pool.query(
      `UPDATE employee_documents SET ${sets.join(', ')} WHERE doc_uid = $1 RETURNING *`,
      vals
    );
    if (r.rows.length === 0) return null;
    const updated = formatDocumentRow(r.rows[0]);
    if (updated.isCurrent) {
      await syncEmployeeLegacyDocField(ctx, updated.employeeId, updated.categoryCode, updated.status);
    }
    return updated;
  }

  const db = readLocalDb();
  const idx = (db.employee_documents || []).findIndex((d) => d.docUid === docUid);
  if (idx === -1) return null;
  const row = db.employee_documents[idx];
  row.status = normStatus;
  row.updatedAt = nowIso;
  if (isReviewTerminal) {
    row.verifiedBy = actorEmail;
    row.verifiedAt = nowIso;
  }
  if (rejectionReason !== undefined && rejectionReason !== null) {
    row.rejectionReason = String(rejectionReason).slice(0, 500);
  } else if (normStatus === 'VERIFIED') {
    row.rejectionReason = null;
  }
  if (notes !== undefined) row.notes = notes ? String(notes).slice(0, 500) : null;
  if (expiresClean !== undefined) row.expiresAt = expiresClean;

  writeLocalDb(db);
  if (row.isCurrent) {
    await syncEmployeeLegacyDocField(ctx, row.employeeId, row.categoryCode, row.status);
  }
  return formatDocumentRow(row);
}

async function setCategoryDocumentStatus(ctx, employeeId, categoryCode, {
  status,
  rejectionReason = null,
  notes = undefined,
  expiresAt = undefined,
  actorEmail = 'system',
  actorRole = 'ADMIN'
} = {}) {
  const docs = await listEmployeeDocuments(ctx, employeeId, { includeHistory: false, categoryCode });
  if (docs.length > 0) {
    return updateDocumentStatus(ctx, docs[0].docUid, {
      status,
      rejectionReason,
      notes,
      expiresAt,
      actorEmail
    });
  }

  const normStatus = normalizeDocumentStatus(status, null);
  if (!normStatus) {
    throw Object.assign(new Error(`Invalid document status '${status}'.`), { statusCode: 400 });
  }
  const catSpec = await getCategorySpec(ctx, categoryCode);
  if (!catSpec) {
    throw Object.assign(new Error(`Unknown document category '${categoryCode}'.`), { statusCode: 400 });
  }

  const docUid = generateDocUid();
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const expiresClean = expiresAt && /^\d{4}-\d{2}-\d{2}/.test(String(expiresAt)) ? String(expiresAt).slice(0, 10) : null;
  const nowIso = new Date().toISOString();
  const isTerminal = ['VERIFIED', 'REJECTED'].includes(normStatus);

  if (usePostgres && pool && (await hasDocsTables(pool))) {
    const empCheck = await pool.query('SELECT id FROM employees WHERE id = $1', [employeeId]);
    if (empCheck.rows.length === 0) return null;

    const maxRes = await pool.query(
      'SELECT COALESCE(MAX(version_number), 0)::int AS mx FROM employee_documents WHERE employee_id = $1 AND category_code = $2',
      [employeeId, categoryCode]
    );
    const nextVer = (maxRes.rows[0]?.mx || 0) + 1;
    const r = await pool.query(
      `INSERT INTO employee_documents (
        doc_uid, employee_id, category_code, version_number, is_current, status,
        expires_at, notes, rejection_reason, uploaded_by, uploaded_by_role, verified_by, verified_at, metadata
      ) VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [
        docUid, employeeId, categoryCode, nextVer, normStatus,
        expiresClean, notes || null, rejectionReason || null,
        actorEmail, actorRole,
        isTerminal ? actorEmail : null, isTerminal ? nowIso : null,
        JSON.stringify({ hasBinaryFile: false, metadataOnly: true })
      ]
    );
    await syncEmployeeLegacyDocField(ctx, employeeId, categoryCode, normStatus);
    return formatDocumentRow(r.rows[0]);
  }

  const db = readLocalDb();
  if (!(db.employees || []).some((e) => e.id === employeeId)) return null;
  if (!Array.isArray(db.employee_documents)) db.employee_documents = [];
  const nextId = db.employee_documents.reduce((mx, d) => Math.max(mx, Number(d.id || 0)), 0) + 1;
  const row = {
    id: nextId,
    docUid,
    employeeId,
    categoryCode,
    versionNumber: 1,
    isCurrent: true,
    status: normStatus,
    originalFilename: null,
    storedFilename: null,
    storagePath: null,
    mimeType: null,
    detectedFormat: null,
    byteSize: 0,
    sha256Checksum: null,
    issuedBy: null,
    expiresAt: expiresClean,
    notes: notes || null,
    rejectionReason: rejectionReason || null,
    uploadedBy: actorEmail,
    uploadedByRole: actorRole,
    verifiedBy: isTerminal ? actorEmail : null,
    verifiedAt: isTerminal ? nowIso : null,
    replacedByDocId: null,
    metadata: { hasBinaryFile: false, metadataOnly: true },
    createdAt: nowIso,
    updatedAt: nowIso
  };
  db.employee_documents.push(row);
  writeLocalDb(db);
  await syncEmployeeLegacyDocField(ctx, employeeId, categoryCode, normStatus);
  return formatDocumentRow(row);
}

function resolvePrivateDocumentFile(docRecord) {
  if (!docRecord || !docRecord.storagePath) {
    return { exists: false, reason: 'NO_BINARY_FILE_ATTACHED' };
  }
  const docsRoot = path.resolve(resolveDocumentsDir());
  const resolved = path.resolve(docRecord.storagePath);
  if (!resolved.startsWith(docsRoot + path.sep) && resolved !== docsRoot) {
    return { exists: false, reason: 'INVALID_STORAGE_CONTAINMENT', securityViolation: true };
  }
  if (!fs.existsSync(resolved)) {
    return { exists: false, reason: 'FILE_MISSING_ON_DISK' };
  }
  return {
    exists: true,
    filePath: resolved,
    mimeType: docRecord.mimeType || 'application/octet-stream',
    originalFilename: docRecord.originalFilename || `${docRecord.docUid || 'document'}.bin`,
    sha256Checksum: docRecord.sha256Checksum || null
  };
}

module.exports = {
  ALLOWED_DOCUMENT_STATUSES,
  DEFAULT_DOCUMENT_CATEGORIES,
  resolveDocumentsDir,
  normalizeDocumentStatus,
  validateDocumentFileBuffer,
  createSignedDownloadToken,
  verifySignedDownloadToken,
  parseUploadPayload,
  listDocumentCategories,
  listEmployeeDocuments,
  getDocumentByUid,
  uploadEmployeeDocument,
  updateDocumentStatus,
  setCategoryDocumentStatus,
  resolvePrivateDocumentFile
};
