Continue OMEGA-018. Inspect approveAllPending, renderInboxPendingList and
openOnboardingPreview in public/app.js. Current handlers include optimistic success
before persistence and a loop of independent PUTs. Extend the status transaction
with a pending-only precondition for inbox actions. Preserve rejection reasons,
filter scope and permissions. Exercise failure, overlap and success on both stores
and in Chromium. Then continue through MASTER_PLAN and the remaining review passes.
