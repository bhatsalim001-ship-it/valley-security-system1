const crypto = require('crypto');
const security = require('./security');

const STATUS_DEFINITIONS = {
  active: { status: 'Active', canonicalStatus: 'ACTIVE', isArchived: false },
  pending: { status: 'Pending', canonicalStatus: 'PENDING', isArchived: false },
  'pending verification': { status: 'Pending Verification', canonicalStatus: 'PENDING', isArchived: false },
  'documents incomplete': { status: 'Documents Incomplete', canonicalStatus: 'DOCUMENTS_INCOMPLETE', isArchived: false },
  rejected: { status: 'Rejected', canonicalStatus: 'REJECTED', isArchived: false },
  suspended: { status: 'Suspended', canonicalStatus: 'SUSPENDED', isArchived: false },
  fired: { status: 'Fired', canonicalStatus: 'TERMINATED', isArchived: false },
  terminated: { status: 'Terminated', canonicalStatus: 'TERMINATED', isArchived: false },
  left: { status: 'Left', canonicalStatus: 'INACTIVE', isArchived: false },
  inactive: { status: 'Inactive', canonicalStatus: 'INACTIVE', isArchived: false },
  archived: { status: 'Inactive', canonicalStatus: 'INACTIVE', isArchived: true },
  'on leave': { status: 'On Leave', canonicalStatus: 'ON_LEAVE', isArchived: false },
  transferred: { status: 'Transferred', canonicalStatus: 'TRANSFERRED', isArchived: false }
};

const ALLOWED_EMPLOYEE_STATUSES = [
  'Active',
  'Pending',
  'Rejected',
  'Suspended',
  'Fired',
  'Left',
  'Inactive',
  'On Leave',
  'Terminated',
  'Transferred',
  'Pending Verification',
  'Documents Incomplete',
  'Archived'
];

// Monotonic per-process floor for offline/local-JSON mode concurrent ID allocation
let localAllocationFloor = 1000;

function pickFirstNonEmpty(...candidates) {
  for (const c of candidates) {
    if (c === undefined || c === null) continue;
    if (typeof c === 'string') {
      const trimmed = c.trim();
      if (trimmed !== '') return trimmed;
    } else if (typeof c === 'number' && !Number.isNaN(c)) {
      return String(c);
    }
  }
  return '';
}

