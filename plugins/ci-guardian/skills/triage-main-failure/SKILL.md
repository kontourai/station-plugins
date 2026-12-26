---
name: triage-main-failure
description: Triage an open ci-incident/v1 main-branch failure by classifying flake vs regression, bisecting suspect commits, and recommending fix-forward or immediate revert.
---

Follow this protocol whenever triaging a failing `main` workflow tracked by `ci-incident/v1`:

1. Read current state with `ci_guardian_status` for the target repository (defaults to the Plumb canonical label `plumb:ci-incident`). Identify the open episode, its `episodeKey`, `headSha`, `lastGreenSha`, `failedJobs`, `recoveryJobNames`, and `suspectCommits`. Request operator review if `recoveryEvidenceIncomplete` is true, and note whether `trunkHealth` is `unknown` or `unavailable` (never assume green without a passing canonical `main` push `.github/workflows/ci.yml` run).
2. Check lease ownership first. If another worker already holds an active lease (`state: "claimed"` and not yours), report the holder and expiry instead of starting parallel remediation.
3. Classify the failure before editing anything:
   - Inspect `failedJobs[].failedSteps` and `failedJobs[].logTail`.
   - Look for transient signatures (runner timeout, registry 5xx, network reset, passed on retry) versus deterministic assertion, compile, or contract failures.
   - If the failure looks transient and reproduces nowhere locally, verify against the latest run attempt before labeling it a flake.
4. Narrow the culprit within `lastGreenSha..headSha`:
   - Start from `suspectCommits` in the incident payload.
   - Match touched paths in each suspect commit against the failing test or build target.
   - Run the narrowest failing check locally (or bounded `git bisect` across `lastGreenSha..headSha`) until you have the exact introducing commit.
5. Choose the remediation track explicitly:
   - **Express fix-forward**: only when the bug is localized, the fix is small and obvious, and the failing check passes locally after the edit.
   - **Immediate clean revert**: when the regression is broad, risky to patch quickly, or blocks other merges on `main`.
   - **Flake**: when the failure cannot be reproduced on the exact failing SHA and evidence points to infrastructure or nondeterminism; document the rerun or tracking issue.
6. Present a concise verdict naming the `episodeKey`, failing job/step, culprit commit or PR (if found), and recommended next action.
