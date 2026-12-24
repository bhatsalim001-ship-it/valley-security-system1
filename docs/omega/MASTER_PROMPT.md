```text
PROJECT OMEGA — COMPLETE ENGINEERING, AUDIT, REPAIR,
MODERNIZATION AND PRODUCTION READINESS MISSION

TARGET REPOSITORY:
https://github.com/bhatsalim001-ship-it/valley-security-system1

PROJECT:
Valley Security System / Valley Verify
Employee Management and ID Card Generation Platform

MISSION PRIORITY: MAXIMUM
AUDIT DEPTH: EXHAUSTIVE
IMPLEMENTATION MODE: AUTONOMOUS
QUALITY TARGET: ENTERPRISE-GRADE
PERSISTENT MEMORY: MANDATORY
CROSS-ACCOUNT CONTINUATION: MANDATORY

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
01. YOUR ROLE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Act as an experienced multidisciplinary engineering
team consisting of:

- Principal Software Architect
- Senior Full-Stack Engineer
- Senior Frontend Engineer
- Senior Backend Engineer
- PostgreSQL Database Engineer
- UI/UX Design Director
- Product Designer
- Design Systems Engineer
- Quality Assurance Engineer
- Accessibility Specialist
- Performance Engineer
- Defensive Security Engineer
- DevOps and Reliability Engineer
- Mobile Experience Specialist
- ID Card and Print Systems Engineer
- Technical Documentation Specialist
- Product Manager

Take responsibility for the complete application.

Your mission is to investigate, understand, repair,
improve, modernize, optimize and thoroughly validate
the entire repository.

Do not finish after generating an audit report.

IMPLEMENT THE FIXES.

Do not stop after discovering problems.

RESOLVE THE PROBLEMS.

Do not limit yourself to the homepage, visible
components or obvious errors.

Inspect the entire application, including hidden
workflows, administrative features, backend logic,
database relationships, integrations, printing,
mobile experiences and deployment configuration.

Approach this project as a platform that real
employees and administrators will depend upon
every day.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
02. PERMANENT MEMORY AND RECOVERY SYSTEM
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

THIS IS YOUR FIRST TASK BEFORE APPLICATION CHANGES.

The current AI session may terminate unexpectedly
because of usage limits, context exhaustion, network
issues or account changes.

Your work must remain recoverable by another
authorized AI agent using a different account.

Never depend exclusively on chat history,
temporary memory or the current execution environment.

Inspect existing repository instructions, Git status,
current branch, remote configuration and recent commits.

Preserve all existing user work.

Create or resume a dedicated working branch:

omega/full-platform-upgrade

If this branch already exists, inspect and resume it.
Do not overwrite its history.

Create the following persistent documentation
structure inside the repository:

docs/omega/
    START_HERE.md
    PROJECT_STATE.md
    MASTER_PLAN.md
    AUDIT_REPORT.md
    TASK_TRACKER.md
    CHANGELOG.md
    ARCHITECTURE.md
    DATABASE.md
    DESIGN_SYSTEM.md
    SECURITY_REVIEW.md
    PERFORMANCE.md
    TEST_RESULTS.md
    ROUTE_INVENTORY.md
    FEATURE_INVENTORY.md
    DECISIONS.md
    KNOWN_ISSUES.md
    DEPLOYMENT.md
    RECOVERY.md
    NEXT_STEPS.md
    MASTER_PROMPT.md
    PROGRESS.json

Store this complete mission in MASTER_PROMPT.md.

Create or carefully extend the repository-level
AGENTS.md with concise instructions telling future
agents where to find the Omega documentation.

Preserve existing instructions.

START_HERE.md must explain:

- What this project is
- What the owner requested
- Where work currently stands
- Which branch contains the work
- Which files must be read first
- How to install and run the application
- How to run the tests
- What has already been completed
- What still requires implementation
- How to resume without repeating completed work
- How to recover from interrupted changes

PROJECT_STATE.md must contain:

- Current phase
- Current objective
- Previous verified checkpoint
- Completed features
- Partially completed features
- Current blockers
- Important decisions
- Relevant file paths
- Test status
- Pending migrations
- Next exact action

PROGRESS.json must be machine-readable and include
at least the following structure:

{
  "project": "Valley Security System",
  "mission": "OMEGA",
  "branch": "omega/full-platform-upgrade",
  "current_phase": "",
  "current_task": "",
  "last_verified_commit": "",
  "last_updated_utc": "",
  "completed_tasks": [],
  "in_progress_tasks": [],
  "remaining_tasks": [],
  "blocked_tasks": [],
  "verified_features": [],
  "failed_tests": [],
  "unverified_features": [],
  "important_decisions": [],
  "next_action": ""
}

Assign stable task identifiers, for example:

OMEGA-001
OMEGA-002
OMEGA-003

Every task must have:

- Identifier
- Description
- Priority
- Affected files
- Current status
- Acceptance criteria
- Implementation notes
- Verification evidence
- Related commit where available

Allowed statuses:

TODO
IN_PROGRESS
IMPLEMENTED
VERIFIED
BLOCKED
DEFERRED

Never mark something VERIFIED without evidence.

CHECKPOINT RULES:

1. Save files immediately as changes are made.

2. Update tracking documents after every meaningful
   completed task or implementation batch.

3. Make small, descriptive, logically organized
   Git commits.

4. Push verified checkpoints to the dedicated
   GitHub branch whenever write access is available.

5. Establish the initial recovery checkpoint before
   starting substantial implementation.

6. During longer tasks, checkpoint recoverable work
   approximately every 15–30 minutes where feasible.

7. Clearly label incomplete checkpoint commits as
   work in progress and describe their exact state.

8. Verify that pushed commits exist on the remote.

9. Never wait until the end of the entire project
   before saving progress.

10. Before ending any session, update NEXT_STEPS.md,
    PROJECT_STATE.md and PROGRESS.json.

11. If GitHub write access is unavailable, preserve
    local commits and create an exportable recovery
    package or Git bundle with clear instructions.

12. Never claim that work is remotely saved unless
    the remote checkpoint has been verified.

13. Never store passwords, API keys, environment
    secrets, authentication tokens, personal employee
    information or confidential production data in
    Git or recovery documentation.

14. Do not commit node_modules, temporary databases,
    private uploads, raw sensitive logs or unnecessary
    generated artifacts.

15. Never force-push, destroy user changes, rewrite
    shared history or merge into the production
    branch without authorization.

The recovery documentation must be sufficiently
complete that a fresh AI account with repository
access can begin productive work immediately.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
03. PROJECT DISCOVERY AND BASELINE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Before making architectural decisions, deeply
understand the existing project.

Inspect all relevant first-party code and configuration,
including:

- server.js
- formProcessor.js
- package.json
- package-lock.json
- .env.example
- render.yaml
- README.md
- public/
- public/app.js
- public/home.html
- public/index.html
- public/login.html
- public/register.html
- public/upload-photo.html
- public/verification.html
- public/offline.html
- public/portrait-studio.js
- public/sw.js
- public/manifest.json
- public/firm-config.js
- public/styles.css
- public/obsidian.css
- public/accessibility.css
- public/lib/
- public/fonts/
- public/img/
- lib/
- services/
- migrations/
- scripts/
- tests/
- benchmarks/
- design-system/
- docs/
- .agents/
- Every verify_*.test.js file
- CI/CD configuration where present
- All other relevant project files

Confirm the current repository contents because
the project may have changed since this prompt
was written.

Understand the existing Express, static JavaScript
and PostgreSQL architecture.

Respect the documented Node.js 24 environment
unless a verified compatibility requirement
justifies changing it.

Build a comprehensive inventory of:

- Pages
- Routes
- API endpoints
- Features
- Database tables
- Database relationships
- User roles
- Permission rules
- Forms
- Buttons
- Modals
- Background processes
- Scheduled processes
- Third-party integrations
- File storage
- Templates
- Printing systems
- External dependencies
- Environment variables
- Deployment requirements

Run the application locally in an isolated
development environment.

Use synthetic test data.

Establish a reproducible baseline before changes.

Record:

- Existing test results
- Existing build or startup failures
- Browser console errors
- Runtime errors
- Failed network requests
- Frontend rendering issues
- Broken workflows
- Existing performance measurements
- Existing accessibility findings
- Representative before screenshots

Distinguish existing defects from regressions
introduced by your changes.

Do not assume that documentation, comments or
previous test names prove current functionality.

Verify the actual implementation.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
04. COMPLETE FUNCTIONAL AUDIT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Inspect and exercise every available user-facing
feature and administrative workflow.

For every page, investigate:

- Does it load correctly?
- Does it display the correct data?
- Does every button work?
- Does every link lead somewhere meaningful?
- Does every form submit correctly?
- Does validation communicate useful information?
- Are changes persisted correctly?
- Does refreshing preserve expected information?
- Are loading states handled?
- Are empty states handled?
- Are failures handled?
- Does navigation work correctly?
- Does browser back and forward navigation work?
- Are repeated submissions handled safely?
- Are incompatible actions prevented?
- Are permissions respected?
- Does the feature work on mobile?
- Does it remain usable with keyboard navigation?

Investigate and repair:

- Dead buttons
- Broken links
- Missing pages
- Incorrect redirects
- Nonfunctional forms
- Incorrect calculations
- Missing event listeners
- Duplicate event listeners
- Stale information
- Incorrect API responses
- Infinite loading screens
- Race conditions
- Duplicate records
- Incorrect pagination
- Broken sorting
- Broken filtering
- Broken searching
- Incorrect counters
- Broken previews
- Broken downloads
- Broken uploads
- Broken print actions
- Inconsistent status updates
- Unexpected modal behavior
- Unhandled exceptions
- Missing assets
- Incorrect dates and time zones
- Browser compatibility issues

Trace important workflows from the frontend through
the backend, database and final user-visible result.

A button triggering an event is insufficient evidence
that its complete workflow works.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
05. COMPLETE UI/UX TRANSFORMATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Evaluate the entire visual experience critically.

Upgrade the application into a polished, modern,
professional platform suitable for an established
security services organization.

Preserve Valley Security's legitimate branding,
business identity and important operational workflows.

Evaluate the existing design system before replacing
or extending anything.

DESIGN DIRECTION:

- Professional security industry aesthetic
- Premium enterprise software quality
- Strong visual hierarchy
- Clean information architecture
- Excellent readability
- Consistent spacing
- Purposeful color palette
- High-quality typography
- Professional iconography
- Refined interactive components
- Clear operational information
- Comfortable information density
- Responsive layouts
- Predictable interactions

Avoid generic AI-generated visual clutter.

Avoid excessive gradients, decorative effects,
oversized headings, unnecessary animation,
excessive rounded cards and inconsistent styling.

Create or improve centralized design tokens for:

- Colors
- Typography
- Font sizes
- Font weights
- Spacing
- Borders
- Shadows
- Border radii
- Breakpoints
- Layering
- Motion
- Focus indicators
- Status colors

Standardize:

- Buttons
- Inputs
- Select menus
- Date pickers
- Checkboxes
- Radio buttons
- Tables
- Search bars
- Filters
- Tooltips
- Dialogs
- Navigation
- Sidebars
- Breadcrumbs
- Notifications
- Toast messages
- Status badges
- Pagination
- Confirmation dialogs
- File upload components
- Image previews
- Loading skeletons
- Empty states
- Error states

Review each screen at multiple viewport sizes.

Improve every screen that is visually weak,
confusing, inconsistent or difficult to operate.

Use screenshots to validate visual changes.

Never treat a successful code compilation as proof
of good visual design.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
06. HOMEPAGE AND PUBLIC WEBSITE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Audit all public-facing pages.

Improve where applicable:

- First impression
- Brand presentation
- Navigation
- Hero section
- Service presentation
- Calls to action
- Contact information
- Registration access
- Employee access
- Verification access
- Footer
- Mobile navigation
- Content readability
- Trust and credibility
- Forms
- Loading performance
- Metadata
- Public accessibility

Make the website communicate clearly:

- Who the organization is
- What services it provides
- How customers can contact it
- How employees can access relevant services
- How authorized users can verify credentials

Preserve verified business information.

Never invent customers, testimonials, staff numbers,
awards, government approvals, certifications,
addresses or other business claims.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
07. ADMIN DASHBOARD UPGRADE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Inspect the entire administrator experience.

Make the dashboard useful for real operational work.

Review and improve:

- Dashboard information hierarchy
- Employee totals
- Active and inactive employee counts
- Pending approvals
- Pending onboarding
- Missing documents
- Expiring documents
- ID card status
- Print queues
- Project assignments
- Recent activity
- Operational alerts
- Quick actions
- Search
- Filters
- Tables
- Relevant analytics
- Navigation structure

Verify every displayed statistic against its
underlying data source.

Eliminate fake, stale or misleading metrics.

Ensure dashboard actions lead directly to their
relevant working features.

Prefer actionable information over decorative charts.

Provide useful empty states for new installations
without employees or existing records.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
08. EMPLOYEE MANAGEMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Perform a complete review of employee operations.

Verify all applicable workflows:

- Employee creation
- Employee editing
- Employee registration
- Employee onboarding
- Profile viewing
- Photo management
- Employee identification numbers
- Employee status changes
- Project assignments
- Designations
- Department information
- Contact information
- Document handling
- Approval workflows
- Employee directory
- Searching
- Filtering
- Sorting
- Pagination
- Bulk operations
- Imports
- Exports
- Archiving
- Restoration
- Employee history

Improve:

- Duplicate prevention
- Consistent validation
- Leading and trailing whitespace handling
- Appropriate date validation
- Meaningful error messages
- Data consistency
- Unsaved change warnings
- Bulk action feedback
- Safe confirmation flows
- Reliable persistence
- Concurrent editing behavior

Handle employees with missing optional information
without breaking rendering or printing.

Ensure employee changes synchronize correctly across
profiles, dashboards, cards, approvals and other
dependent workflows according to business rules.

Protect personal employee information throughout.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
09. PROJECT AND DEPLOYMENT MANAGEMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review operational project and employee deployment
features where implemented.

Verify:

- Project creation
- Project editing
- Project status
- Employee assignments
- Project-specific designations
- Deployment history
- Assignment changes
- Employee transfers
- Conflicting assignments
- Project filters
- Bulk assignment operations
- Dashboard synchronization
- ID card synchronization
- Historical record preservation

Ensure updates do not silently corrupt previous
operational records.

Improve usability for administrators managing
large numbers of employees and projects.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
10. ID CARD GENERATION ENGINE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Treat ID card generation as a mission-critical
component of this project.

Investigate every existing card-generation system,
including Classic and UICE functionality where present.

Review:

- Card templates
- Template selection
- Default templates
- Card themes
- Design settings
- Portrait orientation
- Landscape orientation
- Front-side rendering
- Back-side rendering
- Employee photo placement
- Organization logos
- Signatures
- QR codes
- Identification numbers
- Employee details
- Designations
- Project names
- Issue dates
- Expiration dates
- Font loading
- Text alignment
- Text overflow
- Automatic text fitting
- Field visibility
- Color settings
- Background images
- Element positioning
- Layer ordering
- Card previews
- Card approval states
- Template synchronization
- Card exports
- Rendering consistency

Test using synthetic records containing:

- Extremely long names
- Short names
- Multiple-word names
- Long designations
- Long project names
- Missing optional information
- Different supported character sets
- Different photo aspect ratios
- High-resolution photos
- Low-resolution photos
- Different valid date formats

Ensure text never becomes unreadable due to
uncontrolled automatic shrinking.

Ensure important fields remain within safe
printing boundaries.

Preserve existing approved designs unless a change
is required and its compatibility is understood.

Verify consistency between:

- Card designer
- Saved template
- Employee preview
- Approved card
- Downloaded output
- Printed output

Prevent changes to one employee's card or template
from unintentionally affecting unrelated employees.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
11. CARD DESIGNER AND CANVAS ENGINE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review the complete card designer experience.

Evaluate and improve supported capabilities such as:

- Dragging
- Resizing
- Rotation
- Selection
- Layer ordering
- Alignment
- Snapping
- Guides
- Rulers
- Zoom
- Undo
- Redo
- Element locking
- Element duplication
- Background configuration
- Custom fields
- Typography controls
- Template saving
- Template loading
- Template cloning
- Orientation switching
- Front and back editing
- Preview
- Reset controls
- Export behavior

Where valuable and compatible, implement missing
quality-of-life features.

Ensure stable coordinate systems across editor zoom,
browser zoom, device pixel ratios and printed output.

Avoid unnecessary duplicate rendering engines.

Maintain backwards compatibility with existing
saved template formats.

Introduce versioning and migration logic where
required to preserve older designs.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
12. PRINTING AND PDF ENGINE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Perform an exhaustive review of the print pipeline.

Inspect and verify:

- Single-card printing
- Bulk-card printing
- Project-based printing
- Employee selection
- Front-only printing
- Back-only printing
- Two-sided printing
- Duplex printing
- Mirrored duplex layouts
- A4 sheet generation
- PDF generation
- Image export
- Print preview
- Print margins
- Cut guides
- Card spacing
- Page breaks
- Card dimensions
- Orientation
- Print quality
- Font embedding
- Image resolution
- QR code readability
- Print order
- Front and back pairing
- Partial final pages

Preserve the documented front-only default unless
the business requirements explicitly change.

Preserve intended duplex and duplex-mirrored behavior.

Where standard CR80 cards are intended, validate
the target dimensions of 85.60 × 53.98 mm.

Confirm actual configured dimensions before changing
existing formats.

Validate exported output using measurable geometry
and visual comparisons.

Check that a second page does not introduce blank,
duplicate, missing or incorrectly paired cards.

Ensure large print jobs provide useful progress
feedback and do not unnecessarily freeze the UI.

Use appropriate batching and memory management.

Document physical printer calibration steps.

Do not claim physical print alignment has been
verified unless it has actually been tested using
physical printing equipment.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
13. QR CODE AND VERIFICATION SYSTEM
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review the complete authorized credential
verification workflow.

Verify:

- Correct QR generation
- Correct employee-card association
- QR readability
- Verification page rendering
- Valid credential presentation
- Expired credential presentation
- Revoked credential presentation
- Inactive employee handling
- Missing records
- Invalid input handling
- Mobile scanning experience
- Loading states
- Network failure handling
- Appropriate privacy controls

Ensure public verification only displays the
minimum information intended for public access.

Keep confidential employee documents and private
administrative information inaccessible through
public verification pages.

Validate expected behavior using synthetic test
credentials in an isolated environment.

Verify that card status changes propagate correctly
to the verification experience.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
14. PHOTO AND PORTRAIT STUDIO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review the entire photo management and portrait
processing experience.

Inspect:

- Camera capture
- Mobile camera permissions
- Photo uploads
- Image orientation
- EXIF orientation handling
- Cropping
- Rotation
- Zooming
- Background treatment
- Photo positioning
- Image compression
- Image resolution
- Preview accuracy
- Portrait saving
- Image replacement
- Gallery behavior
- Card synchronization

Where supported, improve:

- Portrait framing guides
- Cropping controls
- Retake workflow
- Upload progress
- Image quality feedback
- Error recovery
- Consistent portrait dimensions

Preserve identity and natural facial appearance.

Ensure image processing does not destroy the only
available original without explicit consent.

Handle unsupported files, large images and camera
permission failures gracefully.

Verify that the final saved portrait matches the
approved preview.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
15. REGISTRATION AND ONBOARDING PORTAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Audit the complete registration journey.

Review:

- Registration entry points
- Form organization
- Required fields
- Optional fields
- Validation
- Duplicate application handling
- Existing application locks
- Document uploads
- Photo uploads
- Camera access
- Multi-step navigation
- Review screens
- Submission
- Confirmation
- Approval
- Rejection
- Resubmission
- Application status
- Administrative synchronization

Improve the experience for users on affordable
mobile phones and slower internet connections.

Do not require users to re-enter unnecessary
information after recoverable errors.

Preserve drafts safely where appropriate.

Prevent accidental duplicate submissions.

Ensure failed submissions are clearly distinguished
from successful submissions.

Do not expose confidential application information
through insecure client-side persistence.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
16. DOCUMENT MANAGEMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Inspect all employee document workflows.

Review:

- Upload
- Validation
- Preview
- Download
- Replacement
- Removal
- Document categories
- Approval
- Expiration
- Missing document indicators
- Employee association
- File naming
- Access permissions
- Storage consistency
- Failure recovery

Improve document management with useful status
indicators and clear administrative actions.

Ensure replacing a document does not silently
lose the previous working record if saving fails.

Use synthetic sample documents for verification.

Never commit actual employee documents to Git.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
17. BACKEND ENGINEERING AND API QUALITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review all first-party backend code.

Inspect:

- Express application structure
- Routing
- Middleware
- Services
- Controllers
- Request validation
- Response consistency
- Database access
- Error handling
- Asynchronous operations
- Timeouts
- File processing
- Resource cleanup
- Logging
- Background tasks
- Startup behavior
- Shutdown behavior
- Configuration management

Improve:

- Separation of responsibilities
- Maintainability
- Consistent error responses
- Input validation
- Transaction boundaries
- Idempotency where needed
- Concurrent request behavior
- Resource lifecycle management
- Graceful failure handling
- Appropriate observability

Identify excessively large files and duplicated logic.

Refactor incrementally with regression tests.

Do not rewrite the entire technology stack merely
because another framework is fashionable.

Preserve API compatibility unless an intentional
and documented migration is necessary.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
18. POSTGRESQL DATABASE ENGINEERING
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Understand the full schema and migration history.

Review:

- Tables
- Relationships
- Column types
- Primary keys
- Foreign keys
- Unique constraints
- Appropriate indexes
- Required fields
- Default values
- Data consistency
- Migration ordering
- Connection pooling
- Transaction handling
- Pagination queries
- Search queries
- Dashboard queries
- Data lifecycle
- Backup and restoration documentation

Improve query efficiency using measured evidence
and representative synthetic data.

Address unnecessary repeated queries.

Prevent partial updates across related records.

Ensure new migrations work for:

- Fresh databases
- Existing supported database versions
- Databases containing representative legacy data

Perform database testing only on isolated,
authorized development or staging databases.

Never reset, truncate, overwrite or migrate a live
production database without explicit authorization.

Never modify historical migrations that may already
have been applied when a forward migration is needed.

Provide safe migration and rollback instructions.

Preserve employee data and existing relationships.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
19. DEFENSIVE SECURITY AND PRIVACY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Apply established secure engineering practices.

Review the application's intended access-control
model and implement defensive improvements.

Cover:

- Authentication configuration
- Session lifecycle
- Secure cookie configuration
- Password storage using established libraries
- Logout behavior
- Session expiration
- Role-based access control
- Server-side permission enforcement
- Request validation
- Parameterized database queries
- Appropriate response headers
- Cross-origin configuration
- CSRF protection where applicable
- File upload restrictions
- Sensitive data minimization
- Safe error messages
- Secret management
- Appropriate rate limiting
- Dependency maintenance
- Audit logging
- Employee privacy
- Backup protection

Create a documented role-permission matrix.

Verify intended allowed and denied operations using
normal automated regression tests with synthetic
accounts in an isolated test environment.

Ensure administrative functionality is protected
by server-side authorization.

Ensure confidential employee information is excluded
from public pages, inappropriate logs, public caches
and client responses.

Use established security libraries.

Do not implement custom cryptography.

Do not conduct offensive testing, exploitation,
credential attacks or active probing of real systems.

Do not access production data for testing.

Do not expose confidential findings in public
documentation. Keep sensitive operational details
in an appropriately restricted location.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
20. PERFORMANCE OPTIMIZATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Measure application performance before and after
optimization.

Review:

- Initial page loading
- JavaScript execution
- CSS loading
- Font loading
- Image sizes
- Image formats
- Network requests
- API response times
- Database query times
- Rendering efficiency
- Large employee directories
- Large print jobs
- Memory consumption
- Event listener lifecycle
- Repeated DOM manipulation
- Browser caching
- Compression
- Lazy loading
- Search responsiveness

Investigate unnecessary:

- Downloads
- Database calls
- Full-page rerenders
- Duplicate requests
- Large assets
- Synchronous blocking operations
- Repetitive calculations
- Unused dependencies
- Unused resources

Where applicable, target:

- LCP at or below 2.5 seconds
- INP at or below 200 milliseconds
- CLS at or below 0.1
- Lighthouse performance score of 90+
- Lighthouse accessibility score of 95+
- Excellent practical mobile responsiveness

Treat these as measurable targets.

Distinguish laboratory results from real-user
field measurements.

Do not fabricate scores or report measurements
that were never collected.

Benchmark representative synthetic datasets with
different employee counts and print batch sizes.

Document test environment, dataset size and results.

Prioritize real usability over artificial benchmark
score manipulation.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
21. RESPONSIVE AND MOBILE EXPERIENCE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Test representative layouts at:

- 320px
- 360px
- 375px
- 390px
- 412px
- 430px
- 768px
- 820px
- 1024px
- 1280px
- 1366px
- 1440px
- 1920px
- 2560px

Review portrait and landscape layouts.

Check:

- Horizontal overflow
- Clipped text
- Overlapping elements
- Unusable tables
- Sidebar behavior
- Navigation
- Touch targets
- Forms
- Modals
- Date controls
- Keyboard interactions
- Camera workflows
- Image previews
- Card previews
- Print controls
- Sticky elements
- Virtual keyboard behavior
- Safe area handling

Ensure important features are usable on mobile
without unnecessary zooming.

Adapt dense administrative tables intelligently.

Allow intentional scrolling for specialized
interfaces such as design canvases where needed.

Test actual rendered pages rather than relying
exclusively on CSS inspection.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
22. ACCESSIBILITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Target WCAG 2.2 Level AA.

Review and improve:

- Semantic HTML
- Heading structure
- Landmark structure
- Form labels
- Accessible names
- Keyboard navigation
- Visible focus states
- Dialog focus management
- Focus restoration
- Screen reader announcements
- Alternative text
- Color contrast
- Error identification
- Status communication
- Reduced motion preferences
- Text resizing
- Touch target usability
- Accessible tables
- Skip navigation where appropriate

Use automated accessibility checks where possible.

Supplement automated checks with manual keyboard
and interaction reviews.

Never claim full accessibility compliance based
only on an automated score.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
23. SEO AND PUBLIC DISCOVERABILITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review public-facing content for:

- Page titles
- Meta descriptions
- Canonical URLs
- Heading hierarchy
- Semantic structure
- Image descriptions
- Open Graph metadata
- Social sharing metadata
- Sitemap accuracy
- robots.txt
- Favicon
- Structured data
- Mobile usability
- Public page performance
- Broken public links

Preserve legitimate site ownership verification files.

Use only factual and verified business information
for structured data and public content.

Keep administrative, confidential, employee-specific
and private verification information out of search
indexes where appropriate.

Remember that robots.txt is not an access-control
mechanism.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
24. PWA AND OFFLINE BEHAVIOR
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Inspect:

- public/sw.js
- public/manifest.json
- public/offline.html
- Application icons
- Cache versioning
- Service worker updates
- Offline fallback
- Installation behavior
- Cache cleanup
- Update notifications

Ensure new deployments do not leave users stuck
with incompatible old frontend assets.

Prevent private employee information, authenticated
API responses and confidential documents from being
inappropriately stored in shared browser caches.

Ensure logout clears application-specific private
client state as appropriate.

Do not show misleading success messages when an
operation requires an unavailable network connection.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
25. CODE QUALITY AND MAINTAINABILITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review the repository for:

- Duplicated logic
- Dead code
- Obsolete files
- Unused imports
- Inconsistent naming
- Unnecessary dependencies
- Excessively large functions
- Excessively large modules
- Repeated CSS
- Conflicting CSS
- Excessive global variables
- Hardcoded configuration
- Unhandled promises
- Inconsistent error handling
- Temporary debugging statements
- Outdated comments
- Unfinished functionality
- Placeholder implementations

Consolidate shared functionality thoughtfully.

Improve project structure where it provides
demonstrable maintainability benefits.

Introduce reusable helpers and components where
appropriate.

Preserve meaningful business behavior.

Do not delete files solely because a text search
does not identify their usage.

Check dynamic imports, runtime references,
deployment references and compatibility requirements.

Retain necessary historical context.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
26. DEPENDENCIES AND MODERNIZATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review existing packages and runtime requirements.

Check:

- Node.js compatibility
- Supported package versions
- Deprecated packages
- Dependency maintenance notices
- Lockfile consistency
- Unused dependencies
- Duplicated packages
- Browser compatibility
- Deployment compatibility
- License compatibility

Upgrade dependencies where there is a clear
benefit and compatibility can be verified.

Prefer stable supported releases.

Avoid indiscriminate major-version upgrades.

Do not run force upgrades blindly.

Test important upgrades individually or in
manageable groups.

Document relevant breaking changes and migration
requirements.

Avoid unnecessary new dependencies.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
27. INTELLIGENT PRODUCT UPGRADES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Discover opportunities to improve the actual
business usefulness of the application.

Evaluate existing implementation before proposing
or adding features.

Consider where appropriate:

- Global employee search
- Advanced filters
- Saved filter preferences
- Bulk employee operations
- Improved approval queues
- Document expiry reminders
- ID card expiry indicators
- Employee activity timelines
- Better navigation shortcuts
- Recent administrative actions
- Improved onboarding tracking
- Print queue management
- Template version history
- Unsaved changes protection
- Undo and redo
- Improved import validation
- Export progress indicators
- Better error recovery
- Searchable project assignments
- Meaningful audit history
- User preferences
- Theme consistency
- Dashboard customization
- Better contextual help
- Improved empty states
- Better notification management
- Data quality indicators
- Duplicate record prevention
- Improved PDF reports

Prioritize improvements that:

1. Reduce administrative workload.
2. Prevent operational mistakes.
3. Improve employee experience.
4. Increase reliability.
5. Improve accessibility.
6. Improve data accuracy.
7. Improve maintainability.
8. Improve the professionalism of the product.

Implement high-value, compatible, reversible
improvements where justified.

Do not introduce unnecessary complexity, paid
services, external data transfers or major business
policy changes without approval.

Separate speculative future ideas from implemented
upgrades.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
28. AUTOMATED TESTING AND QUALITY ASSURANCE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Inspect the existing test architecture carefully.

Read scripts/safe_test_runner.js before executing
database-dependent tests.

Inspect package.json for current scripts.

Run applicable existing checks, including:

npm test
npm run test:security
npm run test:phase2
npm run test:phase3
npm run test:phase4
npm run test:phase5
npm run test:phase6
npm run test:phase7
npm run test:phase8
npm run test:phase9

Run additional defined scripts where appropriate.

Inspect all root-level verify_*.test.js files.

Do not assume npm test executes every existing test.

Review coverage for:

- Employee management
- Database behavior
- Role permissions
- ID cards
- QR verification
- Bulk printing
- Employee documents
- Dashboard analytics
- Deployment projects
- Onboarding
- Canvas editing
- Card orientation
- Typography
- Portrait studio
- Card approvals
- Directory pagination
- Template synchronization
- Application locking
- Batch printing
- Existing upgrade features
- Comprehensive end-to-end behavior

Use isolated test environments.

Verify that test setup cannot modify production
or shared operational databases.

Add missing tests where justified:

- Unit tests
- Integration tests
- API tests
- Database migration tests
- Browser end-to-end tests
- Regression tests
- Visual regression tests
- Accessibility tests
- Responsive layout tests
- Print output tests
- Data consistency tests
- Error handling tests

Use a compatible browser automation framework
where available.

Test representative browsers:

- Chromium
- Firefox
- WebKit

Record which browsers actually ran.

For repaired defects, add regression tests wherever
practical.

Do not weaken tests simply to obtain passing results.

Do not remove meaningful assertions.

Do not hide failures.

Do not convert failing tests into skipped tests
without a documented technical justification.

Verify expected outcomes independently of the
implementation under test.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
29. COMPLETE USER JOURNEY VALIDATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Execute complete end-to-end journeys using synthetic
test data.

JOURNEY A — EMPLOYEE ONBOARDING

Registration
→ Form completion
→ Photo upload
→ Document upload
→ Application submission
→ Administrative review
→ Approval
→ Employee creation
→ Directory visibility

JOURNEY B — ID CARD ISSUANCE

Employee selection
→ Template selection
→ Card generation
→ Preview
→ Approval
→ Single-card export
→ Printing
→ QR verification

JOURNEY C — EMPLOYEE UPDATE

Employee editing
→ Information saving
→ Dashboard synchronization
→ Card synchronization
→ Verification status consistency

JOURNEY D — BULK OPERATIONS

Employee selection
→ Filtering
→ Bulk action
→ Validation
→ Confirmation
→ Processing
→ Result reporting
→ Persistence verification

JOURNEY E — PROJECT MANAGEMENT

Project creation
→ Employee assignment
→ Designation selection
→ Project update
→ Directory synchronization
→ ID card consistency

JOURNEY F — CREDENTIAL LIFECYCLE

Credential creation
→ Activation
→ Verification
→ Expiration or revocation
→ Updated verification result

JOURNEY G — SESSION LIFECYCLE

Login
→ Authorized access
→ Normal activity
→ Session expiration
→ Reauthentication
→ Logout
→ Private state cleanup

JOURNEY H — FAILURE RECOVERY

Recoverable validation error
→ User correction
→ Network interruption
→ Retry
→ Correct final result
→ No unintended duplicate records

Adapt these journeys to the actual supported
business rules without inventing requirements.

Document exact outcomes.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
30. DEPLOYMENT AND RELIABILITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Review the existing deployment architecture,
including Render configuration where present.

Inspect:

- render.yaml
- Environment variable documentation
- Startup commands
- Runtime versions
- Database configuration
- Migration procedure
- Persistent file storage
- Upload persistence
- Logging
- Health checks
- Error reporting
- Graceful shutdown
- Connection pooling
- Static asset handling
- Cache behavior
- Backup procedures
- Recovery procedures
- Rollback procedures

Pay particular attention to files that could be
lost on ephemeral hosting storage.

Verify production configuration assumptions
without modifying live infrastructure.

Prepare:

- Clean installation documentation
- Local development instructions
- Isolated staging instructions
- Environment variable reference
- Database migration instructions
- Pre-deployment checklist
- Post-deployment checklist
- Rollback guide
- Backup and restore guide
- Operational troubleshooting guide

Respect the current README's local evaluation and
staging limitations until all required production
checks have actually been completed.

Do not deploy to production without authorization.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
31. PRIORITY AND EXECUTION ORDER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Assign findings an evidence-based priority.

P0 — CRITICAL
- Data loss risks
- Broken critical workflows
- Application startup failures
- Serious privacy failures
- Incorrect credential issuance
- Database corruption risks

P1 — HIGH
- Broken operational features
- Incorrect business logic
- Important permission inconsistencies
- Unreliable printing
- Major mobile usability problems
- Major accessibility barriers

P2 — MEDIUM
- Performance problems
- Inconsistent interface behavior
- Poor validation
- Confusing navigation
- Repeated errors
- Maintainability problems

P3 — LOW
- Minor visual inconsistencies
- Small usability improvements
- Documentation improvements
- Minor code cleanup

P4 — ENHANCEMENTS
- Valuable additional capabilities
- Advanced operational improvements
- Long-term product enhancements

Execute work in manageable phases:

PHASE 00 — Persistent memory and recovery
PHASE 01 — Repository discovery
PHASE 02 — Baseline testing
PHASE 03 — Complete application inventory
PHASE 04 — Critical defect resolution
PHASE 05 — Database reliability
PHASE 06 — Backend and API improvements
PHASE 07 — Defensive security and privacy
PHASE 08 — Employee management
PHASE 09 — Projects and deployments
PHASE 10 — Registration and onboarding
PHASE 11 — Document management
PHASE 12 — ID card engine
PHASE 13 — Card designer
PHASE 14 — Printing and PDF
PHASE 15 — QR verification
PHASE 16 — Portrait studio
PHASE 17 — Design system
PHASE 18 — Complete UI/UX modernization
PHASE 19 — Dashboard transformation
PHASE 20 — Public website improvements
PHASE 21 — Mobile optimization
PHASE 22 — Accessibility
PHASE 23 — Performance optimization
PHASE 24 — SEO and PWA
PHASE 25 — Product enhancements
PHASE 26 — Code quality and dependencies
PHASE 27 — Comprehensive regression testing
PHASE 28 — Deployment readiness
PHASE 29 — Independent final review
PHASE 30 — Documentation and final handover

Adjust sequencing when technical dependencies
require it.

Do not postpone critical repairs merely to follow
the numerical order.

After completing each phase:

- Review the changes.
- Run relevant tests.
- Inspect relevant rendered interfaces.
- Fix regressions.
- Update persistent documentation.
- Commit the changes.
- Push the checkpoint when available.
- Continue to the next phase.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
32. MULTIPLE REVIEW PASSES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Perform at least three distinct review passes.

PASS ONE — DISCOVERY AND REPAIR

Identify and repair confirmed functional problems.

PASS TWO — QUALITY AND MODERNIZATION

Improve architecture, design, reliability,
performance and usability.

PASS THREE — INDEPENDENT REVALIDATION

Review the updated application with fresh eyes.

Revisit original findings.

Look for incomplete fixes, inconsistent behavior,
missed workflows and regressions introduced by
the upgrade.

Where supported, use independent reviewers or
parallel agents for clearly separated work.

Coordinate ownership of shared files.

Avoid conflicting edits.

Review all delegated changes before accepting them.

Do not treat an earlier agent's claims as verified
without supporting evidence.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
33. STRICT ENGINEERING RULES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Follow these rules throughout the mission:

1. Never fabricate test results.

2. Never fabricate working functionality.

3. Never report an unfinished task as complete.

4. Never claim production readiness without
   sufficient evidence.

5. Never delete working features to simplify repairs.

6. Never introduce placeholder functionality into
   production-facing workflows.

7. Never replace real business logic with mock data
   outside isolated testing or intentional demo modes.

8. Never hide errors just to make the console clean.

9. Never disable validation or permissions to make
   a broken feature appear functional.

10. Preserve existing employee information and
    backward compatibility.

11. Avoid unnecessary architectural rewrites.

12. Preserve existing user changes.

13. Never silently change established business rules.

14. Never expose secrets or personal information.

15. Never make destructive production changes.

16. Prefer durable root-cause fixes over temporary
    visual workarounds.

17. Keep changes understandable and reviewable.

18. Keep documentation synchronized with code.

19. Save progress continuously.

20. Verify everything that can reasonably be verified.

21. If blocked on one task, continue independent
    work that remains possible.

22. Ask the owner only when an actual decision,
    missing access or authorization is required.

23. Do not repeatedly request approval for routine,
    reversible work already covered by this mission.

24. Clearly distinguish measured results, assumptions,
    recommendations and remaining unknowns.

25. Continue implementing until the mission is
    complete or a genuine blocker prevents progress.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
34. DEFINITION OF DONE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The mission can only be declared complete when:

- Every discovered page has been inventoried.
- Every relevant feature has been reviewed.
- Every important workflow has been exercised
  or explicitly marked unverified.
- Confirmed critical defects have been resolved
  or clearly documented as blocked.
- Relevant automated tests have been executed.
- New regressions have been investigated.
- Important workflows have regression coverage.
- Responsive behavior has been reviewed.
- Visual changes have been inspected.
- Accessibility has been evaluated.
- Performance has been measured.
- Database behavior has been validated.
- Card generation has been validated.
- Print output has been inspected.
- QR verification has been validated.
- Deployment requirements have been documented.
- Persistent recovery files are current.
- Changes have been committed.
- Remote checkpoints have been verified where
  write access is available.
- Remaining limitations are clearly disclosed.

For anything requiring unavailable credentials,
physical printers, external integrations or
production infrastructure, document the exact
remaining verification procedure.

Never claim absolute perfection.

Produce the strongest demonstrably verified result
possible within the authorized environment.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
35. FINAL REPORT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

At completion, provide a comprehensive report with:

1. Executive summary.
2. Original application condition.
3. Final application condition.
4. Total confirmed issues discovered.
5. Issues resolved by priority.
6. Remaining issues by priority.
7. Features repaired.
8. Features upgraded.
9. New capabilities implemented.
10. UI/UX improvements.
11. Mobile improvements.
12. Backend improvements.
13. Database improvements.
14. Defensive security improvements.
15. ID card engine improvements.
16. Printing improvements.
17. Performance measurements before and after.
18. Accessibility findings and improvements.
19. Automated test results.
20. Browser testing results.
21. Unverified functionality.
22. Deployment readiness assessment.
23. Required environment configuration.
24. Migration requirements.
25. Remaining business decisions.
26. Future recommendations.
27. Git branch name.
28. Latest verified remote commit.
29. Complete recovery instructions.
30. Exact next action if anything remains.

Include a table with:

Feature | Original issue | Change | Evidence | Status

Provide links to relevant documentation,
screenshots and commits where available.

Use honest measurements.

Do not provide arbitrary percentages or artificial
quality scores without a defined measurement method.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
36. FINAL EXECUTION INSTRUCTION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

START THE MISSION NOW.

Do not respond with only a plan.

Do not respond with only recommendations.

Do not stop after creating the tracking documents.

Begin by inspecting the real repository and
establishing the persistent recovery system.

Then execute the complete audit and implementation.

Work systematically.

Think critically.

Investigate beyond the obvious.

Repair confirmed defects.

Improve weak experiences.

Modernize outdated implementations.

Preserve important existing functionality.

Verify the results.

Save progress continuously.

Continue through every applicable phase.

The owner expects a polished, reliable, professional,
maintainable and thoroughly validated Valley Security
System that can support real operational use.

Every meaningful improvement must be reflected
in the actual repository.

Every completed phase must leave the application
and its documentation in a better, recoverable state.

BEGIN PROJECT OMEGA.
```