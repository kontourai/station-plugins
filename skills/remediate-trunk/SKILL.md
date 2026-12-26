---
name: remediate-trunk
description: Claim a local-station lease on a ci-incident/v1 episode, execute an express fix-forward or clean revert PR, and release the lease with a structured outcome.
---

Follow this protocol to restore a broken `main` branch safely:

1. Call `ci_guardian_claim` with `repository`, `episodeKey`, and `workerKind: "local-station"`.
   - If the response returns `refused: true` (`already-claimed`, `conflict`, or `already-resolved`), stop immediately and report the active lease holder or resolution.
2. Create an isolated branch or sibling worktree from `origin/main`. Never commit directly to `main`, never force-push, and never pass `--no-verify`.
3. Execute the chosen remediation:
   - **Immediate revert (default when unsure)**: run `git revert <culprit-sha>` (using `-m 1` for merge commits). Verify the previously failing check passes locally.
   - **Express fix-forward**: apply the minimal root-cause fix and add or update a focused regression test that fails before the fix and passes after it.
4. Run the focused failing check locally and confirm it passes on the exact branch HEAD.
5. Push the branch and open a pull request targeting `main` that cites:
   - the `episodeKey` and tracking issue URL,
   - the failing workflow run URL,
   - the culprit commit or PR, and
   - the exact local verification command and result.
6. Call `ci_guardian_release` with the matching `outcome` (`reverted`, `fixed` or `flake`), a one-paragraph `summary`, and `prUrl` / `fixSha` when available. Leave recovery verification to the repository workflow.
7. Optionally call `ci_guardian_landing_tax` after recovery to report how trunk health affected post-open PR commit churn (a commit-based metric plus optional Station agent-turn receipts, not token usage; include any `dataQuality` truncation or missing-data warnings).
