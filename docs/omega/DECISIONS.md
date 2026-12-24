# Decisions
Use isolated synthetic stores only. Keep historical migrations and existing Omega4 reports intact. No production rollout.
Explicit JSON {} retains whole-project approval. Status-only updates leave assignments untouched. Local JSON assumes one writer process. Send provider alerts after commit.

Directory queries retain unpaginated arrays when pagination is omitted, the 5000
limit cap, and the afterId cursor alias. Reject invalid positive integers,
repeated pagination parameters, conflicting aliases, cursors with later offset pages, unknown
card or documentation filters, invalid calendar ranges, and searches beyond
the existing six-token PostgreSQL limit. Pending means Pending only.
