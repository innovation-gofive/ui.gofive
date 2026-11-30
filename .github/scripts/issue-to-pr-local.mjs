import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

import { captureScreenshots, evidenceFile, publishScreenshots, readScreenshotPlan } from "./issue-ui-evidence.mjs"

const repository = "innovation-gofive/ui.gofive"
const allowedAuthors = new Set(["OWNER", "MEMBER", "COLLABORATOR"])
const stateDirectory = path.join(process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state"), "ui-gofive")
const stateFile = path.join(stateDirectory, "issue-to-pr.json")
const mode = process.argv[2] || "run"

if (!["run", "--init", "--check"].includes(mode)) {
  throw new Error("Usage: node issue-to-pr-local.mjs [--init|--check]")
}

function command(program, args, options = {}) {
  const result = execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    ...options,
  })
  return typeof result === "string" ? result.trim() : ""
}

function saveState(state) {
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 })
  const temporary = `${stateFile}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, stateFile)
}

if (mode === "--init") {
  if (existsSync(stateFile)) {
    console.log(`Already initialized: ${stateFile}`)
  } else {
    const state = { startedAt: new Date().toISOString(), issues: {} }
    saveState(state)
    console.log(`Watching new issues from ${state.startedAt}`)
  }
  process.exit(0)
}

if (!existsSync(stateFile)) {
  throw new Error(`Initialize the watcher first: node ${process.argv[1]} --init`)
}

const state = JSON.parse(readFileSync(stateFile, "utf8"))
if (!Number.isFinite(Date.parse(state.startedAt)) || !state.issues || typeof state.issues !== "object") {
  throw new Error(`Invalid state file: ${stateFile}`)
}

const pages = JSON.parse(command("gh", [
  "api", "--paginate", "--slurp", "--method", "GET",
  `repos/${repository}/issues`, "-f", "state=all", "-F", "per_page=100",
]))
const issues = pages.flat().filter((issue) =>
  !issue.pull_request &&
  issue.state === "open" &&
  Date.parse(issue.created_at) >= Date.parse(state.startedAt) &&
  allowedAuthors.has(issue.author_association) &&
  !state.issues[issue.number]?.completed &&
  (state.issues[issue.number]?.attempts || 0) < 3,
).sort((a, b) => a.number - b.number)

if (mode === "--check") {
  console.log(`Watching since ${state.startedAt}; ${issues.length} eligible open issue(s)`)
  for (const issue of issues) console.log(`#${issue.number}: ${issue.title}`)
  process.exit(0)
}

const login = spawnSync("codex", ["login", "status"], { encoding: "utf8" })
if (login.status !== 0 || !`${login.stdout}${login.stderr}`.includes("Logged in using ChatGPT")) {
  throw new Error("Codex must be signed in with ChatGPT to use subscription usage")
}

