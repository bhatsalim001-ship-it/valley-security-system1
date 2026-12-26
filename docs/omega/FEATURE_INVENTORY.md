# Screen and workflow map

[Source inventory](SOURCE_INVENTORY.md) lists the static controls by file and line,
SQL declarations, environment names and dependencies. Rebuild with Python 3 from
the repository root and check with `python3 scripts/omega-inventory.py --check`.
Templates in views are included. The index row excludes the nine view sections. Dialog detection uses dialog tags,
roles and modal ID suffixes. Counts exclude ordinary links and dynamically
created controls. They measure declarations, not usability or test coverage.

| Surface | Actions and related data | Verification entry point |
| --- | --- | --- |
| Home, service and contact pages | Agency details, FAQs, call and email links, optional consent and public search data | seo, omega-home, omega-public-entry |
| Login, offline | Session login and offline fallback | audit-regression, omega4-layout |
| Register, upload-photo | Invitation, camera, crop, receipt, staff-issued photo link | omega-registration, onboarding portal, smart capture |
| Verification | QR verdict, card state and public profile | phase 5 and creator checks |
| Dashboard and shared inbox | Metrics, drill-down, submission preview, review, notices | omega-dashboard, omega-directory, omega-inbox and phase 8 |
| Employees | Filters, pages, selection, archive, status, profile tabs, document review | omega-status, omega-profile-dialog, omega-directory-recovery, omega-directory-writes and phase 3 |
| Deployments | Project editor, invitations, candidates, approval | deployment projects, deployment UI |
| Employee registration | Profile fields, documents, duplicate checks, portrait editor | omega-editor, omega-edit-conflicts, phase 3 and phase 9 |
| ID cards and templates | Selection, layouts, design versions, export, renew, print | omega-preview, omega-card-export, omega-card-zip, omega-card-permissions, omega-designer-output, phase 4, phase 6, print-sides |
| Employee record and reports | Record selection, previews and report tables | omega-preview, omega-reports, omega4-workflows, omega4-record-print and omega4-layout |
| Settings | Configuration, accounts, roles, audit trail and job viewer | phase 8 and security |

The Google verification file is a static ownership artifact. See ROUTE_INVENTORY.md
and SECURITY_REVIEW.md for server bindings. Client actions are constructed in
public/app.js, including employee rows, inbox decisions and project candidates.
See FINAL_REPORT.md for exercised journeys and DEPLOYMENT.md for remaining role and device checks.
