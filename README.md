# Audit Evidence Collector

A small Node.js tool that collects **change management evidence** from GitHub repositories using the REST API, instead of taking screenshots by hand before an audit.

For each repository it checks:

1. **Branch protection** on the default branch: is it protected, how many approvals are required, are status checks required, and does it apply to admins?
2. **Merged pull requests**: was each one approved by someone other than its author before it was merged?

Results are saved as dated CSV files in `evidence/`, and a summary lists any pull request merged without an approval.

## Control mapping

| Check | SOC 2 | ISO 27001:2022 |
|---|---|---|
| Branch protection requires reviews | CC8.1 (changes are authorized and approved) | A.8.32 Change management |
| Merged PRs have an approver who is not the author | CC8.1 | A.8.32, A.5.3 Segregation of duties |
| Evidence is dated and repeatable | CC4.1 (monitoring of controls) | Clause 9.1 Monitoring and measurement |

## Run it

Requires Node.js 18 or newer. No dependencies to install.

```bash
export GITHUB_TOKEN=your_token_here        # Windows PowerShell: $env:GITHUB_TOKEN="your_token_here"
node index.js owner/repo
node index.js owner/repo1 owner/repo2 --max=100
```

`--max` sets how many merged pull requests to check per repository (default 50).

## Output

`evidence/pull_requests_YYYY-MM-DD.csv`

| repo | pr_number | title | author | approved_by | approved | merged_by | merged_at |
|---|---|---|---|---|---|---|---|

`evidence/branch_protection_YYYY-MM-DD.csv`

| repo | branch | protected | required_approvals | status_checks_required | enforce_admins | collected_at |
|---|---|---|---|---|---|---|

## How it works

- Calls the GitHub REST API with `fetch` and a token read from the `GITHUB_TOKEN` environment variable (never stored in the code).
- Reads results page by page (100 per page) until it has enough items.
- Stops with a clear message if the API rate limit is reached.
- Counts a PR as approved only if a review in the `APPROVED` state came from someone other than the PR author.

## Limitations

- Branch protection data needs a token with admin rights on the repository. Without it the result shows "unknown".
- Branch protection is not available for private repositories on some free plans.
- It checks the default branch only, and does not read rulesets or CI pipeline configuration.
- A real audit would also keep deployment records. This tool covers the code review part only.