async function runIssue(issue) {
  const branch = `codex/issue-${issue.number}`
  const existing = JSON.parse(command("gh", [
    "pr", "list", "--repo", repository, "--state", "all", "--head", branch,
    "--json", "number", "--limit", "1",
  ]))
  if (existing.length) {
    console.log(`Issue #${issue.number} already has PR #${existing[0].number}`)
    return
  }

  const scratch = mkdtempSync(path.join(tmpdir(), `ui-gofive-issue-${issue.number}-`))
  const checkout = path.join(scratch, "repo")
  const agentHome = path.join(scratch, "agent-home")
  mkdirSync(agentHome, { mode: 0o700 })
  const agentEnvironment = {
    PATH: process.env.PATH,
    HOME: agentHome,
    GH_CONFIG_DIR: path.join(agentHome, "gh"),
    LANG: process.env.LANG || "C.UTF-8",
  }
  for (const variable of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "XDG_RUNTIME_DIR"]) {
    if (process.env[variable]) agentEnvironment[variable] = process.env[variable]
  }

  try {
    command("git", ["clone", "--quiet", "--depth", "1", "--branch", "main", `https://github.com/${repository}.git`, checkout])
    command("git", ["-C", checkout, "switch", "-c", branch])
    command("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: checkout, env: agentEnvironment })

    const issueFile = path.join(scratch, "issue.json")
    writeFileSync(issueFile, JSON.stringify(issue), { mode: 0o600 })
    command("node", [".github/scripts/prepare-issue.mjs", issueFile, ".codex-issue.md"], {
      cwd: checkout,
      env: { ...agentEnvironment, GITHUB_REPOSITORY: repository },
    })

    const prompt = readFileSync(path.join(checkout, ".github/codex/prompts/issue-to-pr.md"), "utf8")
    const agent = spawnSync("codex", [
      "-C", checkout, "--approve-for-me",
      "exec", "--ephemeral", "--ignore-user-config", "-",
    ], {
      input: prompt,
      env: { ...agentEnvironment, CODEX_HOME: process.env.CODEX_HOME || path.join(homedir(), ".codex") },
      stdio: ["pipe", "inherit", "inherit"],
      timeout: 45 * 60 * 1000,
    })
    if (agent.error) throw agent.error
    if (agent.status !== 0) throw new Error(`Codex exited with status ${agent.status}`)

    const stage = () => command("git", ["-C", checkout, "add", "-A", "--", ".", ":!.codex-issue.md", `:!${evidenceFile}`])
    stage()
    command("node", [".github/scripts/check-issue-changes.mjs"], { cwd: checkout })
    const registryChanges = command("git", ["-C", checkout, "diff", "--cached", "--name-only", "--", "registry", "registry.json"])
    if (registryChanges) {
      command("npm", ["run", "registry:build"], { cwd: checkout, env: agentEnvironment, stdio: "inherit" })
    }
    stage()
    command("node", [".github/scripts/check-issue-changes.mjs"], { cwd: checkout })
    command("git", ["-C", checkout, "diff", "--cached", "--check"])
    const changedPaths = command("git", ["-C", checkout, "diff", "--cached", "--name-only", "--no-renames", "-z"]).split("\0")
    const plan = readScreenshotPlan(checkout, changedPaths)
    rmSync(path.join(checkout, evidenceFile), { force: true })
    command("npm", ["run", "lint"], { cwd: checkout, env: agentEnvironment, stdio: "inherit" })
    command("npm", ["run", "build"], { cwd: checkout, env: agentEnvironment, stdio: "inherit" })

    const evidenceDirectory = path.join(scratch, "ui-evidence")
    const body = [
      `Automated fix for #${issue.number}.`,
      "Passed npm run lint and npm run build. Please review before merging.",
    ]
    if (plan.length > 0) {
      const captures = await captureScreenshots({ checkout, directory: evidenceDirectory, plan, env: agentEnvironment })
      body.push(publishScreenshots({ directory: evidenceDirectory, captures, repository, issueNumber: issue.number }))
    }
    const bodyFile = path.join(scratch, "pr-body.md")
    writeFileSync(bodyFile, `${body.join("\n\n")}\n`)

    command("git", ["-C", checkout, "-c", "user.name=Codex Issue Bot", "-c", "user.email=codex-issue-bot@users.noreply.github.com", "commit", "-m", `fix: address issue #${issue.number}`])
    const remoteBranch = command("git", ["-C", checkout, "ls-remote", "--heads", "origin", `refs/heads/${branch}`])
    if (remoteBranch) {
      command("git", ["-C", checkout, "fetch", "origin", `refs/heads/${branch}:refs/remotes/origin/${branch}`])
    }
    command("git", ["-c", "credential.helper=!gh auth git-credential", "-C", checkout, "push", "--force-with-lease", "origin", `HEAD:refs/heads/${branch}`])
    const url = command("gh", [
      "pr", "create", "--repo", repository, "--base", "main", "--head", branch,
      "--title", `Fix issue #${issue.number}`,
      "--body-file", bodyFile,
    ])
    console.log(`Opened ${url}`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

for (const issue of issues) {
  console.log(`Processing issue #${issue.number}: ${issue.title}`)
  try {
    await runIssue(issue)
    state.issues[issue.number] = { completed: true, completedAt: new Date().toISOString() }
  } catch (error) {
    const attempts = (state.issues[issue.number]?.attempts || 0) + 1
    state.issues[issue.number] = { attempts, error: String(error), failedAt: new Date().toISOString() }
    console.error(`Issue #${issue.number} failed (${attempts}/3):`, error)
  }
  saveState(state)
}

console.log(`Checked new issues; ${issues.length} eligible issue(s) processed`)
