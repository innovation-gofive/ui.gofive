import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { parseEnv } from "node:util"

const repository = "innovation-gofive/ui.gofive"
const origin = "https://coolify.tks.co.th"
const configDirectory = process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config")
const stateDirectory = path.join(process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state"), "ui-gofive")
const credentialFile = path.join(configDirectory, "ui-gofive", "coolify.env")
const stateFile = path.join(stateDirectory, "coolify-deploy.json")
const mode = process.argv[2] || "run"

if (mode !== "run" && mode !== "--check") {
  throw new Error("Usage: node coolify-after-merge.mjs [--check]")
}

function readOptional(file) {
  try {
    return readFileSync(file, "utf8")
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    return null
  }
}

function latestMainMerges() {
  const pageSize = 30
  let newestTime = 0
  let newest = []
  for (let page = 1; ; page++) {
    const result = execFileSync("gh", [
      "api", "--method", "GET", `repos/${repository}/pulls`,
      "-f", "base=main", "-f", "state=closed", "-f", "sort=updated", "-f", "direction=desc",
      "-F", `per_page=${pageSize}`, "-F", `page=${page}`,
    ], { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "inherit"] })
    const pulls = JSON.parse(result)
    for (const pull of pulls) {
      if (!pull.merged_at || !pull.merge_commit_sha) continue
      const mergedTime = Date.parse(pull.merged_at)
      if (mergedTime > newestTime) {
        newestTime = mergedTime
        newest = [pull]
      } else if (mergedTime === newestTime) {
        newest.push(pull)
      }
    }
    // An earlier page can contain an old PR edited after a more recent merge.
    if (pulls.length < pageSize || Date.parse(pulls.at(-1).updated_at) < newestTime) {
      return { newest, newestTime }
    }
  }
}

function readDeployConfig() {
  const content = readOptional(credentialFile)
  if (!content) return null
  const { COOLIFY_DEPLOY_WEBHOOK, COOLIFY_TOKEN } = parseEnv(content)
  let url
  try {
    url = new URL(COOLIFY_DEPLOY_WEBHOOK)
  } catch {
    throw new Error("Set a valid COOLIFY_DEPLOY_WEBHOOK in the local credentials file")
  }
  const uuid = url.searchParams.get("uuid")
  if (url.origin !== origin || url.pathname !== "/api/v1/deploy" || url.username || url.password ||
      !uuid || !/^[a-zA-Z0-9_-]+$/.test(uuid)) {
    throw new Error("The webhook must target one application UUID on coolify.tks.co.th")
  }
  if (!COOLIFY_TOKEN?.trim() || /[\r\n]/.test(COOLIFY_TOKEN)) {
    throw new Error("Set a deploy-only COOLIFY_TOKEN in the local credentials file")
  }
  return { uuid, token: COOLIFY_TOKEN.trim() }
}

async function main() {
  const config = readDeployConfig()
  if (!config && mode === "run") {
    console.log("Waiting for local Coolify credentials")
    return
  }

  const { newest, newestTime } = latestMainMerges()
  if (newest.length === 0) {
    console.log("No PR has merged into main")
    return
  }
  const commits = [...new Set(newest.map((pull) => pull.merge_commit_sha))]
  const numbers = newest.map((pull) => `#${pull.number}`).join(", ")
  const saved = JSON.parse(readOptional(stateFile) || "null")
  const sent = saved && config?.uuid === saved.uuid &&
    (saved.mergedTime > newestTime ||
      (saved.mergedTime === newestTime && commits.every((sha) => saved.commits.includes(sha))))

  if (mode === "--check") {
    console.log(`Latest merge into main: ${numbers} (${newest[0].merged_at})`)
    console.log(config ? (sent ? "Deployment request already sent" : "Deployment request pending") : "Coolify credentials are missing")
    const health = await fetch(`${origin}/api/health`, { redirect: "error", signal: AbortSignal.timeout(10_000) })
    await health.body?.cancel()
    console.log(`Coolify health returned HTTP ${health.status}`)
    if (!health.ok) process.exitCode = 1
    return
  }
  if (sent) return

  const url = new URL("/api/v1/deploy", origin)
  url.searchParams.set("uuid", config.uuid)
  url.searchParams.set("force", "false")
  const response = await fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", Authorization: `Bearer ${config.token}` },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Coolify returned HTTP ${response.status} for merge ${numbers}`)
  }
  const result = await response.json().catch(() => null)
  const deployment = Array.isArray(result?.deployments)
    ? result.deployments.find((entry) => typeof entry?.deployment_uuid === "string")
    : null
  if (!deployment || !/^[a-zA-Z0-9_-]+$/.test(deployment.deployment_uuid)) {
    throw new Error(`Coolify did not return a deployment ID for merge ${numbers}`)
  }

  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 })
  const temporary = `${stateFile}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify({
    uuid: config.uuid, mergedTime: newestTime, commits, deployment: deployment.deployment_uuid,
  })}\n`, { mode: 0o600 })
  renameSync(temporary, stateFile)
  console.log(`Coolify queued deployment ${deployment.deployment_uuid} after main merge ${numbers}`)
}

try {
  await main()
} catch (error) {
  // Avoid printing response bodies or credentials to the system journal.
  console.error(error.message)
  process.exitCode = 1
}
