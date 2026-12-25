/**
 * Phase 8 (P8-01): Real SQL Dashboard & Operational Analytics Aggregation Engine
 * Computes authoritative workforce KPIs, multi-dimension GROUP BY breakdowns,
 * ID card issuance/revocation/expiry metrics, document compliance summaries,
 * and bulk job statistics without client-side cache approximations.
 */
const employeesLib = require('./employees');

// Dashboard portraits are fetched in an authenticated staff session. Never
// append or replay a public credential, including on legacy API photo paths.
function staffPhotoUrl(id, photo) {
  if (!photo) return null;
  return String(photo).startsWith('/api/') ? `/api/employees/${encodeURIComponent(id)}/photo` : photo;
}

function cleanDimensionLabel(val, fallback) {
  const s = String(val || '').trim();
  return s || fallback;
}

function sqlNormalizeDimExpr(colExpr, fallbackLiteral) {
  return `COALESCE(NULLIF(BTRIM(${colExpr}), ''), '${fallbackLiteral}')`;
}

async function getPostgresTablePresence(pool) {
  const res = await pool.query(`
    SELECT
      to_regclass('employee_addresses') IS NOT NULL AS has_addresses,
      to_regclass('id_cards') IS NOT NULL AS has_id_cards,
      to_regclass('id_card_revocations') IS NOT NULL AS has_revocations,
      to_regclass('id_card_verifications') IS NOT NULL AS has_verifications,
      to_regclass('card_renewals') IS NOT NULL AS has_renewals,
      to_regclass('employee_documents') IS NOT NULL AS has_documents,
      to_regclass('document_categories') IS NOT NULL AS has_doc_categories,
      to_regclass('bulk_operations') IS NOT NULL AS has_bulk_ops,
      to_regclass('deployment_projects') IS NOT NULL AS has_projects,
      to_regclass('duplicate_review_flags') IS NOT NULL AS has_dup_flags
  `);
  return res.rows[0] || {};
}

function mapBreakdownRows(rows = []) {
  return rows.map((r) => ({
    name: String(r.name || ''),
    count: Number(r.count || 0),
    activeCount: Number(r.active_count ?? r.activeCount ?? 0)
  }));
}

