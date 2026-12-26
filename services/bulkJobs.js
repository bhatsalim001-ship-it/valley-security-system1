const { diagnostic } = require('../lib/diagnostics');
/**
 * Asynchronous Bulk ID Card Operations Queue & Job Store (Phase 6: P6-02)
 * Handles non-blocking 500+ card batch jobs, progress polling, partial failure reporting,
 * and private PDF artifact storage across PostgreSQL and Local JSON test mode.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const pdfGenerator = require('./pdfGenerator');
const templatesLib = require('../lib/templates');
const employeesLib = require('../lib/employees');

const activeJobs = new Set();

async function drainJobs() {
  while (activeJobs.size) await Promise.allSettled([...activeJobs]);
}

function resolveArtifactsDir() {
  if (process.env.VSA_BULK_ARTIFACTS_DIR) {
    return path.resolve(process.env.VSA_BULK_ARTIFACTS_DIR);
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Private PDF storage is not configured.');
  if (process.env.VSA_TEST_MODE === '1') {
    return path.join(os.tmpdir(), 'vsa-test-bulk-artifacts');
  }
  return path.join(__dirname, '..', 'storage', 'bulk_artifacts');
}

// Verify the stored bytes before sending any headers. Read twice from the same
// open file so a replaced path cannot change which PDF is downloaded.
async function openVerifiedArtifact(root, filename, job) {
  if (path.dirname(filename) !== root || path.basename(filename) !== job.artifactFilename) return null;
  const file = await fs.promises.open(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let verified = false;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || (job.artifactSizeBytes != null && stat.size !== job.artifactSizeBytes)) return null;
    if (job.artifactSha256) {
      const hash = crypto.createHash('sha256');
      for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
      if (hash.digest('hex') !== job.artifactSha256) return null;
    }
    verified = true;
    return file;
  } finally {
    if (!verified) await file.close();
  }
}

function generateJobId() {
  const ts = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `JOB-${ts}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function formatJobRecord(row) {
  if (!row) return null;
  const total = Number(row.total_items ?? row.totalItems ?? 0);
  const processed = Number(row.processed_items ?? row.processedItems ?? 0);
  const succeeded = Number(row.succeeded_items ?? row.succeededItems ?? 0);
  const failed = Number(row.failed_items ?? row.failedItems ?? 0);
  const status = row.status || 'QUEUED';
  const progressPercent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : (status === 'COMPLETED' ? 100 : 0);
  const downloadable = (status === 'COMPLETED' || status === 'COMPLETED_WITH_ERRORS') && Boolean(row.artifact_path || row.artifactPath);

  return {
    id: row.id,
    jobType: row.job_type || row.jobType || 'ID_CARD_PDF_BATCH',
    status,
    progressPercent,
    createdBy: row.created_by || row.createdBy || 'system',
    createdByRole: row.created_by_role || row.createdByRole || 'ADMIN',
    templateId: row.template_id || row.templateId || null,
    templateVersionId: row.template_version_id ?? row.templateVersionId ?? null,
    outputMode: row.output_mode || row.outputMode || 'a4-sheet',
    options: row.options || {},
    totalItems: total,
    processedItems: processed,
    succeededItems: succeeded,
    failedItems: failed,
    failures: Array.isArray(row.failures) ? row.failures : [],
    artifactPath: row.artifact_path || row.artifactPath || null,
    artifactFilename: row.artifact_filename || row.artifactFilename || null,
    artifactSizeBytes: row.artifact_size_bytes !== undefined && row.artifact_size_bytes !== null
      ? Number(row.artifact_size_bytes)
      : (row.artifactSizeBytes !== undefined ? Number(row.artifactSizeBytes) : null),
    artifactSha256: row.artifact_sha256 || row.artifactSha256 || null,
    downloadable,
    downloadUrl: downloadable ? `/api/bulk-jobs/${encodeURIComponent(row.id)}/download` : null,
    errorMessage: row.error_message || row.errorMessage || null,
    startedAt: row.started_at instanceof Date ? row.started_at.toISOString() : (row.started_at || row.startedAt || null),
    completedAt: row.completed_at instanceof Date ? row.completed_at.toISOString() : (row.completed_at || row.completedAt || null),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : (row.created_at || row.createdAt || null),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at || row.updatedAt || null)
  };
}

async function hasBulkTable(pool) {
  if (!pool) return false;
  const r = await pool.query("SELECT to_regclass('bulk_operations') IS NOT NULL AS exists");
  return Boolean(r.rows[0]?.exists);
}

function normalizeBatchFilters(filters = {}) {
  const f = filters && typeof filters === 'object' ? { ...filters } : {};
  const lowerFields = ['search', 'department', 'designation', 'district', 'state', 'location', 'status', 'cardStatus'];
  for (const key of lowerFields) {
    if (f[key] !== undefined && f[key] !== null) {
      const s = String(f[key]).trim().toLowerCase();
      f[key] = s || '';
    }
  }
  return f;
}

async function resolveBatchEmployees(ctx, { employeeIds = null, filters = {} } = {}, readPhotosDb = null) {
  const { usePostgres, pool, readLocalDb } = ctx;
  const normalizedFilters = normalizeBatchFilters(filters);
  const idsList = Array.isArray(employeeIds) && employeeIds.length > 0
    ? employeeIds.map((x) => String(x || '').trim()).filter(Boolean)
    : null;

  function storedEmployee(row) {
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    if (data?.id !== row.id) return { id: row.id, _missingFromDb: true };
    const emp = { ...data };
    if (!employeesLib.activeCardColumns(row)) emp.isArchived = true;
    return emp;
  }
  let employees = [];
  if (usePostgres && pool) {
    let rows = [];
    if (idsList) {
      const empRes = await pool.query('SELECT id, data, status, canonical_status, is_archived FROM employees WHERE id = ANY($1::text[])', [idsList]);
      const byId = new Map(empRes.rows.map((r) => [r.id, storedEmployee(r)]));
      rows = idsList.map((id) => byId.get(id) || { id, _missingFromDb: true });
    } else {
      let renewedSet = null;
      if (normalizedFilters.renewedOnly) {
        try {
          const renRes = await pool.query('SELECT DISTINCT employee_id FROM card_renewals');
          renewedSet = new Set(renRes.rows.map((r) => r.employee_id));
        } catch (_) {
          renewedSet = new Set();
        }
      }
      const empRes = await pool.query('SELECT id, data, status, canonical_status, is_archived FROM employees ORDER BY id ASC');
      rows = empRes.rows
        .map(storedEmployee)
        .filter((emp) => matchesExtendedBatchFilter(emp, normalizedFilters, { renewedSet }));
    }

    const validIds = rows.filter((e) => !e._missingFromDb && e.id).map((e) => e.id);
    if (validIds.length > 0) {
      const mediaRes = await pool.query('SELECT employee_id, photo, signature FROM employee_photos WHERE employee_id = ANY($1::text[])', [validIds]);
      const mediaMap = new Map(mediaRes.rows.map((m) => [m.employee_id, m]));
      rows.forEach((emp) => {
        const m = mediaMap.get(emp.id);
        if (m) {
          if (m.photo) emp.photoDataUri = m.photo;
          if (m.signature) emp.signatureDataUri = m.signature;
        }
      });
    }
    employees = rows;
  } else {
    const db = readLocalDb();
    const all = Array.isArray(db.employees) ? db.employees : [];
    const byId = new Map(all.map((e) => [e.id, e]));
    let selected;
    if (idsList) {
      selected = idsList.map((id) => byId.get(id) || { id, _missingFromDb: true });
    } else {
      selected = all.filter((emp) => matchesExtendedBatchFilter(emp, normalizedFilters, { cardRenewals: db.cardRenewals || [] }));
    }
    const photosDb = typeof readPhotosDb === 'function' ? readPhotosDb() : {};
    employees = selected.map((emp) => {
      const copy = JSON.parse(JSON.stringify(emp));
      const m = photosDb[copy.id];
      if (m) {
        if (m.photo) copy.photoDataUri = m.photo;
        if (m.signature) copy.signatureDataUri = m.signature;
      }
      return copy;
    });
  }

  // Explicit IDs preserve order. Recheck any scope supplied by the caller
  // against current rows, so a transfer never silently exports the wrong roster.
  if (idsList && Object.keys(normalizedFilters).length) {
    const renewedSet = new Set();
    if (normalizedFilters.renewedOnly) {
      const renewals = usePostgres
        ? (await pool.query('SELECT DISTINCT employee_id FROM card_renewals WHERE employee_id = ANY($1::text[])', [idsList])).rows
        : readLocalDb().cardRenewals || [];
      for (const row of renewals) renewedSet.add(row.employee_id || row.employeeId);
    }
    return employees.map(emp => emp._missingFromDb || matchesExtendedBatchFilter(emp, normalizedFilters, { renewedSet })
      ? emp : { id:emp.id, _missingFromDb:true, _outsideScope:true });
  }
  return employees;
}

function matchesExtendedBatchFilter(emp, filters = {}, extra = {}) {
  if (!employeesLib.matchesEmployeeFilters(emp, filters)) return false;
  const projectFilter = filters.deploymentProjectId || filters.projectId || filters.project;
  if (projectFilter) {
    const targetPid = String(projectFilter).trim().toLowerCase();
    const matchProj = [
      emp.deployment_project_id,
      emp.deploymentProjectId,
      emp.deployment_project_slug,
      emp.deploymentProjectSlug,
      emp.projectId,
      emp.projectSlug
    ].some((v) => String(v || '').trim().toLowerCase() === targetPid);
    if (!matchProj) return false;
  }
  if (filters.renewedOnly) {
    const renIds = extra.renewedSet || new Set((extra.cardRenewals || []).map((r) => r.employee_id || r.employeeId));
    if (!renIds.has(emp.id) && !emp.cardIssueDate) return false;
  }
  return true;
}

async function createJobRow(ctx, jobData) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  if (usePostgres && pool && (await hasBulkTable(pool))) {
    await pool.query(
      `INSERT INTO bulk_operations (
        id, job_type, status, created_by, created_by_role, template_id, template_version_id,
        output_mode, options, total_items, processed_items, succeeded_items, failed_items, failures
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 0, 0, '[]'::jsonb)`,
      [
        jobData.id,
        jobData.jobType,
        'QUEUED',
        jobData.createdBy,
        jobData.createdByRole,
        jobData.templateId,
        jobData.templateVersionId,
        jobData.outputMode,
        JSON.stringify(jobData.options || {}),
        jobData.totalItems
      ]
    );
    return getBulkJob(ctx, jobData.id);
  }

  const db = readLocalDb();
  if (!Array.isArray(db.bulk_operations)) db.bulk_operations = [];
  const now = new Date().toISOString();
  const row = {
    id: jobData.id,
    jobType: jobData.jobType,
    status: 'QUEUED',
    createdBy: jobData.createdBy,
    createdByRole: jobData.createdByRole,
    templateId: jobData.templateId,
    templateVersionId: jobData.templateVersionId,
    outputMode: jobData.outputMode,
    options: jobData.options || {},
    totalItems: jobData.totalItems,
    processedItems: 0,
    succeededItems: 0,
    failedItems: 0,
    failures: [],
    artifactPath: null,
    artifactFilename: null,
    artifactSizeBytes: null,
    artifactSha256: null,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now
  };
  db.bulk_operations.unshift(row);
  if (db.bulk_operations.length > 200) db.bulk_operations = db.bulk_operations.slice(0, 200);
  writeLocalDb(db);
  return formatJobRecord(row);
}

async function updateJobRow(ctx, jobId, patch = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  if (usePostgres && pool && (await hasBulkTable(pool))) {
    const sets = ['updated_at = NOW()'];
    const vals = [jobId];
    const mapField = (col, val, isJson = false) => {
      if (val === undefined) return;
      vals.push(isJson ? JSON.stringify(val) : val);
      sets.push(`${col} = $${vals.length}${isJson ? '::jsonb' : ''}`);
    };
    mapField('status', patch.status);
    mapField('total_items', patch.totalItems);
    mapField('processed_items', patch.processedItems);
    mapField('succeeded_items', patch.succeededItems);
    mapField('failed_items', patch.failedItems);
    mapField('failures', patch.failures, true);
    mapField('artifact_path', patch.artifactPath);
    mapField('artifact_filename', patch.artifactFilename);
    mapField('artifact_size_bytes', patch.artifactSizeBytes);
    mapField('artifact_sha256', patch.artifactSha256);
    mapField('error_message', patch.errorMessage);
    if (patch.startedAt !== undefined) sets.push('started_at = NOW()');
    if (patch.completedAt !== undefined) sets.push('completed_at = NOW()');
    await pool.query(`UPDATE bulk_operations SET ${sets.join(', ')} WHERE id = $1`, vals);
    return;
  }

  const db = readLocalDb();
  if (!Array.isArray(db.bulk_operations)) db.bulk_operations = [];
  const row = db.bulk_operations.find((j) => j.id === jobId);
  if (!row) return;
  Object.assign(row, patch, { updatedAt: new Date().toISOString() });
  writeLocalDb(db);
}

async function getBulkJob(ctx, jobId) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool && (await hasBulkTable(pool))) {
    const r = await pool.query('SELECT * FROM bulk_operations WHERE id = $1', [jobId]);
    return formatJobRecord(r.rows[0] || null);
  }
  const db = readLocalDb();
  const found = (db.bulk_operations || []).find((j) => j.id === jobId);
  return formatJobRecord(found || null);
}

async function listBulkJobs(ctx, limit = 30) {
  const { usePostgres, pool, readLocalDb } = ctx;
  const maxRows = Math.max(1, Math.min(100, parseInt(limit, 10) || 30));
  if (usePostgres && pool && (await hasBulkTable(pool))) {
    const r = await pool.query('SELECT * FROM bulk_operations ORDER BY created_at DESC LIMIT $1', [maxRows]);
    return r.rows.map(formatJobRecord);
  }
  const db = readLocalDb();
  return (db.bulk_operations || []).slice(0, maxRows).map(formatJobRecord);
}

async function enqueueBulkCardJob(ctx, {
  employeeIds = null,
  filters = {},
  templateId = '',
  templateVersionId = null,
  outputMode = 'a4-sheet',
  layoutType = null,
  duplexMode = 'front-only',
  validityYears = null,
  issueDate = null,
  includeBleed = false,
  cropMarks = true,
  crosshairs = true,
  orientation = null,
  requirePhoto = false,
  baseUrl = 'https://valley-security-system1.onrender.com',
  actorEmail = 'admin',
  actorRole = 'ADMIN',
  readPhotosDb = null,
  officeSeed = null,
  sharpFn = null,
  onComplete = null
} = {}) {
  const jobId = generateJobId();
  const mode = outputMode === 'cr80-single' ? 'cr80-single' : 'a4-sheet';

  const initialCount = Array.isArray(employeeIds) ? employeeIds.length : 0;
  const initialJob = await createJobRow(ctx, {
    id: jobId,
    jobType: mode === 'a4-sheet' ? 'A4_MULTI_UP_VECTOR_PDF' : 'CR80_BATCH_VECTOR_PDF',
    createdBy: actorEmail,
    createdByRole: actorRole,
    templateId,
    templateVersionId,
    outputMode: mode,
    options: { layoutType, duplexMode, includeBleed, cropMarks, crosshairs, requirePhoto, filters },
    totalItems: initialCount
  });

  // Schedule execution cleanly off the request turn so HTTP returns 202 Accepted immediately
  const task = new Promise(resolve => setImmediate(resolve)).then(async () => {
    let artifactPath = null;
    try {
      await updateJobRow(ctx, jobId, { status: 'RUNNING', startedAt: new Date().toISOString() });

      const candidates = await resolveBatchEmployees(ctx, { employeeIds, filters }, readPhotosDb);
      const totalItems = candidates.length;
      const validEmployees = [];
      const failures = [];

      for (let i = 0; i < candidates.length; i++) {
        const emp = candidates[i];
        if (emp._missingFromDb) {
          failures.push({ employeeId: emp.id || `ROW-${i + 1}`, name: '', reasons: [emp._outsideScope ? 'ROSTER_CHANGED' : 'NOT_FOUND'] });
          continue;
        }
        const v = pdfGenerator.validateEmployeeForBatchPdf(emp, { requirePhoto });
        if (!v.valid) {
          failures.push({ employeeId: emp.id || `ROW-${i + 1}`, name: emp.name || '', reasons: v.reasons });
        } else {
          validEmployees.push(emp);
        }
        if ((i + 1) % 50 === 0) {
          await new Promise((r) => setImmediate(r));
        }
      }

      if (totalItems === 0 || validEmployees.length === 0) {
        await updateJobRow(ctx, jobId, {
          status: 'FAILED',
          totalItems,
          processedItems: totalItems,
          succeededItems: 0,
          failedItems: failures.length,
          failures,
          errorMessage: totalItems === 0 ? 'No matching employee records found.' : 'All records failed validation; PDF not generated.',
          completedAt: new Date().toISOString()
        });
        if (typeof onComplete === 'function') await onComplete(await getBulkJob(ctx, jobId));
        return;
      }

      await updateJobRow(ctx, jobId, {
        totalItems,
        processedItems: failures.length,
        failedItems: failures.length,
        failures
      });

      let tpl = templateId ? await templatesLib.getTemplateByVersion(ctx, templateId, templateVersionId) : null;
      if (!tpl && templateVersionId) throw new Error('Card design version unavailable.');
      if (!tpl) {
        if (templateId && String(templateId).trim() !== '' && String(templateId).trim() !== 'tpl-default') {
          throw new Error(`Requested ID card template '${templateId}' was not found.`);
        }
        const allTpls = await templatesLib.listTemplates(ctx, { includeArchived: false, officeSeed, sharpFn });
        tpl = allTpls.find((t) => t.isDefault) || allTpls[0] || officeSeed;
      }

      const artifactsDir = resolveArtifactsDir();
      fs.mkdirSync(artifactsDir, { recursive: true });
      const artifactFilename = `VSA_${mode === 'a4-sheet' ? 'A4_Print_Sheet' : 'CR80_Batch'}_${jobId}.pdf`;
      artifactPath = path.join(artifactsDir, artifactFilename);

      let lastReportedProcessed = failures.length;
      const pdfRes = await pdfGenerator.generateBulkCardsPdf({
        employees: validEmployees,
        template: tpl,
        outputMode: mode,
        layoutType,
        duplexMode,
        validityYears,
        issueDate,
        baseUrl,
        includeBleed,
        cropMarks,
        crosshairs,
        orientation,
        sharpFn,
        outputPath: artifactPath,
        onProgress: async (renderedCount) => {
          const processedNow = Math.min(totalItems, failures.length + renderedCount);
          if (processedNow - lastReportedProcessed >= 25 || processedNow === totalItems) {
            lastReportedProcessed = processedNow;
            await updateJobRow(ctx, jobId, { processedItems: processedNow });
          }
        }
      });

      const finalStatus = failures.length > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
      await updateJobRow(ctx, jobId, {
        status: finalStatus,
        totalItems,
        processedItems: totalItems,
        succeededItems: validEmployees.length,
        failedItems: failures.length,
        failures,
        artifactPath,
        artifactFilename,
        artifactSizeBytes: pdfRes.byteLength,
        artifactSha256: pdfRes.sha256,
        completedAt: new Date().toISOString()
      });

      if (typeof onComplete === 'function') {
        await onComplete(await getBulkJob(ctx, jobId));
      }
    } catch (err) {
      console.error(`Bulk job ${jobId} failed:`, diagnostic(err));
      if (artifactPath && err.code !== 'EEXIST') {
        try {
          if (fs.existsSync(artifactPath)) fs.rmSync(artifactPath, { force: true });
        } catch (_) {}
      }
      await updateJobRow(ctx, jobId, {
        status: 'FAILED',
        errorMessage: 'Bulk PDF generation failed: ' + diagnostic(err),
        completedAt: new Date().toISOString()
      }).catch(() => {});
    }
  });

  activeJobs.add(task);
  task.then(() => activeJobs.delete(task), () => activeJobs.delete(task));
  return initialJob;
}

module.exports = {
  drainJobs,
  openVerifiedArtifact,
  resolveArtifactsDir,
  formatJobRecord,
  resolveBatchEmployees,
  getBulkJob,
  listBulkJobs,
  enqueueBulkCardJob
};
