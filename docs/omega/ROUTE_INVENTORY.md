# HTTP surface

107 Express declarations from server.js, including a grouped public route. Lists the declared permission or entry flow.
See SECURITY_REVIEW for roles. Handler checks, project scope, feature flags, rate limits,
origin policy and site lock still apply. Static assets use protectHtmlPages and express.static.
Unmatched public HTML returns a non-indexable 404. API errors remain separate. See FEATURE_INVENTORY for HTML screens and hash navigation.

| Method | Path | Access or entry flow |
|---|---|---|
| GET | `/kill-switch` | Control session flow |
| POST | `/kill-switch/login` | Control session flow |
| POST | `/kill-switch/logout` | Control session flow |
| POST | `/kill-switch/set` | Control session flow |
| POST | `/kill-switch/toggle` | Control session flow |
| GET | `/IUST_Contacts.vcf` | employees:export |
| GET | `/IUST_Employees.csv` | employees:export |
| GET | `/login` | Public entry |
| GET | `/home.html`, `/home`, `/contact.html`, `/services`, `/verification` | Public aliases in publicRedirect, 301 for clean URLs |
| GET | `/services/security-guards`, `/services/manpower-outsourcing`, `/services/facility-management` | Public service catalogue |
| GET | `/contact` | Public office and enquiry details |
| GET | `/verification.html` | Public guide. Query-bearing card requests use private no-store HTML and separate API validation |
| GET | `/` | Session-dependent |
| GET | `/index.html` | Staff session |
| GET | `/assets/:file` | Public entry |
| GET | `/api/public/classifications` | Public entry |
| POST | `/api/public/register` | Public entry |
| POST | `/api/employees/:id/photo-invitation` | employees:update |
| GET | `/api/get-employee-by-token` | Photo invitation |
| POST | `/api/upload-photo-by-token` | Photo invitation |
| GET | `/api/notifications` | employees:read |
| POST | `/api/notifications/mark-read` | employees:read |
| GET | `/api/public/iust-vcf` | employees:export |
| GET | `/api/public/iust-csv` | employees:export |
| POST | `/api/login` | Public entry |
| POST | `/api/logout` | Public entry |
| GET | `/api/me` | Session |
| GET | `/api/roles` | users:manage |
| GET | `/api/users` | users:manage |
| POST | `/api/users` | users:manage |
| PUT | `/api/users/:id/role` | users:manage |
| PUT | `/api/users/:id/status` | users:manage |
| GET | `/api/audit-logs` | audit:read |
| GET | `/api/auth/google-client-id` | Public entry |
| POST | `/api/auth/google-login` | Public entry |
| GET | `/api/employees/:id/photo` | Staff or valid QR |
| GET | `/api/employees/default-avatar.svg` | Public entry |
| GET | `/api/employees/:id/signature` | employees:read_sensitive or cards:print |
| GET | `/api/employees/summary-metrics` | employees:read |
| GET | `/api/analytics/overview` | analytics:read |
| GET | `/api/reports/employees` | employees:read, masked preview |
| GET | `/api/reports/employees/export` | employees:export, audited CSV |
| GET | `/api/employees/:id/profile` | employees:read |
| GET | `/api/document-categories` | documents:read |
| GET | `/api/employees/:id/documents` | documents:read |
| POST | `/api/employees/:id/documents` | documents:write |
| POST | `/api/employees/:id/documents/:categoryCode/status` | documents:verify |
| PATCH | `/api/documents/:docUid/status` | documents:verify |
| POST | `/api/documents/:docUid/status` | documents:verify |
| GET | `/api/documents/:docUid/signed-url` | documents:read |
| GET | `/api/documents/:docUid/file` | Short-lived signed request |
| GET | `/api/employees/duplicates` | employees:read |
| POST | `/api/employees/duplicates/:flagId/resolve` | employees:update |
| GET | `/api/employees/:id` | Staff or verified QR projection |
| GET | `/api/db-status` | Session |
| GET | `/api/health` | Public entry |
| GET | `/api/employees` | employees:read |
| POST | `/api/employees` | employees:create |
| GET | `/api/settings/gemini-key` | ai:use |
| POST | `/api/settings/gemini-key` | settings:write |
| POST | `/api/ai/test-key` | ai:use |
| POST | `/api/employees/ocr` | employees:create |
| POST | `/api/employees/scan-form` | employees:create |
| POST | `/api/templates/generate-ai` | templates:write |
| PUT | `/api/employees/:id` | employees:update |
| POST | `/api/employees/:id/archive` | employees:status |
| DELETE | `/api/employees/:id` | employees:delete |
| POST | `/api/employees/bulk-delete` | employees:delete |
| POST | `/api/employees/bulk-status` | employees:status |
| GET | `/api/ai/dashboard-insights` | analytics:read |
| GET | `/api/classifications` | classifications:read |
| POST | `/api/classifications` | classifications:write |
| GET | `/api/templates` | templates:read |
| GET | `/api/templates/:id/versions` | templates:read |
| POST | `/api/templates` | templates:write |
| POST | `/api/templates/:id/duplicate` | templates:write |
| POST | `/api/templates/:id/set-default` | templates:write |
| POST | `/api/templates/:id/restore-version` | templates:write |
| POST | `/api/templates/:id/archive` | templates:write |
| DELETE | `/api/templates/:id` | templates:delete |
| POST | `/api/cards/export-pdf` | cards:print |
| POST | `/api/bulk-jobs` | cards:generate |
| GET | `/api/bulk-jobs` | cards:generate or cards:print or audit:read |
| GET | `/api/bulk-jobs/:jobId` | cards:generate or cards:print or audit:read |
| GET | `/api/bulk-jobs/:jobId/download` | cards:print |
| POST | `/api/cards/export-sheet-pdf` | cards:print |
| GET | `/api/resolve-official-name` | ai:use |
| GET | `/api/audit-departments` | ai:use |
| POST | `/api/rename-department` | classifications:write |
| GET | `/api/verify-card` | QR |
| GET | `/api/cards/verify` | QR |
| GET | `/api/employees/:id/cards` | cards:generate or employees:read_sensitive |
| POST | `/api/employees/:id/renew-card` | cards:renew |
| POST | `/api/employees/:id/replace-card` | cards:renew |
| POST | `/api/employees/:id/revoke-card` | cards:revoke |
| POST | `/api/cards/:cardId/revoke` | cards:revoke |
| GET | `/api/card-renewals` | cards:generate or employees:read_sensitive |
| GET | `/api/db` | db:export |
| POST | `/api/db/import` | db:import |
| GET | `/api/system-version` | Public entry |
| GET | `/api/lan-ip` | Session |
| GET | `/api/system-diagnostics` | audit:read |
| GET | `/api/public/project-info/:slug` | Public entry |
| GET | `/api/deployment-projects` | deployments:read |
| POST | `/api/deployment-projects` | deployments:write |
| GET | `/api/deployment-projects/:id` | deployments:read |
| PUT | `/api/deployment-projects/:id` | deployments:write |
| DELETE | `/api/deployment-projects/:id` | deployments:write |
| POST | `/api/deployment-projects/:id/bulk-approve` | deployments:approve |
| GET | `/api/deployment-projects/:id/export` | deployments:export |

The staff registration editor reads GET /api/employees/:id and returns its
ETag in If-Match on PUT or DELETE. For a pending review it also supplies
?pendingOnly=true. Missing review preconditions yield 428, changed versions
yield 412 and a current but ineligible registration yields 409.