function extractFilterOptionNames(breakdownRows = [], placeholderValues = []) {
  const blocked = new Set(placeholderValues.map((v) => String(v).toLowerCase()));
  return breakdownRows
    .map((b) => String(b.name || '').trim())
    .filter((name) => name && !blocked.has(name.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
}

async function getPostgresAnalyticsOverview(pool) {
  const tables = await getPostgresTablePresence(pool);

  const statusExpr = "COALESCE(NULLIF(BTRIM(status), ''), NULLIF(BTRIM(data->>'status'), ''), 'Active')";
  const isArchivedExpr = "COALESCE(is_archived, (data->>'isArchived')::boolean, FALSE)";
  const deptExpr = sqlNormalizeDimExpr("COALESCE(NULLIF(BTRIM(department), ''), NULLIF(BTRIM(data->>'department'), ''))", 'Unassigned');
  const desigExpr = sqlNormalizeDimExpr("COALESCE(NULLIF(BTRIM(designation), ''), NULLIF(BTRIM(data->>'designation'), ''))", 'Unspecified');
  const locExpr = sqlNormalizeDimExpr(
    "COALESCE(NULLIF(BTRIM(work_location), ''), NULLIF(BTRIM(data->>'workLocation'), ''), NULLIF(BTRIM(data->>'clientLocation'), ''), NULLIF(BTRIM(assigned_office), ''), NULLIF(BTRIM(data->>'assignedOffice'), ''))",
    'Unassigned'
  );

  const addrJoin = tables.has_addresses
    ? `LEFT JOIN LATERAL (
         SELECT district, state
         FROM employee_addresses ea
         WHERE ea.employee_id = e.id
         ORDER BY CASE WHEN ea.address_type = 'current' THEN 0 ELSE 1 END, ea.id ASC
         LIMIT 1
       ) addr ON TRUE`
    : '';
  const districtExpr = tables.has_addresses
    ? "COALESCE(NULLIF(BTRIM(e.data->>'district'), ''), NULLIF(BTRIM(addr.district), ''), 'Unspecified')"
    : "COALESCE(NULLIF(BTRIM(e.data->>'district'), ''), 'Unspecified')";
  const stateExpr = tables.has_addresses
    ? "COALESCE(NULLIF(BTRIM(e.data->>'state'), ''), NULLIF(BTRIM(addr.state), ''), 'Unspecified')"
    : "COALESCE(NULLIF(BTRIM(e.data->>'state'), ''), 'Unspecified')";

  const [
    empKpiRes,
    deptRes,
    desigRes,
    districtRes,
    stateRes,
    locationRes,
    statusRes,
    dupRes,
    projRes,
    recentRes
  ] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_employees,
        COUNT(*) FILTER (WHERE ${statusExpr} = 'Active')::int AS active_employees,
        -- Mirror isPendingReview on the JSON record locked by the status transaction.
        COUNT(*) FILTER (WHERE data->>'status' = 'Pending'
          AND COALESCE((data->>'isArchived')::boolean, FALSE) = FALSE
          AND COALESCE(NULLIF(data->>'canonicalStatus', ''), 'PENDING') = 'PENDING')::int AS pending_employees,
        COUNT(*) FILTER (WHERE ${isArchivedExpr} = TRUE)::int AS archived_employees,
        COUNT(*) FILTER (WHERE LOWER(${statusExpr}) = 'suspended')::int AS suspended_employees,
        COUNT(*) FILTER (WHERE LOWER(${statusExpr}) IN ('fired', 'terminated'))::int AS terminated_employees,
        COUNT(*) FILTER (WHERE LOWER(${statusExpr}) IN ('inactive', 'left', 'archived'))::int AS inactive_employees,
        COUNT(*) FILTER (WHERE COALESCE(duplicate_flag, (data->>'duplicateFlag')::boolean, FALSE) = TRUE)::int AS duplicate_flagged_employees
      FROM employees
    `),
    pool.query(`
      SELECT
        ${deptExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE ${statusExpr} = 'Active')::int AS active_count
      FROM employees
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    pool.query(`
      SELECT
        ${desigExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE ${statusExpr} = 'Active')::int AS active_count
      FROM employees
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    pool.query(`
      SELECT
        ${districtExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE COALESCE(NULLIF(BTRIM(e.status), ''), NULLIF(BTRIM(e.data->>'status'), ''), 'Active') = 'Active')::int AS active_count
      FROM employees e
      ${addrJoin}
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    pool.query(`
      SELECT
        ${stateExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE COALESCE(NULLIF(BTRIM(e.status), ''), NULLIF(BTRIM(e.data->>'status'), ''), 'Active') = 'Active')::int AS active_count
      FROM employees e
      ${addrJoin}
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    pool.query(`
      SELECT
        ${locExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE ${statusExpr} = 'Active')::int AS active_count
      FROM employees
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    pool.query(`
      SELECT
        ${statusExpr} AS name,
        COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE ${statusExpr} = 'Active')::int AS active_count
      FROM employees
      GROUP BY 1
      ORDER BY count DESC, name ASC
    `),
    tables.has_dup_flags
      ? pool.query(`SELECT COUNT(*)::int AS open_count FROM duplicate_review_flags WHERE status = 'OPEN'`)
      : Promise.resolve({ rows: [{ open_count: 0 }] }),
    tables.has_projects
      ? pool.query(`
          SELECT
            COUNT(*)::int AS total_projects,
            COUNT(*) FILTER (WHERE LOWER(COALESCE(NULLIF(BTRIM(data->>'status'), ''), 'active')) = 'active')::int AS active_projects
          FROM deployment_projects
        `)
      : Promise.resolve({ rows: [{ total_projects: 0, active_projects: 0 }] }),
    pool.query(`
      SELECT
        id,
        COALESCE(NULLIF(BTRIM(full_name), ''), NULLIF(BTRIM(data->>'fullName'), ''), NULLIF(BTRIM(data->>'name'), ''), id) AS name,
        COALESCE(NULLIF(BTRIM(designation), ''), NULLIF(BTRIM(data->>'designation'), ''), '') AS designation,
        COALESCE(NULLIF(BTRIM(department), ''), NULLIF(BTRIM(data->>'department'), ''), '') AS department,
        COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), ''), '') AS joining_date,
        ${statusExpr} AS status,
        ${isArchivedExpr} AS is_archived,
        data->>'canonicalStatus' AS canonical_status,
        COALESCE(data->'documents'->>'photo', '') AS doc_photo
      FROM employees
      ORDER BY
        CASE
          WHEN COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')) ~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])'
            THEN substring(COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')) from 1 for 10)::date
          WHEN COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')) ~ '^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/(19|20)[0-9]{2}$'
            THEN TO_DATE(COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')), 'DD/MM/YYYY')
          WHEN COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')) ~ '^(0[1-9]|[12][0-9]|3[01])-(0[1-9]|1[0-2])-(19|20)[0-9]{2}$'
            THEN TO_DATE(COALESCE(NULLIF(BTRIM(joining_date), ''), NULLIF(BTRIM(data->>'joiningDate'), '')), 'DD-MM-YYYY')
          ELSE NULL
        END DESC NULLS LAST,
        created_at DESC NULLS LAST,
        id DESC
      LIMIT 5
    `)
  ]);

  // Cards / Revocations / Verifications / Renewals metrics (real SQL)
  let cards = {
    totalIssued: 0,
    activeCards: 0,
    expiringSoonCards: 0,
    expiredCards: 0,
    revokedCards: 0,
    replacedCards: 0,
    suspendedCards: 0,
    pendingCards: 0,
    revocationsTotal: 0,
    revocationsLast30d: 0,
    revocationReasons: [],
    renewalsTotal: 0,
    renewalFeesTotal: 0,
    verificationsTotal: 0,
    verificationsLast30d: 0,
    verificationsValid: 0,
    verificationsFlagged: 0
  };
  let expiredOrExpiring = 0;
  let dueCards = [];

  if (tables.has_id_cards) {
    const [cardAggRes, activeExpRes] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)::int AS total_issued,
          COUNT(*) FILTER (WHERE status = 'ACTIVE' AND expires_at > NOW())::int AS active_cards,
          COUNT(*) FILTER (WHERE status = 'ACTIVE' AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '30 days')::int AS expiring_soon_cards,
          COUNT(*) FILTER (WHERE status = 'EXPIRED' OR (status = 'ACTIVE' AND expires_at <= NOW()))::int AS expired_cards,
          COUNT(*) FILTER (WHERE status = 'REVOKED')::int AS revoked_cards,
          COUNT(*) FILTER (WHERE status = 'REPLACED')::int AS replaced_cards,
          COUNT(*) FILTER (WHERE status = 'SUSPENDED')::int AS suspended_cards,
          COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_cards
        FROM id_cards
      `),
      pool.query(`
        SELECT COUNT(*) OVER () AS exp_active_emps, e.id AS emp_id,
          COALESCE(NULLIF(BTRIM(e.full_name), ''), NULLIF(BTRIM(e.data->>'name'), ''), e.id) AS emp_name,
          lc.status AS card_status, lc.expires_at
        FROM employees e
        JOIN (
          SELECT DISTINCT ON (employee_id) employee_id, status, expires_at
          FROM id_cards
          ORDER BY employee_id, card_number DESC
        ) lc ON lc.employee_id = e.id
        WHERE COALESCE(NULLIF(BTRIM(e.status), ''), NULLIF(BTRIM(e.data->>'status'), ''), 'Active') = 'Active'
          AND (lc.status = 'EXPIRED' OR (lc.status = 'ACTIVE' AND lc.expires_at <= NOW() + INTERVAL '30 days'))
        ORDER BY lc.expires_at, e.id
        LIMIT 5
      `)
    ]);
    const cr = cardAggRes.rows[0] || {};
    cards.totalIssued = Number(cr.total_issued || 0);
    cards.activeCards = Number(cr.active_cards || 0);
    cards.expiringSoonCards = Number(cr.expiring_soon_cards || 0);
    cards.expiredCards = Number(cr.expired_cards || 0);
    cards.revokedCards = Number(cr.revoked_cards || 0);
    cards.replacedCards = Number(cr.replaced_cards || 0);
    cards.suspendedCards = Number(cr.suspended_cards || 0);
    cards.pendingCards = Number(cr.pending_cards || 0);
    // Count before LIMIT so the KPI and its five alert examples share one snapshot.
    dueCards = activeExpRes.rows;
    expiredOrExpiring = Number(dueCards[0]?.exp_active_emps || 0);
    // Imported employees can coexist with issued cards. Use legacy dates only for missing cards.
    const missing = await pool.query(`SELECT e.data->>'cardIssueDate' AS "cardIssueDate",
      e.data->>'joiningDate' AS "joiningDate", e.data->>'createdAt' AS "createdAt",
      e.data->>'cardValidity' AS "cardValidity" FROM employees e
      WHERE COALESCE(e.status, e.data->>'status', 'Active') = 'Active'
      AND NOT EXISTS (SELECT 1 FROM id_cards c WHERE c.employee_id=e.id)`);
    for (const row of missing.rows) {
      if (['EXPIRED', 'EXPIRING_SOON'].includes(employeesLib.computeCardStatus(row))) expiredOrExpiring++;
    }
  } else {
    const legacyCardDates = await pool.query(`
      SELECT
        id,
        COALESCE(NULLIF(BTRIM(status), ''), NULLIF(BTRIM(data->>'status'), ''), 'Active') AS status,
        COALESCE(data->>'cardIssueDate', '') AS card_issue_date,
        COALESCE(joining_date, data->>'joiningDate', '') AS joining_date,
        COALESCE(data->>'cardValidity', '3') AS card_validity
      FROM employees
    `);
    let expSoon = 0;
    let expPast = 0;
    const now = new Date();
    const threshold = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    for (const r of legacyCardDates.rows) {
      if (r.status !== 'Active') continue;
      const st = employeesLib.computeCardStatus({
        cardIssueDate: r.card_issue_date,
        joiningDate: r.joining_date,
        cardValidity: r.card_validity
      }, now);
      if (st === 'EXPIRED') expPast++;
      else if (st === 'EXPIRING_SOON') expSoon++;
      else {
        const expDate = employeesLib.computeCardExpiryDate({
          cardIssueDate: r.card_issue_date,
          joiningDate: r.joining_date,
          cardValidity: r.card_validity
        });
        if (expDate <= threshold) expSoon++;
      }
    }
    expiredOrExpiring = expPast + expSoon;
    cards.expiredCards = expPast;
    cards.expiringSoonCards = expSoon;
  }

  const [revRes, revReasonRes, verifRes, renewRes] = await Promise.all([
    tables.has_revocations
      ? pool.query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE revoked_at >= NOW() - INTERVAL '30 days')::int AS last_30d
          FROM id_card_revocations
        `)
      : Promise.resolve({ rows: [{ total: 0, last_30d: 0 }] }),
    tables.has_revocations
      ? pool.query(`
          SELECT COALESCE(NULLIF(BTRIM(reason_code), ''), 'OTHER') AS name, COUNT(*)::int AS count
          FROM id_card_revocations
          GROUP BY 1
          ORDER BY count DESC, name ASC
        `)
      : Promise.resolve({ rows: [] }),
    tables.has_verifications
      ? pool.query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE verified_at >= NOW() - INTERVAL '30 days')::int AS last_30d,
            COUNT(*) FILTER (WHERE UPPER(verdict) = 'VALID')::int AS valid_cnt,
            COUNT(*) FILTER (WHERE UPPER(verdict) <> 'VALID')::int AS flagged_cnt
          FROM id_card_verifications
        `)
      : Promise.resolve({ rows: [{ total: 0, last_30d: 0, valid_cnt: 0, flagged_cnt: 0 }] }),
    tables.has_renewals
      ? pool.query(`
          SELECT
            COUNT(*)::int AS total,
            COALESCE(SUM(fee), 0)::numeric AS total_fees
          FROM card_renewals
        `)
      : Promise.resolve({ rows: [{ total: 0, total_fees: 0 }] })
  ]);

  cards.revocationsTotal = Number(revRes.rows[0]?.total || 0);
  cards.revocationsLast30d = Number(revRes.rows[0]?.last_30d || 0);
  cards.revocationReasons = mapBreakdownRows(revReasonRes.rows);
  cards.verificationsTotal = Number(verifRes.rows[0]?.total || 0);
  cards.verificationsLast30d = Number(verifRes.rows[0]?.last_30d || 0);
  cards.verificationsValid = Number(verifRes.rows[0]?.valid_cnt || 0);
  cards.verificationsFlagged = Number(verifRes.rows[0]?.flagged_cnt || 0);
  cards.renewalsTotal = Number(renewRes.rows[0]?.total || 0);
  cards.renewalFeesTotal = Number(renewRes.rows[0]?.total_fees || 0);

  // Documents compliance metrics (real SQL on employee_documents)
  let documents = {
    totalVersions: 0,
    totalCurrent: 0,
    verified: 0,
    pendingReview: 0,
    uploaded: 0,
    rejected: 0,
    expired: 0,
    missing: 0,
    byCategory: []
  };

  if (tables.has_documents) {
    const docQueries = [
      pool.query(`
        SELECT
          COUNT(*)::int AS total_versions,
          COUNT(*) FILTER (WHERE is_current = TRUE)::int AS total_current,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'VERIFIED')::int AS verified,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'PENDING_REVIEW')::int AS pending_review,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'UPLOADED')::int AS uploaded,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'REJECTED')::int AS rejected,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'EXPIRED')::int AS expired,
          COUNT(*) FILTER (WHERE is_current = TRUE AND status = 'MISSING')::int AS missing
        FROM employee_documents
      `)
    ];
    if (tables.has_doc_categories) {
      docQueries.push(pool.query(`
        SELECT
          dc.code,
          dc.display_name,
          dc.is_mandatory,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE)::int AS total_current,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'VERIFIED')::int AS verified,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'PENDING_REVIEW')::int AS pending_review,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'UPLOADED')::int AS uploaded,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'REJECTED')::int AS rejected,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'EXPIRED')::int AS expired,
          COUNT(ed.id) FILTER (WHERE ed.is_current = TRUE AND ed.status = 'MISSING')::int AS missing
        FROM document_categories dc
        LEFT JOIN employee_documents ed ON ed.category_code = dc.code
        GROUP BY dc.code, dc.display_name, dc.is_mandatory, dc.sort_order
        ORDER BY dc.sort_order ASC, dc.code ASC
      `));
    }
    const [docAggRes, docCatRes] = await Promise.all(docQueries);
    const dr = docAggRes.rows[0] || {};
    documents = {
      totalVersions: Number(dr.total_versions || 0),
      totalCurrent: Number(dr.total_current || 0),
      verified: Number(dr.verified || 0),
      pendingReview: Number(dr.pending_review || 0),
      uploaded: Number(dr.uploaded || 0),
      rejected: Number(dr.rejected || 0),
      expired: Number(dr.expired || 0),
      missing: Number(dr.missing || 0),
      byCategory: docCatRes ? docCatRes.rows.map((r) => ({
        code: r.code,
        displayName: r.display_name,
        isMandatory: Boolean(r.is_mandatory),
        totalCurrent: Number(r.total_current || 0),
        verified: Number(r.verified || 0),
        pendingReview: Number(r.pending_review || 0),
        uploaded: Number(r.uploaded || 0),
        rejected: Number(r.rejected || 0),
        expired: Number(r.expired || 0),
        missing: Number(r.missing || 0)
      })) : []
    };
  }

  // Bulk operations metrics
  let bulkJobs = {
    totalJobs: 0,
    activeJobs: 0,
    completedJobs: 0,
    completedWithErrorsJobs: 0,
    failedJobs: 0,
    totalCardsRendered: 0,
    totalCardFailures: 0
  };
  if (tables.has_bulk_ops) {
    const bulkRes = await pool.query(`
      SELECT
        COUNT(*)::int AS total_jobs,
        COUNT(*) FILTER (WHERE status IN ('QUEUED', 'RUNNING'))::int AS active_jobs,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_jobs,
        COUNT(*) FILTER (WHERE status = 'COMPLETED_WITH_ERRORS')::int AS completed_with_errors_jobs,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed_jobs,
        COALESCE(SUM(succeeded_items), 0)::int AS total_cards_rendered,
        COALESCE(SUM(failed_items), 0)::int AS total_card_failures
      FROM bulk_operations
    `);
    const br = bulkRes.rows[0] || {};
    bulkJobs = {
      totalJobs: Number(br.total_jobs || 0),
      activeJobs: Number(br.active_jobs || 0),
      completedJobs: Number(br.completed_jobs || 0),
      completedWithErrorsJobs: Number(br.completed_with_errors_jobs || 0),
      failedJobs: Number(br.failed_jobs || 0),
      totalCardsRendered: Number(br.total_cards_rendered || 0),
      totalCardFailures: Number(br.total_card_failures || 0)
    };
  }

  // Bounded urgent alerts from authoritative SQL
  const alerts = [];
  for (const r of dueCards) {
    const exp = r.expires_at ? new Date(r.expires_at) : new Date();
    const isExpired = r.card_status === 'EXPIRED' || exp < new Date();
    alerts.push({
      type: isExpired ? 'critical' : 'warning',
      title: `${r.emp_name} ${isExpired ? 'ID Expired' : 'ID Expiring Soon'}`,
      desc: `${isExpired ? 'Badge expired' : 'Expiring'} on ${exp.toLocaleDateString()}`,
      empId: r.emp_id,
      actionLabel: 'Renew ID'
    });
  }
  if (alerts.length < 5 && tables.has_documents) {
    const docAlertsRes = await pool.query(`
      SELECT
        ed.employee_id AS emp_id,
        COALESCE(NULLIF(BTRIM(e.full_name), ''), NULLIF(BTRIM(e.data->>'name'), ''), ed.employee_id) AS emp_name,
        ed.category_code
      FROM employee_documents ed
      JOIN employees e ON e.id = ed.employee_id
      WHERE ed.is_current = TRUE
        AND ed.status IN ('PENDING_REVIEW', 'MISSING', 'REJECTED', 'EXPIRED')
        AND ed.category_code IN ('policeVerification', 'aadhaar')
      ORDER BY ed.updated_at DESC, ed.id DESC
      LIMIT $1
    `, [5 - alerts.length]);
    for (const r of docAlertsRes.rows) {
      const isPv = r.category_code === 'policeVerification';
      alerts.push({
        type: 'pending',
        title: `${r.emp_name} ${isPv ? 'Police Record Pending' : 'Aadhaar Verification Needed'}`,
        desc: isPv ? 'Clearance verification has not been completed.' : 'Aadhaar verification status is pending.',
        empId: r.emp_id,
        actionLabel: isPv ? 'Upload PV' : 'Upload AD'
      });
    }
  } else if (alerts.length < 5) {
    const legacyDocAlertsRes = await pool.query(`
      SELECT
        id AS emp_id,
        COALESCE(NULLIF(BTRIM(full_name), ''), NULLIF(BTRIM(data->>'name'), ''), id) AS emp_name,
        COALESCE(data->'documents'->>'policeVerification', '') AS pv_status,
        COALESCE(data->'documents'->>'aadhaar', '') AS ad_status
      FROM employees
      WHERE LOWER(COALESCE(data->'documents'->>'policeVerification', '')) LIKE '%pending%'
         OR LOWER(COALESCE(data->'documents'->>'aadhaar', '')) LIKE '%pending%'
      ORDER BY updated_at DESC NULLS LAST, id DESC
      LIMIT $1
    `, [5 - alerts.length]);
    for (const r of legacyDocAlertsRes.rows) {
      const isPv = String(r.pv_status || '').toLowerCase().includes('pending');
      alerts.push({
        type: 'pending',
        title: `${r.emp_name} ${isPv ? 'Police Record Pending' : 'Aadhaar Verification Needed'}`,
        desc: isPv ? 'Clearance verification has not been completed.' : 'Aadhaar verification status is pending.',
        empId: r.emp_id,
        actionLabel: isPv ? 'Upload PV' : 'Upload AD'
      });
    }
  }

  const ek = empKpiRes.rows[0] || {};
  const totalEmployees = Number(ek.total_employees || 0);
  const activeEmployees = Number(ek.active_employees || 0);
  const pendingEmployees = Number(ek.pending_employees || 0);
  const archivedEmployees = Number(ek.archived_employees || 0);
  const suspendedEmployees = Number(ek.suspended_employees || 0);
  const terminatedEmployees = Number(ek.terminated_employees || 0);
  const inactiveEmployees = Number(ek.inactive_employees || 0);
  const activeRate = totalEmployees > 0 ? Math.round((activeEmployees / totalEmployees) * 100) : 0;

  const departmentBreakdown = mapBreakdownRows(deptRes.rows);
  const designationBreakdown = mapBreakdownRows(desigRes.rows);
  const districtBreakdown = mapBreakdownRows(districtRes.rows);
  const stateBreakdown = mapBreakdownRows(stateRes.rows);
  const locationBreakdown = mapBreakdownRows(locationRes.rows);
  const statusBreakdown = mapBreakdownRows(statusRes.rows);

  const recentEmployees = recentRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    designation: r.designation || '',
    department: r.department || '',
    joiningDate: r.joining_date || '',
    status: r.status || 'Active',
    isArchived: Boolean(r.is_archived),
    canonicalStatus: r.canonical_status || '',
    photoUrl: staffPhotoUrl(r.id, r.doc_photo)
  }));

  return {
    kpis: {
      totalEmployees,
      activeEmployees,
      pendingEmployees,
      archivedEmployees,
      suspendedEmployees,
      terminatedEmployees,
      inactiveEmployees,
      duplicateFlaggedEmployees: Number(ek.duplicate_flagged_employees || 0),
      activeRate,
      expiredOrExpiring,
      duplicateFlagsOpen: Number(dupRes.rows[0]?.open_count || 0),
      totalProjects: Number(projRes.rows[0]?.total_projects || 0),
      activeProjects: Number(projRes.rows[0]?.active_projects || 0)
    },
    breakdowns: {
      department: departmentBreakdown,
      designation: designationBreakdown,
      district: districtBreakdown,
      state: stateBreakdown,
      location: locationBreakdown,
      status: statusBreakdown
    },
    cards,
    documents,
    bulkJobs,
    recentEmployees,
    alerts: alerts.slice(0, 5),
    filterOptions: {
      departments: extractFilterOptionNames(departmentBreakdown, ['Unassigned']),
      designations: extractFilterOptionNames(designationBreakdown, ['Unspecified']),
      locations: extractFilterOptionNames(locationBreakdown, ['Unassigned']),
      districts: extractFilterOptionNames(districtBreakdown, ['Unspecified']),
      states: extractFilterOptionNames(stateBreakdown, ['Unspecified'])
    },
    source: 'postgresql_sql'
  };
}

function incrementBreakdownMap(map, label, isActive) {
  const existing = map.get(label) || { name: label, count: 0, activeCount: 0 };
  existing.count += 1;
  if (isActive) existing.activeCount += 1;
  map.set(label, existing);
}

function sortBreakdownList(map) {
  return Array.from(map.values()).sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
}

function getLocalAnalyticsOverview(readLocalDb) {
  const db = typeof readLocalDb === 'function' ? (readLocalDb() || {}) : {};
  const employees = Array.isArray(db.employees) ? db.employees : [];
  const idCards = Array.isArray(db.id_cards) ? db.id_cards : [];
  const revocations = Array.isArray(db.id_card_revocations) ? db.id_card_revocations : [];
  const verifications = Array.isArray(db.id_card_verifications) ? db.id_card_verifications : [];
  const renewals = Array.isArray(db.cardRenewals) ? db.cardRenewals : [];
  const docs = Array.isArray(db.employee_documents) ? db.employee_documents : [];
  const bulkOps = Array.isArray(db.bulk_operations) ? db.bulk_operations : [];
  const dupFlags = Array.isArray(db.duplicate_review_flags) ? db.duplicate_review_flags : [];
  const projects = Array.isArray(db.deployment_projects) ? db.deployment_projects : [];

  const now = new Date();
  const threshold = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  let activeEmployees = 0;
  let pendingEmployees = 0;
  let archivedEmployees = 0;
  let suspendedEmployees = 0;
  let terminatedEmployees = 0;
  let inactiveEmployees = 0;
  let duplicateFlaggedEmployees = 0;
  let expiredOrExpiring = 0;

  const deptMap = new Map();
  const desigMap = new Map();
  const districtMap = new Map();
  const stateMap = new Map();
  const locationMap = new Map();
  const statusMap = new Map();
  const alerts = [];

  const latestCardByEmp = employeesLib.latestCardsByEmployee(idCards);

  for (const emp of employees) {
    const st = String(emp.status || 'Active').trim() || 'Active';
    const stLower = st.toLowerCase();
    const isActive = st === 'Active';
    if (isActive) activeEmployees++;
    if (employeesLib.isPendingReview(emp)) pendingEmployees++;
    if (emp.isArchived) archivedEmployees++;
    if (stLower === 'suspended') suspendedEmployees++;
    if (stLower === 'fired' || stLower === 'terminated') terminatedEmployees++;
    if (stLower === 'inactive' || stLower === 'left' || stLower === 'archived') inactiveEmployees++;
    if (emp.duplicateFlag) duplicateFlaggedEmployees++;

    incrementBreakdownMap(deptMap, cleanDimensionLabel(emp.department, 'Unassigned'), isActive);
    incrementBreakdownMap(desigMap, cleanDimensionLabel(emp.designation, 'Unspecified'), isActive);
    incrementBreakdownMap(districtMap, cleanDimensionLabel(emp.district, 'Unspecified'), isActive);
    incrementBreakdownMap(stateMap, cleanDimensionLabel(emp.state, 'Unspecified'), isActive);
    incrementBreakdownMap(
      locationMap,
      cleanDimensionLabel(emp.workLocation || emp.clientLocation || emp.assignedOffice, 'Unassigned'),
      isActive
    );
    incrementBreakdownMap(statusMap, st, isActive);

    const card = latestCardByEmp.get(emp.id);
    const expDate = card ? new Date(card.expiresAt || NaN) : employeesLib.computeCardExpiryDate(emp);
    const cardState = employeesLib.computeCardStatus(emp, now, card);
    const isExpOrExpiring = cardState === 'EXPIRED' || cardState === 'EXPIRING_SOON';

    if (isActive && isExpOrExpiring) {
      expiredOrExpiring++;
      if (alerts.length < 5) {
        const isPast = cardState === 'EXPIRED';
        alerts.push({
          type: isPast ? 'critical' : 'warning',
          title: `${emp.name || emp.fullName || emp.id} ${isPast ? 'ID Expired' : 'ID Expiring Soon'}`,
          desc: `${isPast ? 'Badge expired' : 'Expiring'} on ${expDate.toLocaleDateString()}`,
          empId: emp.id,
          actionLabel: 'Renew ID'
        });
      }
    }
    if (alerts.length < 5 && emp.documents) {
      if (String(emp.documents.policeVerification || '').toLowerCase().includes('pending')) {
        alerts.push({
          type: 'pending',
          title: `${emp.name || emp.fullName || emp.id} Police Record Pending`,
          desc: 'Clearance verification has not been completed.',
          empId: emp.id,
          actionLabel: 'Upload PV'
        });
      } else if (String(emp.documents.aadhaar || '').toLowerCase().includes('pending')) {
        alerts.push({
          type: 'pending',
          title: `${emp.name || emp.fullName || emp.id} Aadhaar Verification Needed`,
          desc: 'Aadhaar verification status is pending.',
          empId: emp.id,
          actionLabel: 'Upload AD'
        });
      }
    }
  }

  // Card ledger metrics
  let activeCards = 0;
  let expiringSoonCards = 0;
  let expiredCards = 0;
  let revokedCards = 0;
  let replacedCards = 0;
  let suspendedCards = 0;
  let pendingCards = 0;
  if (idCards.length > 0) {
    for (const c of idCards) {
      const st = String(c.status || 'ACTIVE').toUpperCase();
      const expiry = c.expires_at ?? c.expiresAt;
      const exp = expiry ? new Date(expiry) : null;
      if (st === 'ACTIVE') {
        if (exp && exp <= now) expiredCards++;
        else if (exp && exp <= threshold) { activeCards++; expiringSoonCards++; }
        else activeCards++;
      } else if (st === 'EXPIRED') expiredCards++;
      else if (st === 'REVOKED') revokedCards++;
      else if (st === 'REPLACED') replacedCards++;
      else if (st === 'SUSPENDED') suspendedCards++;
      else if (st === 'PENDING') pendingCards++;
    }
  } else {
    for (const emp of employees) {
      if (String(emp.status || 'Active') !== 'Active') continue;
      const cs = employeesLib.computeCardStatus(emp, now);
      if (cs === 'EXPIRED') expiredCards++;
      else if (cs === 'EXPIRING_SOON') { activeCards++; expiringSoonCards++; }
      else activeCards++;
    }
  }

  const revReasonMap = new Map();
  let revocationsLast30d = 0;
  for (const r of revocations) {
    const dt = r.revoked_at ? new Date(r.revoked_at) : null;
    if (dt && dt >= thirtyDaysAgo) revocationsLast30d++;
    incrementBreakdownMap(revReasonMap, cleanDimensionLabel(r.reason_code || r.reasonCode, 'OTHER'), false);
  }

  let verificationsLast30d = 0;
  let verificationsValid = 0;
  let verificationsFlagged = 0;
  for (const v of verifications) {
    const dt = v.verified_at || v.verifiedAt ? new Date(v.verified_at || v.verifiedAt) : null;
    if (dt && dt >= thirtyDaysAgo) verificationsLast30d++;
    if (String(v.verdict || '').toUpperCase() === 'VALID') verificationsValid++;
    else verificationsFlagged++;
  }

  const renewalFeesTotal = renewals.reduce((sum, r) => sum + (Number(r.fee || 0) || 0), 0);

  // Documents metrics
  const currentDocs = docs.filter((d) => d.isCurrent !== false && d.is_current !== false);
  const docByCatMap = new Map();
  let docVerified = 0;
  let docPendingReview = 0;
  let docUploaded = 0;
  let docRejected = 0;
  let docExpired = 0;
  let docMissing = 0;
  for (const d of currentDocs) {
    const st = String(d.status || 'UPLOADED').toUpperCase();
    const cat = d.categoryCode || d.category_code || 'other';
    const entry = docByCatMap.get(cat) || {
      code: cat, displayName: cat, isMandatory: cat === 'aadhaar' || cat === 'policeVerification' || cat === 'photo',
      totalCurrent: 0, verified: 0, pendingReview: 0, uploaded: 0, rejected: 0, expired: 0, missing: 0
    };
    entry.totalCurrent++;
    if (st === 'VERIFIED') { docVerified++; entry.verified++; }
    else if (st === 'PENDING_REVIEW') { docPendingReview++; entry.pendingReview++; }
    else if (st === 'UPLOADED') { docUploaded++; entry.uploaded++; }
    else if (st === 'REJECTED') { docRejected++; entry.rejected++; }
    else if (st === 'EXPIRED') { docExpired++; entry.expired++; }
    else if (st === 'MISSING') { docMissing++; entry.missing++; }
    docByCatMap.set(cat, entry);
  }

  // Bulk jobs summary
  let activeJobs = 0;
  let completedJobs = 0;
  let completedWithErrorsJobs = 0;
  let failedJobs = 0;
  let totalCardsRendered = 0;
  let totalCardFailures = 0;
  for (const j of bulkOps) {
    const st = String(j.status || 'QUEUED').toUpperCase();
    if (st === 'QUEUED' || st === 'RUNNING') activeJobs++;
    else if (st === 'COMPLETED') completedJobs++;
    else if (st === 'COMPLETED_WITH_ERRORS') completedWithErrorsJobs++;
    else if (st === 'FAILED') failedJobs++;
    totalCardsRendered += Number(j.succeededItems ?? j.succeeded_items ?? 0);
    totalCardFailures += Number(j.failedItems ?? j.failed_items ?? 0);
  }

  const recentEmployees = [...employees]
    .sort((a, b) => {
      const da = employeesLib.parseFlexibleDate(a.joiningDate)?.getTime() || 0;
      const dbTime = employeesLib.parseFlexibleDate(b.joiningDate)?.getTime() || 0;
      return dbTime - da;
    })
    .slice(0, 5)
    .map((emp) => ({
      id: emp.id,
      name: emp.name || emp.fullName,
      designation: emp.designation || '',
      department: emp.department || '',
      joiningDate: emp.joiningDate || '',
      status: emp.status || 'Active',
      isArchived: Boolean(emp.isArchived),
      canonicalStatus: emp.canonicalStatus || '',
      photoUrl: staffPhotoUrl(emp.id, emp.documents?.photo)
    }));

  const departmentBreakdown = sortBreakdownList(deptMap);
  const designationBreakdown = sortBreakdownList(desigMap);
  const districtBreakdown = sortBreakdownList(districtMap);
  const stateBreakdown = sortBreakdownList(stateMap);
  const locationBreakdown = sortBreakdownList(locationMap);
  const statusBreakdown = sortBreakdownList(statusMap);

  const totalEmployees = employees.length;
  const activeRate = totalEmployees > 0 ? Math.round((activeEmployees / totalEmployees) * 100) : 0;

  return {
    kpis: {
      totalEmployees,
      activeEmployees,
      pendingEmployees,
      archivedEmployees,
      suspendedEmployees,
      terminatedEmployees,
      inactiveEmployees,
      duplicateFlaggedEmployees,
      activeRate,
      expiredOrExpiring,
      duplicateFlagsOpen: dupFlags.filter((f) => String(f.status || 'OPEN').toUpperCase() === 'OPEN').length,
      totalProjects: projects.length,
      activeProjects: projects.filter((p) => String(p.status || 'active').toLowerCase() === 'active').length
    },
    breakdowns: {
      department: departmentBreakdown,
      designation: designationBreakdown,
      district: districtBreakdown,
      state: stateBreakdown,
      location: locationBreakdown,
      status: statusBreakdown
    },
    cards: {
      totalIssued: idCards.length,
      activeCards,
      expiringSoonCards,
      expiredCards,
      revokedCards,
      replacedCards,
      suspendedCards,
      pendingCards,
      revocationsTotal: revocations.length,
      revocationsLast30d,
      revocationReasons: sortBreakdownList(revReasonMap),
      renewalsTotal: renewals.length,
      renewalFeesTotal,
      verificationsTotal: verifications.length,
      verificationsLast30d,
      verificationsValid,
      verificationsFlagged
    },
    documents: {
      totalVersions: docs.length,
      totalCurrent: currentDocs.length,
      verified: docVerified,
      pendingReview: docPendingReview,
      uploaded: docUploaded,
      rejected: docRejected,
      expired: docExpired,
      missing: docMissing,
      byCategory: Array.from(docByCatMap.values())
    },
    bulkJobs: {
      totalJobs: bulkOps.length,
      activeJobs,
      completedJobs,
      completedWithErrorsJobs,
      failedJobs,
      totalCardsRendered,
      totalCardFailures
    },
    recentEmployees,
    alerts: alerts.slice(0, 5),
    filterOptions: {
      departments: extractFilterOptionNames(departmentBreakdown, ['Unassigned']),
      designations: extractFilterOptionNames(designationBreakdown, ['Unspecified']),
      locations: extractFilterOptionNames(locationBreakdown, ['Unassigned']),
      districts: extractFilterOptionNames(districtBreakdown, ['Unspecified']),
      states: extractFilterOptionNames(stateBreakdown, ['Unspecified'])
    },
    source: 'local_test_db'
  };
}

async function getAnalyticsOverview(ctx) {
  const { usePostgres, pool, readLocalDb } = ctx;
  const startedAt = Date.now();
  const payload = (usePostgres && pool)
    ? await getPostgresAnalyticsOverview(pool)
    : getLocalAnalyticsOverview(readLocalDb);

  return {
    ...payload,
    generatedAt: new Date().toISOString(),
    queryTimeMs: Date.now() - startedAt
  };
}

async function getSummaryMetrics(ctx) {
  const overview = await getAnalyticsOverview(ctx);
  return {
    ...overview.kpis,
    departmentBreakdown: overview.breakdowns.department,
    statusBreakdown: overview.breakdowns.status,
    cardsSummary: overview.cards,
    documentsSummary: overview.documents,
    bulkJobsSummary: overview.bulkJobs,
    recentEmployees: overview.recentEmployees,
    alerts: overview.alerts,
    filterOptions: overview.filterOptions,
    source: overview.source
  };
}

module.exports = {
  getAnalyticsOverview,
  getSummaryMetrics
};
