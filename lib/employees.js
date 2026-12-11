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
      merged.photo = incomingDocs.photo;
    }

    if (explicitDeleteSig || incomingDocs.signature === null || incomingDocs.signature === '') {
      merged.signature = '';
    } else if (typeof incomingDocs.signature === 'string' && incomingDocs.signature.trim() !== '') {
      merged.signature = incomingDocs.signature;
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
  const workLocation = pickFirstNonEmpty(input.workLocation, input.postingLocation, base.workLocation);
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
  archiveEmployeeRecord
};
