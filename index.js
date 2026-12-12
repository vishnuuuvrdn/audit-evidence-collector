const fs = require("fs");
const path = require("path");

const API = process.env.GITHUB_API || "https://api.github.com";
const TOKEN = process.env.GITHUB_TOKEN;


async function gh(endpoint) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "audit-evidence-collector",
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  const res = await fetch(API + endpoint, { headers });

  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000);
    throw new Error(`GitHub rate limit reached. Try again after ${reset.toLocaleTimeString()}.`);
  }
  return res;
}


async function getPages(endpoint, limit) {
  const items = [];
  for (let page = 1; items.length < limit; page++) {
    const sep = endpoint.includes("?") ? "&" : "?";
    const res = await gh(`${endpoint}${sep}per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${endpoint}`);
    const data = await res.json();
    items.push(...data);
    if (data.length < 100) break;
  }
  return items.slice(0, limit);
}


async function getBranchProtection(repo, branch) {
  const res = await gh(`/repos/${repo}/branches/${branch}/protection`);
  if (res.status === 404 || res.status === 403 || res.status === 401) {
    return { checked: res.status === 404, protected: false, status: res.status };
  }
  const p = await res.json();
  return {
    checked: true,
    protected: true,
    requiredApprovals: p.required_pull_request_reviews?.required_approving_review_count ?? 0,
    statusChecksRequired: Boolean(p.required_status_checks),
    enforceAdmins: Boolean(p.enforce_admins?.enabled),
  };
}

async function getMergedPullRequests(repo, max) {
  const closed = await getPages(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc`, max * 3);
  const merged = closed.filter((pr) => pr.merged_at).slice(0, max);

  const rows = [];
  for (const pr of merged) {
    const reviews = await getPages(`/repos/${repo}/pulls/${pr.number}/reviews`, 100);
    const approvers = reviews
      .filter((r) => r.state === "APPROVED" && r.user && r.user.login !== pr.user.login)
      .map((r) => r.user.login);
    rows.push({
      repo,
      pr_number: pr.number,
      title: pr.title,
      author: pr.user.login,
      approved_by: [...new Set(approvers)].join(";"),
      approved: approvers.length > 0 ? "yes" : "no",
      merged_by: pr.merged_by?.login ?? "",
      merged_at: pr.merged_at,
    });
  }
  return rows;
}

function toCsv(rows) {
  if (rows.length === 0) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

async function main() {
  const args = process.argv.slice(2);
  const repos = args.filter((a) => !a.startsWith("--"));
  const maxArg = args.find((a) => a.startsWith("--max="));
  const max = maxArg ? Number(maxArg.split("=")[1]) : 50;

  if (repos.length === 0) {
    console.log("Usage: node index.js owner/repo [owner/repo ...] [--max=50]");
    process.exit(1);
  }

  const collectedAt = new Date().toISOString();
  const allPRs = [];
  const protection = [];

  for (const repo of repos) {
    console.log(`Collecting evidence for ${repo} ...`);
    const info = await (await gh(`/repos/${repo}`)).json();
    if (!info.default_branch) throw new Error(`Cannot read ${repo}: ${info.message}`);

    const bp = await getBranchProtection(repo, info.default_branch);
    protection.push({
      repo,
      branch: info.default_branch,
      protected: bp.protected ? "yes" : bp.checked ? "no" : "unknown (token or access issue)",
      required_approvals: bp.requiredApprovals ?? "",
      status_checks_required: bp.statusChecksRequired === undefined ? "" : bp.statusChecksRequired ? "yes" : "no",
      enforce_admins: bp.enforceAdmins === undefined ? "" : bp.enforceAdmins ? "yes" : "no",
      collected_at: collectedAt,
    });

    allPRs.push(...(await getMergedPullRequests(repo, max)));
  }

  const dir = path.join(__dirname, "evidence");
  fs.mkdirSync(dir, { recursive: true });
  const day = collectedAt.slice(0, 10);
  fs.writeFileSync(path.join(dir, `pull_requests_${day}.csv`), toCsv(allPRs));
  fs.writeFileSync(path.join(dir, `branch_protection_${day}.csv`), toCsv(protection));

  const unapproved = allPRs.filter((r) => r.approved === "no");
  console.log("\n--- Summary (SOC 2 CC8.1 / ISO 27001 A.8.32 change management) ---");
  console.log(`Merged pull requests checked : ${allPRs.length}`);
  console.log(`Merged WITHOUT approval      : ${unapproved.length}`);
  unapproved.forEach((r) => console.log(`  ${r.repo}#${r.pr_number} by ${r.author} - ${r.title}`));
  protection.forEach((p) => console.log(`Branch protection ${p.repo}@${p.branch}: ${p.protected}`));
  console.log(`\nEvidence saved in ${dir}`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