function normalizeMobileDigits(val) {
  const digits = String(val || '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function normalizeAadhaarDigits(val) {
  const digits = String(val || '').replace(/\D+/g, '');
  return digits.length === 12 ? digits : digits;
}

function normalizeNameForMatch(val) {
  return String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeEmployeeStatus(rawStatus, fallbackStatus = 'Active') {
  const value = rawStatus === undefined || rawStatus === null || String(rawStatus).trim() === ''
    ? fallbackStatus
    : String(rawStatus).trim();
  const def = STATUS_DEFINITIONS[value.toLowerCase()];
  if (!def) {
    return {
      valid: false,
      error: `Invalid employee status: ${value}`
    };
  }
  return {
    valid: true,
    status: def.status,
    canonicalStatus: def.canonicalStatus,
    isArchived: def.isArchived
  };
}

function mergeEmployeeDocuments(existingDocs, incomingDocs, rootPayload = {}) {
  const merged = { ...(existingDocs && typeof existingDocs === 'object' ? existingDocs : {}) };
  const hasIncomingDocs = incomingDocs && typeof incomingDocs === 'object';
  const explicitDeletePhoto = rootPayload.deletePhoto === true || (hasIncomingDocs && incomingDocs.deletePhoto === true);
  const explicitDeleteSig = rootPayload.deleteSignature === true || (hasIncomingDocs && incomingDocs.deleteSignature === true);

  if (hasIncomingDocs) {
    for (const [k, v] of Object.entries(incomingDocs)) {
      if (k === 'photo' || k === 'signature' || k === 'deletePhoto' || k === 'deleteSignature') {
        continue;
      }
      if (v !== undefined) {
        merged[k] = v;
      }
    }

    if (explicitDeletePhoto || incomingDocs.photo === null || incomingDocs.photo === '') {
      merged.photo = '';
    } else if (typeof incomingDocs.photo === 'string' && incomingDocs.photo.trim() !== '') {
      const pVal = incomingDocs.photo.trim();
      merged.photo = pVal.startsWith('/api/') ? pVal.split('?')[0] : pVal;
    }

    if (explicitDeleteSig || incomingDocs.signature === null || incomingDocs.signature === '') {
      merged.signature = '';
    } else if (typeof incomingDocs.signature === 'string' && incomingDocs.signature.trim() !== '') {
      const sVal = incomingDocs.signature.trim();
      merged.signature = sVal.startsWith('/api/') ? sVal.split('?')[0] : sVal;
    }
  } else {
    if (explicitDeletePhoto) merged.photo = '';
    if (explicitDeleteSig) merged.signature = '';
  }

  return merged;
}

function normalizeEmployeePayload(raw = {}, existing = null) {
  const input = raw && typeof raw === 'object' ? { ...raw } : {};
  const base = existing && typeof existing === 'object' ? { ...existing } : {};

  const statusCheck = normalizeEmployeeStatus(
    input.status !== undefined ? input.status : (base.status || 'Active'),
    base.status || 'Active'
  );
  if (!statusCheck.valid) {
    const err = new Error(statusCheck.error);
    err.statusCode = 400;
    throw err;
  }

  const empId = pickFirstNonEmpty(input.id, input.employeeId, base.id);
  const fullName = pickFirstNonEmpty(input.fullName, input.name, input.employeeName, base.fullName, base.name);
  const fatherName = pickFirstNonEmpty(input.fatherOrGuardianName, input.fatherName, input.guardianName, base.fatherOrGuardianName, base.fatherName);
  const mobile = pickFirstNonEmpty(input.mobile, input.phone, input.contactNo, base.mobile, base.phone);
  const mobileNormalized = normalizeMobileDigits(mobile);

  const aadhaarRaw = pickFirstNonEmpty(input.aadhaarNo, input.aadhaarNumber, input.aadharNo, base.aadhaarNo);
  const aadhaarNo = aadhaarRaw ? (normalizeAadhaarDigits(aadhaarRaw) || aadhaarRaw) : '';
  const joiningDate = pickFirstNonEmpty(input.joiningDate, input.joinDate, input.dateOfJoining, base.joiningDate);
  const uanNo = pickFirstNonEmpty(input.uanNo, input.uanNumber, input.uan, base.uanNo);
  const esicNo = pickFirstNonEmpty(input.esicNo, input.esicNumber, input.esic, input.ipno, base.esicNo);
  const salaryMonth = pickFirstNonEmpty(input.salaryMonth, input.salary, base.salaryMonth);

  const bankDetailsObj = (input.bankDetails && typeof input.bankDetails === 'object')
    ? input.bankDetails
    : ((base.bankDetails && typeof base.bankDetails === 'object') ? base.bankDetails : null);

  const bankAccount = pickFirstNonEmpty(
    input.bankAccount,
    bankDetailsObj?.accountNumber,
    bankDetailsObj?.accountNo,
    base.bankAccount
  );
  const bankName = pickFirstNonEmpty(
    input.bankName,
    bankDetailsObj?.bankName,
    base.bankName
  );
  const ifscCode = pickFirstNonEmpty(
    input.ifscCode,
    bankDetailsObj?.ifscCode,
    bankDetailsObj?.ifsc,
    base.ifscCode
  );

  const dob = pickFirstNonEmpty(input.dob, input.dateOfBirth, base.dob);
  const workLocation = pickFirstNonEmpty(input.workLocation, input.postingLocation, base.workLocation, base.clientLocation);
  const permanentAddress = pickFirstNonEmpty(input.permanentAddress, input.address, base.permanentAddress, base.address);
  const currentAddress = pickFirstNonEmpty(input.currentAddress, input.address, base.currentAddress, permanentAddress);

  const isArchived = input.isArchived !== undefined
    ? Boolean(input.isArchived)
    : (statusCheck.isArchived || Boolean(base.isArchived));

  const verificationStatus = pickFirstNonEmpty(
    input.verificationStatus,
    base.verificationStatus,
    statusCheck.canonicalStatus === 'ACTIVE' ? 'VERIFIED' : (statusCheck.canonicalStatus === 'REJECTED' ? 'REJECTED' : 'PENDING')
  );

  const mergedDocs = mergeEmployeeDocuments(base.documents, input.documents, input);
  if (!existing) {
    if (!mergedDocs.aadhaar) mergedDocs.aadhaar = 'Pending Verification';
    if (!mergedDocs.pan) mergedDocs.pan = 'Pending Verification';
    if (!mergedDocs.policeVerification) mergedDocs.policeVerification = 'Pending Verification';
  }

  const merged = {
    ...base,
    ...input,
    ...(empId ? { id: empId, employeeCode: empId } : {}),
    ...(fullName ? { name: fullName, fullName } : {}),
    ...(fatherName ? { fatherName, fatherOrGuardianName: fatherName } : {}),
    ...(mobile ? { mobile } : {}),
    ...(mobileNormalized ? { mobileNormalized } : {}),
    ...(aadhaarNo ? { aadhaarNo } : {}),
    ...(joiningDate ? { joiningDate } : {}),
    ...(uanNo ? { uanNo } : {}),
    ...(esicNo ? { esicNo } : {}),
    ...(salaryMonth ? { salaryMonth } : {}),
    ...(bankAccount ? { bankAccount } : {}),
    ...(bankName ? { bankName } : {}),
    ...(ifscCode ? { ifscCode: ifscCode.toUpperCase() } : {}),
    ...(dob ? { dob } : {}),
    ...(workLocation ? { workLocation } : {}),
    ...(permanentAddress ? { permanentAddress } : {}),
    ...(currentAddress ? { currentAddress } : {}),
    status: statusCheck.status,
    canonicalStatus: statusCheck.canonicalStatus,
    verificationStatus,
    isArchived,
    ...(isArchived && !base.archivedAt ? { archivedAt: new Date().toISOString() } : {}),
    documents: mergedDocs
  };

  delete merged.deletePhoto;
  delete merged.deleteSignature;

  return merged;
}

async function allocateNextEmployeeCode({ usePostgres, pool, readLocalDb, writeLocalDb }) {
  if (usePostgres && pool) {
    try {
      const seqRes = await pool.query("SELECT nextval('employee_code_seq')::bigint AS seq_num");
      const nextNum = parseInt(seqRes.rows[0].seq_num, 10);
      return `VSA-${nextNum}`;
    } catch (err) {
      // Auto-bootstrap sequence cleanly if schema was initialized on an ephemeral Postgres DB without migration 001 yet
      if (err.code === '42P01' || /employee_code_seq/i.test(err.message)) {
        await pool.query('CREATE SEQUENCE IF NOT EXISTS employee_code_seq START WITH 1001');
        const maxRes = await pool.query(`
          SELECT GREATEST(
            1000,
            COALESCE(MAX(NULLIF(regexp_replace(id_val, '[^0-9]', '', 'g'), '')::bigint), 1000)
          )::bigint AS max_num
          FROM (
            SELECT id AS id_val FROM employees
            UNION ALL
            SELECT employee_id AS id_val FROM employee_photos
          ) s
        `);
        const floorNum = parseInt(maxRes.rows[0].max_num, 10) || 1000;
        await pool.query("SELECT setval('employee_code_seq', $1, true)", [floorNum]);
        const seqRes = await pool.query("SELECT nextval('employee_code_seq')::bigint AS seq_num");
        return `VSA-${parseInt(seqRes.rows[0].seq_num, 10)}`;
      }
      throw err;
    }
  }

  // Synchronous critical section in Node event loop -> zero race under concurrent requests
  const db = readLocalDb();
  let maxNum = localAllocationFloor;
  for (const e of (db.employees || [])) {
    const n = parseInt(String(e?.id || '').replace(/\D+/g, ''), 10);
    if (!Number.isNaN(n) && n > maxNum) maxNum = n;
  }
  const metaSeq = parseInt(db.meta?.lastEmployeeCodeSeq || 0, 10);
  if (!Number.isNaN(metaSeq) && metaSeq > maxNum) {
    maxNum = metaSeq;
  }
  const nextNum = maxNum + 1;
  localAllocationFloor = nextNum;
  if (!db.meta || typeof db.meta !== 'object') db.meta = {};
  db.meta.lastEmployeeCodeSeq = nextNum;
  writeLocalDb(db);
  return `VSA-${nextNum}`;
}

function evaluateDuplicateMatches(candidate, records, excludeId = null) {
  const code = String(candidate.id || candidate.employeeCode || '').trim().toUpperCase();
  const mob = normalizeMobileDigits(candidate.mobile || candidate.mobileNormalized);
  const aadhaar = normalizeAadhaarDigits(candidate.aadhaarNo);
  const fullNameNorm = normalizeNameForMatch(candidate.fullName || candidate.name);
  const dob = String(candidate.dob || '').trim();

  const matchesById = new Map();

  for (const rec of records) {
    if (!rec || !rec.id) continue;
    if (excludeId && rec.id === excludeId) continue;

    const signals = [];
    const recCode = String(rec.id || rec.employeeCode || '').trim().toUpperCase();
    const recMob = normalizeMobileDigits(rec.mobile || rec.mobileNormalized);
    const recAadhaar = normalizeAadhaarDigits(rec.aadhaarNo || rec.aadhaarNumber || rec.aadharNo);
    const recNameNorm = normalizeNameForMatch(rec.fullName || rec.name);
    const recDob = String(rec.dob || '').trim();

    if (code && recCode && code === recCode) signals.push('EMPLOYEE_CODE');
    if (aadhaar && aadhaar.length === 12 && recAadhaar === aadhaar) signals.push('AADHAAR');
    if (mob && mob.length === 10 && recMob === mob) signals.push('MOBILE');
    if (fullNameNorm && dob && recNameNorm === fullNameNorm && recDob === dob) signals.push('FULL_NAME_DOB');

    if (signals.length > 0) {
      matchesById.set(rec.id, signals);
    }
  }

  const matchedEmployeeIds = Array.from(matchesById.keys());
  const signalTypes = Array.from(new Set(Array.from(matchesById.values()).flat()));
  const hasHighSignal = signalTypes.some(s => s === 'AADHAAR' || s === 'EMPLOYEE_CODE' || s === 'FULL_NAME_DOB') || matchedEmployeeIds.some(id => (matchesById.get(id) || []).length >= 2);
  const severity = matchedEmployeeIds.length === 0 ? 'NONE' : (hasHighSignal ? 'HIGH' : 'MEDIUM');

  return {
    duplicateFlag: matchedEmployeeIds.length > 0,
    duplicateMatchIds: matchedEmployeeIds,
    signalTypes,
    severity,
    matches: Object.fromEntries(matchesById)
  };
}

async function detectEmployeeDuplicates(ctx, candidate, options = {}) {
  const { usePostgres, pool, readLocalDb } = ctx;
  const { excludeId = null, persistFlag = true, client = null } = options;

  let result;
  if (usePostgres && pool) {
    const dbConn = client || pool;
    const mob = normalizeMobileDigits(candidate.mobile || candidate.mobileNormalized);
    const aadhaar = normalizeAadhaarDigits(candidate.aadhaarNo);
    const nameNorm = normalizeNameForMatch(candidate.fullName || candidate.name);
    const dob = String(candidate.dob || '').trim();
    const code = String(candidate.id || candidate.employeeCode || '').trim();

    const qRes = await dbConn.query(
      `SELECT id, data
       FROM employees
       WHERE ($1::text = '' OR id <> $1)
         AND (
           ($2::text <> '' AND UPPER(id) = UPPER($2))
           OR ($3::text <> '' AND COALESCE(mobile_normalized, right(regexp_replace(COALESCE(data->>'mobile',''), '[^0-9]', '', 'g'), 10)) = $3)
           OR ($4::text <> '' AND regexp_replace(COALESCE(data->>'aadhaarNo', data->>'aadhaarNumber', data->>'aadharNo', ''), '[^0-9]', '', 'g') = $4)
           OR ($5::text <> '' AND $6::text <> '' AND LOWER(BTRIM(COALESCE(full_name, data->>'fullName', data->>'name', ''))) = $5 AND COALESCE(date_of_birth, data->>'dob', '') = $6)
         )`,
      [excludeId || '', code, mob.length === 10 ? mob : '', aadhaar.length === 12 ? aadhaar : '', nameNorm, dob]
    );

    const recs = qRes.rows.map(r => (typeof r.data === 'string' ? JSON.parse(r.data) : r.data));
    result = evaluateDuplicateMatches(candidate, recs, excludeId);

    if (persistFlag && candidate.id && result.duplicateFlag) {
      const existingFlag = await dbConn.query(
        `SELECT id FROM duplicate_review_flags WHERE employee_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1`,
        [candidate.id]
      );
      if (existingFlag.rows.length > 0) {
        await dbConn.query(
          `UPDATE duplicate_review_flags
           SET matched_employee_ids = $1::jsonb,
               signal_types = $2::jsonb,
               severity = $3,
               details = $4::jsonb,
               updated_at = NOW()
           WHERE id = $5`,
          [
            JSON.stringify(result.duplicateMatchIds),
            JSON.stringify(result.signalTypes),
            result.severity,
            JSON.stringify({ matches: result.matches }),
            existingFlag.rows[0].id
          ]
        );
      } else {
        await dbConn.query(
          `INSERT INTO duplicate_review_flags (employee_id, matched_employee_ids, signal_types, severity, details, status)
           VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, 'OPEN')`,
          [
            candidate.id,
            JSON.stringify(result.duplicateMatchIds),
            JSON.stringify(result.signalTypes),
            result.severity,
            JSON.stringify({ matches: result.matches })
          ]
        );
      }
    }
  } else {
    const db = readLocalDb();
    result = evaluateDuplicateMatches(candidate, db.employees || [], excludeId);
    if (persistFlag && candidate.id && result.duplicateFlag) {
      if (!Array.isArray(db.duplicate_review_flags)) db.duplicate_review_flags = [];
      const openFlag = db.duplicate_review_flags.find(f => f.employeeId === candidate.id && f.status === 'OPEN');
      const nowIso = new Date().toISOString();
      if (openFlag) {
        openFlag.matchedEmployeeIds = result.duplicateMatchIds;
        openFlag.signalTypes = result.signalTypes;
        openFlag.severity = result.severity;
        openFlag.details = { matches: result.matches };
        openFlag.updatedAt = nowIso;
      } else {
        const nextId = (db.duplicate_review_flags.reduce((m, r) => Math.max(m, r.id || 0), 0)) + 1;
        db.duplicate_review_flags.unshift({
          id: nextId,
          employeeId: candidate.id,
          matchedEmployeeIds: result.duplicateMatchIds,
          signalTypes: result.signalTypes,
          severity: result.severity,
          details: { matches: result.matches },
          status: 'OPEN',
          resolvedBy: null,
          resolutionNote: null,
          resolvedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }
      ctx.writeLocalDb(db);
    }
  }

  return result;
}

function computeChangedFields(previousEmp, nextEmp) {
  if (!previousEmp || typeof previousEmp !== 'object') return Object.keys(nextEmp || {});
  const keys = new Set([...Object.keys(previousEmp), ...Object.keys(nextEmp || {})]);
  const changed = [];
  for (const k of keys) {
    if (k === 'updatedAt' || k === 'createdAt') continue;
    if (k === 'documents') {
      if (JSON.stringify(previousEmp.documents || {}) !== JSON.stringify(nextEmp.documents || {})) {
        changed.push('documents');
      }
      continue;
    }
    if (JSON.stringify(previousEmp[k]) !== JSON.stringify(nextEmp[k])) {
      changed.push(k);
    }
  }
  return changed;
}

async function persistEmployeeNormalizedData(ctx, empData, options = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const {
    previousEmp = null,
    action = 'CREATE',
    actorEmail = 'system',
    actorRole = 'SYSTEM',
    sourceEndpoint = 'api',
    reason = null,
    client = null
  } = options;

  const changedFields = computeChangedFields(previousEmp, empData);
  const redactedBefore = previousEmp ? security.redactForLog(previousEmp) : null;
  const redactedAfter = security.redactForLog(empData);
  const statusChanged = !previousEmp ||
    previousEmp.status !== empData.status ||
    Boolean(previousEmp.isArchived) !== Boolean(empData.isArchived);

  if (usePostgres && pool) {
    const dbConn = client || pool;
    const isArchiveAction = Boolean(empData.isArchived);
    await dbConn.query(
      `UPDATE employees
       SET employee_code = $2,
           full_name = $3,
           father_or_guardian_name = $4,
           date_of_birth = $5,
           gender = $6,
           blood_group = $7,
           designation = $8,
           department = $9,
           manpower_type = $10,
           mobile_normalized = $11,
           joining_date = $12,
           work_location = $13,
           assigned_office = $14,
           deployment_project_id = $15,
           status = $16,
           canonical_status = $17,
           verification_status = $18,
           is_archived = $19,
           archived_at = COALESCE($20::timestamp, archived_at),
           duplicate_flag = $21,
           duplicate_match_ids = $22::jsonb,
           secure_token = COALESCE(NULLIF($23, ''), secure_token),
           created_by = COALESCE(created_by, $24),
           updated_by = $24,
           record_version = CASE WHEN $25 = 'CREATE' THEN COALESCE(record_version, 1) ELSE COALESCE(record_version, 1) + 1 END
       WHERE id = $1`,
      [
        empData.id,
        empData.employeeCode || empData.id,
        empData.fullName || empData.name || null,
        empData.fatherOrGuardianName || empData.fatherName || null,
        empData.dob || null,
        empData.gender || null,
        empData.bloodGroup || null,
        empData.designation || null,
        empData.department || null,
        empData.manpowerType || null,
        normalizeMobileDigits(empData.mobile) || null,
        empData.joiningDate || null,
        empData.workLocation || null,
        empData.assignedOffice || null,
        empData.deployment_project_id || empData.deploymentProjectId || null,
        empData.status || 'Active',
        empData.canonicalStatus || 'ACTIVE',
        empData.verificationStatus || 'PENDING',
        isArchiveAction,
        isArchiveAction && empData.archivedAt ? empData.archivedAt : null,
        Boolean(empData.duplicateFlag),
        JSON.stringify(Array.isArray(empData.duplicateMatchIds) ? empData.duplicateMatchIds : []),
        empData.secureToken || '',
        actorEmail || 'system',
        action
      ]
    );

    // Sync permanent & current addresses idempotently
    if (empData.permanentAddress) {
      await dbConn.query(
        `INSERT INTO employee_addresses (employee_id, address_type, address_line, pincode, updated_at)
         VALUES ($1, 'permanent', $2, $3, NOW())
         ON CONFLICT (employee_id, address_type)
         DO UPDATE SET address_line = EXCLUDED.address_line, pincode = COALESCE(EXCLUDED.pincode, employee_addresses.pincode), updated_at = NOW()`,
        [empData.id, empData.permanentAddress, empData.pincode || null]
      );
    }
    if (empData.currentAddress) {
      await dbConn.query(
        `INSERT INTO employee_addresses (employee_id, address_type, address_line, pincode, updated_at)
         VALUES ($1, 'current', $2, $3, NOW())
         ON CONFLICT (employee_id, address_type)
         DO UPDATE SET address_line = EXCLUDED.address_line, pincode = COALESCE(EXCLUDED.pincode, employee_addresses.pincode), updated_at = NOW()`,
        [empData.id, empData.currentAddress, empData.pincode || null]
      );
    }

    // Upsert active assignment cleanly without duplicate active rows
    const curAssign = await dbConn.query(
      `SELECT id FROM employee_assignments WHERE employee_id = $1 AND is_current = TRUE ORDER BY id DESC LIMIT 1`,
      [empData.id]
    );
    if (curAssign.rows.length > 0) {
      await dbConn.query(
        `UPDATE employee_assignments
         SET department = $2, designation = $3, manpower_type = $4, client_name = $5,
             work_location = $6, assigned_office = $7, deployment_project_id = $8,
             effective_from = COALESCE($9, effective_from), updated_at = NOW()
         WHERE id = $1`,
        [
          curAssign.rows[0].id,
          empData.department || null,
          empData.designation || null,
          empData.manpowerType || null,
          empData.clientName || null,
          empData.workLocation || null,
          empData.assignedOffice || null,
          empData.deployment_project_id || empData.deploymentProjectId || null,
          empData.joiningDate || null
        ]
      );
    } else {
      await dbConn.query(
        `INSERT INTO employee_assignments (
           employee_id, department, designation, manpower_type, client_name,
           work_location, assigned_office, deployment_project_id, effective_from, is_current
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
        [
          empData.id,
          empData.department || null,
          empData.designation || null,
          empData.manpowerType || null,
          empData.clientName || null,
          empData.workLocation || null,
          empData.assignedOffice || null,
          empData.deployment_project_id || empData.deploymentProjectId || null,
          empData.joiningDate || null
        ]
      );
    }

    if (statusChanged) {
      await dbConn.query(
        `INSERT INTO employee_status_history (
           employee_id, from_status, to_status, canonical_status, reason, changed_by, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          empData.id,
          previousEmp?.status || null,
          empData.status || 'Active',
          empData.canonicalStatus || 'ACTIVE',
          reason || action,
          actorEmail || 'system',
          JSON.stringify({ sourceEndpoint, isArchived: Boolean(empData.isArchived) })
        ]
      );
    }

    await dbConn.query(
      `INSERT INTO employee_audit_logs (
         employee_id, action, changed_by, actor_role, changed_fields, before_snapshot, after_snapshot, source_endpoint
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8)`,
      [
        empData.id,
        action,
        actorEmail || 'system',
        actorRole || 'SYSTEM',
        JSON.stringify(changedFields),
        redactedBefore ? JSON.stringify(redactedBefore) : null,
        JSON.stringify(redactedAfter),
        sourceEndpoint
      ]
    );
    return;
  }

  // Local JSON persistence parity
  const db = readLocalDb();
  if (!Array.isArray(db.employee_status_history)) db.employee_status_history = [];
  if (!Array.isArray(db.employee_audit_logs)) db.employee_audit_logs = [];

  if (statusChanged) {
    db.employee_status_history.unshift({
      id: (db.employee_status_history[0]?.id || 0) + 1,
      employeeId: empData.id,
      fromStatus: previousEmp?.status || null,
      toStatus: empData.status || 'Active',
      canonicalStatus: empData.canonicalStatus || 'ACTIVE',
      reason: reason || action,
      changedBy: actorEmail || 'system',
      changedAt: new Date().toISOString()
    });
    if (db.employee_status_history.length > 5000) db.employee_status_history.length = 5000;
  }

  db.employee_audit_logs.unshift({
    id: (db.employee_audit_logs[0]?.id || 0) + 1,
    employeeId: empData.id,
    action,
    changedBy: actorEmail || 'system',
    actorRole: actorRole || 'SYSTEM',
    changedFields,
    beforeSnapshot: redactedBefore,
    afterSnapshot: redactedAfter,
    sourceEndpoint,
    createdAt: new Date().toISOString()
  });
  if (db.employee_audit_logs.length > 5000) db.employee_audit_logs.length = 5000;

  writeLocalDb(db);
}

async function archiveEmployeeRecord(ctx, empId, { reason = 'ARCHIVED_BY_ADMIN', actorEmail = 'system', actorRole = 'ADMIN', req = null } = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  let existing = null;

  if (usePostgres && pool) {
    const res = await pool.query('SELECT data FROM employees WHERE id = $1', [empId]);
    if (res.rows.length > 0) {
      existing = typeof res.rows[0].data === 'string' ? JSON.parse(res.rows[0].data) : res.rows[0].data;
    }
  } else {
    const db = readLocalDb();
    existing = (db.employees || []).find(e => e.id === empId) || null;
  }

  if (!existing) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const archivedEmp = normalizeEmployeePayload(
    {
      status: 'Inactive',
      isArchived: true,
      archivedAt: nowIso,
      archiveReason: reason,
      updatedAt: nowIso
    },
    existing
  );
  archivedEmp.canonicalStatus = 'INACTIVE';

  if (usePostgres && pool) {
    await pool.query('UPDATE employees SET data = $1, updated_at = NOW() WHERE id = $2', [
      JSON.stringify(archivedEmp),
      empId
    ]);
  } else {
    const db = readLocalDb();
    const idx = (db.employees || []).findIndex(e => e.id === empId);
    if (idx !== -1) {
      db.employees[idx] = archivedEmp;
      writeLocalDb(db);
    }
  }

  await persistEmployeeNormalizedData(ctx, archivedEmp, {
    previousEmp: existing,
    action: 'ARCHIVE',
    actorEmail,
    actorRole,
    sourceEndpoint: 'POST /api/employees/:id/archive',
    reason
  });

  await security.recordAuditLog(ctx, {
    actorEmail,
    actorRole,
    action: 'EMPLOYEE_ARCHIVED',
    targetType: 'employee',
    targetId: empId,
    details: `Archived employee ${archivedEmp.name || empId} without deleting documents/history (reason=${reason}).`,
    metadata: { reason, previousStatus: existing.status || null, archivedAt: nowIso },
    req
  });

  return archivedEmp;
}

function parseFlexibleDate(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const s = String(raw).trim();
  if (!s) return null;
  const dmy = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
  if (dmy) {
    const dt = new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T00:00:00Z`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatYmdDate(raw) {
  const dt = parseFlexibleDate(raw);
  if (!dt) return '';
  return dt.toISOString().slice(0, 10);
}

function computeCardExpiryDate(emp) {
  const baseDate = parseFlexibleDate(emp?.cardIssueDate) ||
    parseFlexibleDate(emp?.joiningDate) ||
    parseFlexibleDate(emp?.createdAt) ||
    new Date();
  const validityYears = parseInt(emp?.cardValidity, 10) || 3;
  const exp = new Date(baseDate.getTime());
  exp.setFullYear(exp.getFullYear() + validityYears);
  return exp;
}

function computeCardStatus(emp, now = new Date()) {
  const exp = computeCardExpiryDate(emp);
  if (exp < now) return 'EXPIRED';
  const threshold = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  if (exp <= threshold) return 'EXPIRING_SOON';
  return 'VALID';
}

function isDocFieldVerified(val) {
  const norm = String(val || '').trim().toLowerCase();
  return norm === 'verified' || norm === 'completed' || norm === 'approved' || norm === 'uploaded';
}

function isDocumentationComplete(emp) {
  const docs = emp?.documents || {};
  return Boolean(docs.photo) && isDocFieldVerified(docs.aadhaar) && isDocFieldVerified(docs.policeVerification);
}

function matchesEmployeeFilters(emp, filters = {}) {
  const {
    search,
    department,
    designation,
    district,
    state,
    location,
    status,
    archived,
    duplicateFlag,
    docComplete,
    cardStatus,
    dateFrom,
    dateTo,
    excludePending
  } = filters;

  if (excludePending && (emp.status === 'Pending' || emp.status === 'Rejected')) {
    return false;
  }

  if (search) {
    const haystack = [
      emp.id,
      emp.fullName,
      emp.name,
      emp.fatherName,
      emp.fatherOrGuardianName,
      emp.mobile,
      emp.mobileNormalized,
      emp.department,
      emp.designation,
      emp.workLocation,
      emp.clientLocation,
      emp.district,
      emp.state
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(search)) return false;
  }

  if (department && department !== 'all') {
    if (String(emp.department || '').trim().toLowerCase() !== department) return false;
  }

  if (designation && designation !== 'all') {
    if (String(emp.designation || '').trim().toLowerCase() !== designation) return false;
  }

  if (district && district !== 'all') {
    if (String(emp.district || '').trim().toLowerCase() !== district) return false;
  }

  if (state && state !== 'all') {
    if (String(emp.state || '').trim().toLowerCase() !== state) return false;
  }

  if (location && location !== 'all') {
    const loc = String(emp.workLocation || emp.clientLocation || emp.assignedOffice || '').trim().toLowerCase();
    if (loc !== location) return false;
  }

  if (status && status !== 'all') {
    if (status === 'archived') {
      if (!emp.isArchived) return false;
    } else if (status === 'expired') {
      const cStat = computeCardStatus(emp);
      if (cStat !== 'EXPIRED' && cStat !== 'EXPIRING_SOON') return false;
    } else {
      const sMatch = String(emp.status || '').toLowerCase() === status || String(emp.canonicalStatus || '').toLowerCase() === status;
      if (!sMatch) return false;
    }
  }

  if (archived === 'true' || archived === 'false') {
    if (Boolean(emp.isArchived) !== (archived === 'true')) return false;
  }

  if (duplicateFlag === 'true' || duplicateFlag === 'false') {
    if (Boolean(emp.duplicateFlag) !== (duplicateFlag === 'true')) return false;
  }

  if (docComplete === 'complete' || docComplete === 'incomplete') {
    const complete = isDocumentationComplete(emp);
    if (docComplete === 'complete' && !complete) return false;
    if (docComplete === 'incomplete' && complete) return false;
  }

  if (cardStatus && cardStatus !== 'all') {
    const actualCardStatus = computeCardStatus(emp);
    if (cardStatus === 'expired' && actualCardStatus !== 'EXPIRED') return false;
    if (cardStatus === 'expiring' && actualCardStatus !== 'EXPIRED' && actualCardStatus !== 'EXPIRING_SOON') return false;
    if (cardStatus === 'valid' && actualCardStatus !== 'VALID') return false;
  }

  if (dateFrom || dateTo) {
    const joinYmd = formatYmdDate(emp.joiningDate || emp.createdAt);
    if (!joinYmd) return false;
    if (dateFrom && joinYmd < dateFrom) return false;
    if (dateTo && joinYmd > dateTo) return false;
  }

  return true;
}

function buildSummaryMetrics(projectedRows = [], openDuplicatesCount = 0) {
  const now = new Date();
  const alertThreshold = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  let activeCount = 0;
  let pendingCount = 0;
  let archivedCount = 0;
  let expiredOrExpiring = 0;

  const deptCounts = new Map();
  const designationsSet = new Set();
  const locationsSet = new Set();
  const districtsSet = new Set();
  const statesSet = new Set();
  const alerts = [];

  for (const emp of projectedRows) {
    const st = String(emp.status || 'Active');
    if (st === 'Active') activeCount++;
    if (st === 'Pending' || st === 'Pending Verification') pendingCount++;
    if (emp.isArchived) archivedCount++;

    if (emp.department && String(emp.department).trim()) {
      const d = String(emp.department).trim();
      deptCounts.set(d, (deptCounts.get(d) || 0) + 1);
    }
    if (emp.designation && String(emp.designation).trim()) {
      designationsSet.add(String(emp.designation).trim());
    }
    const loc = emp.workLocation || emp.clientLocation || emp.assignedOffice;
    if (loc && String(loc).trim()) locationsSet.add(String(loc).trim());
    if (emp.district && String(emp.district).trim()) districtsSet.add(String(emp.district).trim());
    if (emp.state && String(emp.state).trim()) statesSet.add(String(emp.state).trim());

    const expDate = computeCardExpiryDate(emp);
    if (st === 'Active' && expDate <= alertThreshold) {
      expiredOrExpiring++;
    }

    if (alerts.length < 15) {
      if (expDate < now && st === 'Active') {
        alerts.push({
          type: 'critical',
          title: `${emp.name || emp.id} ID Expired`,
          desc: `Badge expired on ${expDate.toLocaleDateString()}`,
          empId: emp.id,
          actionLabel: 'Renew ID'
        });
      } else if (expDate <= alertThreshold && st === 'Active') {
        alerts.push({
          type: 'warning',
          title: `${emp.name || emp.id} ID Expiring Soon`,
          desc: `Expiring on ${expDate.toLocaleDateString()}`,
          empId: emp.id,
          actionLabel: 'Renew ID'
        });
      }
      if (emp.documents && String(emp.documents.policeVerification || '').toLowerCase().includes('pending')) {
        alerts.push({
          type: 'pending',
          title: `${emp.name || emp.id} Police Record Pending`,
          desc: 'Clearance verification has not been completed.',
          empId: emp.id,
          actionLabel: 'Upload PV'
        });
      } else if (emp.documents && String(emp.documents.aadhaar || '').toLowerCase().includes('pending')) {
        alerts.push({
          type: 'pending',
          title: `${emp.name || emp.id} Aadhaar Verification Needed`,
          desc: 'Aadhaar verification status is pending.',
          empId: emp.id,
          actionLabel: 'Upload AD'
        });
      }
    }
  }

  const recentEmployees = [...projectedRows]
    .sort((a, b) => {
      const da = parseFlexibleDate(a.joiningDate)?.getTime() || 0;
      const db = parseFlexibleDate(b.joiningDate)?.getTime() || 0;
      return db - da;
    })
    .slice(0, 5)
    .map(emp => ({
      id: emp.id,
      name: emp.name || emp.fullName,
      designation: emp.designation || '',
      department: emp.department || '',
      joiningDate: emp.joiningDate || '',
      status: emp.status || 'Active',
      photoUrl: (emp.documents && emp.documents.photo)
        ? (emp.documents.photo.startsWith('/api/') && emp.secureToken ? `${emp.documents.photo}?token=${emp.secureToken}` : emp.documents.photo)
        : null
    }));

  const departmentBreakdown = Array.from(deptCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const totalEmployees = projectedRows.length;
  const activeRate = totalEmployees > 0 ? Math.round((activeCount / totalEmployees) * 100) : 0;

  return {
    totalEmployees,
    activeEmployees: activeCount,
    pendingEmployees: pendingCount,
    archivedEmployees: archivedCount,
    expiredOrExpiring,
    activeRate,
    duplicateFlagsOpen: openDuplicatesCount,
    departmentBreakdown,
    recentEmployees,
    alerts: alerts.slice(0, 5),
    filterOptions: {
      departments: Array.from(deptCounts.keys()).sort(),
      designations: Array.from(designationsSet).sort(),
      locations: Array.from(locationsSet).sort(),
      districts: Array.from(districtsSet).sort(),
      states: Array.from(statesSet).sort()
    }
  };
}

async function getEmployeeSummaryMetrics(ctx) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool) {
    const [rowsRes, dupRes] = await Promise.all([
      pool.query(`
        SELECT
          id,
          COALESCE(full_name, data->>'name', '') AS name,
          COALESCE(status, data->>'status', 'Active') AS status,
          COALESCE(is_archived, (data->>'isArchived')::boolean, FALSE) AS is_archived,
          COALESCE(department, data->>'department', '') AS department,
          COALESCE(designation, data->>'designation', '') AS designation,
          COALESCE(work_location, data->>'workLocation', data->>'clientLocation', '') AS work_location,
          COALESCE(data->>'clientLocation', '') AS client_location,
          COALESCE(assigned_office, data->>'assignedOffice', '') AS assigned_office,
          COALESCE(data->>'district', '') AS district,
          COALESCE(data->>'state', '') AS state,
          COALESCE(joining_date, data->>'joiningDate', '') AS joining_date,
          COALESCE(data->>'cardIssueDate', '') AS card_issue_date,
          COALESCE(data->>'cardValidity', '3') AS card_validity,
          COALESCE(secure_token, data->>'secureToken', '') AS secure_token,
          data->'documents'->>'photo' AS doc_photo,
          data->'documents'->>'aadhaar' AS doc_aadhaar,
          data->'documents'->>'pan' AS doc_pan,
          data->'documents'->>'policeVerification' AS doc_pv
        FROM employees
      `),
      pool.query(`SELECT COUNT(*)::int AS open_count FROM duplicate_review_flags WHERE status = 'OPEN'`)
    ]);

    const projected = rowsRes.rows.map(r => ({
      id: r.id,
      name: r.name,
      fullName: r.name,
      status: r.status,
      isArchived: Boolean(r.is_archived),
      department: r.department,
      designation: r.designation,
      workLocation: r.work_location,
      clientLocation: r.client_location,
      assignedOffice: r.assigned_office,
      district: r.district,
      state: r.state,
      joiningDate: r.joining_date,
      cardIssueDate: r.card_issue_date,
      cardValidity: r.card_validity,
      secureToken: r.secure_token,
      documents: {
        photo: r.doc_photo || '',
        aadhaar: r.doc_aadhaar || '',
        pan: r.doc_pan || '',
        policeVerification: r.doc_pv || ''
      }
    }));
    const openDups = dupRes.rows[0]?.open_count || 0;
    return buildSummaryMetrics(projected, openDups);
  }

  const db = readLocalDb();
  const emps = db.employees || [];
  const openDups = Array.isArray(db.duplicate_review_flags)
    ? db.duplicate_review_flags.filter(f => String(f.status || 'OPEN').toUpperCase() === 'OPEN').length
    : 0;
  return buildSummaryMetrics(emps, openDups);
}

async function getEmployeeFullProfile(ctx, empId, actorRole = 'VIEWER') {
  const { usePostgres, pool, readLocalDb } = ctx;
  let employee = null;
  let addresses = [];
  let assignments = [];
  let statusHistory = [];
  let cardRenewals = [];
  let auditLogs = [];
  let duplicateFlags = [];

  if (usePostgres && pool) {
    const empRes = await pool.query('SELECT data FROM employees WHERE id = $1', [empId]);
    if (empRes.rows.length === 0) return null;
    employee = typeof empRes.rows[0].data === 'string' ? JSON.parse(empRes.rows[0].data) : empRes.rows[0].data;

    const [addrRes, assignRes, histRes, renRes, audRes, dupRes] = await Promise.all([
      pool.query('SELECT address_type, address_line, village_or_city, district, state, pincode, updated_at FROM employee_addresses WHERE employee_id = $1 ORDER BY address_type', [empId]),
      pool.query('SELECT department, designation, manpower_type, client_name, work_location, assigned_office, deployment_project_id, effective_from, is_current, updated_at FROM employee_assignments WHERE employee_id = $1 ORDER BY is_current DESC, updated_at DESC', [empId]),
      pool.query('SELECT id, from_status, to_status, canonical_status, reason, changed_by, changed_at, metadata FROM employee_status_history WHERE employee_id = $1 ORDER BY changed_at DESC, id DESC LIMIT 50', [empId]),
      pool.query('SELECT id, renewal_date, validity_years, fee, notes FROM card_renewals WHERE employee_id = $1 ORDER BY renewal_date DESC, id DESC LIMIT 50', [empId]),
      pool.query('SELECT id, action, changed_by, actor_role, changed_fields, source_endpoint, created_at FROM employee_audit_logs WHERE employee_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50', [empId]),
      pool.query('SELECT id, matched_employee_ids, signal_types, severity, status, resolved_by, resolution_note, resolved_at, created_at FROM duplicate_review_flags WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 20', [empId])
    ]);

    addresses = addrRes.rows;
    assignments = assignRes.rows;
    statusHistory = histRes.rows;
    cardRenewals = renRes.rows;
    auditLogs = audRes.rows;
    duplicateFlags = dupRes.rows;
  } else {
    const db = readLocalDb();
    const found = (db.employees || []).find(e => e.id === empId);
    if (!found) return null;
    employee = JSON.parse(JSON.stringify(found));

    if (employee.permanentAddress) {
      addresses.push({ address_type: 'permanent', address_line: employee.permanentAddress, pincode: employee.pinCode || employee.pincode || '' });
    }
    if (employee.currentAddress) {
      addresses.push({ address_type: 'current', address_line: employee.currentAddress, pincode: employee.pinCode || employee.pincode || '' });
    }
    assignments.push({
      department: employee.department || null,
      designation: employee.designation || null,
      manpower_type: employee.manpowerType || null,
      client_name: employee.clientName || null,
      work_location: employee.workLocation || employee.clientLocation || null,
      assigned_office: employee.assignedOffice || null,
      deployment_project_id: employee.deployment_project_id || null,
      effective_from: employee.joiningDate || null,
      is_current: true
    });
    statusHistory = (db.employee_status_history || [])
      .filter(h => h.employeeId === empId)
      .map(h => ({
        id: h.id,
        from_status: h.fromStatus,
        to_status: h.toStatus,
        canonical_status: h.canonicalStatus,
        reason: h.reason,
        changed_by: h.changedBy,
        changed_at: h.changedAt
      }));
    cardRenewals = (db.cardRenewals || [])
      .filter(r => r.employeeId === empId)
      .map(r => ({
        id: r.id,
        renewal_date: r.renewalDate,
        validity_years: r.validityYears,
        fee: r.fee,
        notes: r.notes || ''
      }));
    auditLogs = (db.employee_audit_logs || [])
      .filter(a => a.employeeId === empId)
      .slice(0, 50)
      .map(a => ({
        id: a.id,
        action: a.action,
        changed_by: a.changedBy,
        actor_role: a.actorRole,
        changed_fields: a.changedFields || [],
        source_endpoint: a.sourceEndpoint,
        created_at: a.createdAt
      }));
    duplicateFlags = (db.duplicate_review_flags || [])
      .filter(f => f.employeeId === empId)
      .map(f => ({
        id: f.id,
        matched_employee_ids: f.matchedEmployeeIds || [],
        signal_types: f.signalTypes || [],
        severity: f.severity,
        status: f.status,
        resolved_by: f.resolvedBy,
        resolution_note: f.resolutionNote,
        resolved_at: f.resolvedAt,
        created_at: f.createdAt
      }));
  }

  const normSt = normalizeEmployeeStatus(employee.status || 'Active');
  employee.canonicalStatus = employee.canonicalStatus || (normSt.valid ? normSt.canonicalStatus : 'ACTIVE');
  employee.isArchived = employee.isArchived !== undefined ? Boolean(employee.isArchived) : (normSt.valid ? normSt.isArchived : false);
  employee.duplicateFlag = Boolean(employee.duplicateFlag);
  employee.duplicateMatchIds = Array.isArray(employee.duplicateMatchIds) ? employee.duplicateMatchIds : [];
  employee.cardStatus = computeCardStatus(employee);
  employee.cardExpiryDate = computeCardExpiryDate(employee).toISOString().slice(0, 10);
  employee.documentationComplete = isDocumentationComplete(employee);

  if (employee.documents) {
    if (employee.documents.photo && String(employee.documents.photo).startsWith('/api/')) {
      employee.documents.photo = `${employee.documents.photo.split('?')[0]}?token=${employee.secureToken || ''}`;
    }
    if (employee.documents.signature && String(employee.documents.signature).startsWith('/api/')) {
      employee.documents.signature = `${employee.documents.signature.split('?')[0]}?token=${employee.secureToken || ''}`;
    }
  }

  const maskedEmployee = security.maskEmployeeRecord(employee, actorRole, { includeFullSensitive: true });
  return {
    employee: maskedEmployee,
    addresses,
    assignments,
    statusHistory,
    cardRenewals,
    auditLogs,
    duplicateFlags
  };
}

module.exports = {
  STATUS_DEFINITIONS,
  ALLOWED_EMPLOYEE_STATUSES,
  normalizeMobileDigits,
  normalizeAadhaarDigits,
  normalizeEmployeeStatus,
  mergeEmployeeDocuments,
  normalizeEmployeePayload,
  allocateNextEmployeeCode,
  evaluateDuplicateMatches,
  detectEmployeeDuplicates,
  persistEmployeeNormalizedData,
  archiveEmployeeRecord,
  parseFlexibleDate,
  formatYmdDate,
  computeCardExpiryDate,
  computeCardStatus,
  isDocumentationComplete,
  matchesEmployeeFilters,
  getEmployeeSummaryMetrics,
  getEmployeeFullProfile
};
