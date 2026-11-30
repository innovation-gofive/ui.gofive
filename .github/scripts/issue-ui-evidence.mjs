import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { lstatSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"

export const evidenceFile = ".codex-ui-evidence.json"

export function readScreenshotPlan(checkout, changedPaths) {
  const manifest = path.join(checkout, evidenceFile)
  const stat = lstatSync(manifest, { throwIfNoEntry: false })
  if (!stat) {
    const likelyUi = changedPaths.some((file) =>
      /^(app|components|registry)\//.test(file) || /\.(css|jsx|tsx)$/.test(file),
    )
    if (likelyUi) throw new Error(`Write ${evidenceFile} to document the visual change`)
    return []
  }
  if (!stat.isFile() || stat.size > 16_384) throw new Error(`Invalid ${evidenceFile}`)

  const { screenshots, noVisualChange } = JSON.parse(readFileSync(manifest, "utf8"))
  if (Array.isArray(screenshots) && screenshots.length === 0 &&
    typeof noVisualChange === "string" && noVisualChange.trim()) return []
  if (!Array.isArray(screenshots) || screenshots.length === 0 || screenshots.length > 4) {
    throw new Error("Provide one to four screenshots, or explain why the UI looks the same")
  }

  for (const shot of screenshots) {
    if (
      !shot || typeof shot.title !== "string" || !shot.title.trim() || shot.title.length > 100 ||
      typeof shot.path !== "string" || !/^\/(?!\/)[^\\\s]*$/.test(shot.path) ||
      (shot.target !== undefined && typeof shot.target !== "string") ||
      (shot.mobile !== undefined && typeof shot.mobile !== "boolean") ||
      (shot.actions !== undefined && (!Array.isArray(shot.actions) ||
        shot.actions.length > 5 || shot.actions.some((action) =>
          !action || !["click", "hover", "focus", "waitFor"].includes(action.type) ||
          typeof action.selector !== "string" || !action.selector.trim(),
        )))
    ) {
      throw new Error("Each screenshot needs a title, local route, and valid browser actions")
    }
  }
  return screenshots
}

async function availablePort() {
  const socket = createServer()
  await new Promise((resolve, reject) => {
    socket.once("error", reject)
    socket.listen(0, "127.0.0.1", resolve)
  })
  const { port } = socket.address()
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()))
  return port
}

export async function captureScreenshots({ checkout, directory, plan, env }) {
  const { chromium } = await import("playwright")
  const port = await availablePort()
  const origin = `http://127.0.0.1:${port}`
  const next = path.join(checkout, "node_modules/next/dist/bin/next")
  const server = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: checkout,
    env: { ...env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "inherit", "inherit"],
  })
  const exited = new Promise((resolve) => server.once("close", resolve))
  let serverError
  server.on("error", (error) => { serverError = error })

  let browser
  try {
    const deadline = Date.now() + 20_000
    let ready = false
    while (Date.now() < deadline && server.exitCode === null && !serverError) {
      ready = await fetch(origin, { signal: AbortSignal.timeout(1_000), redirect: "manual" })
        .then(async (response) => {
          await response.body?.cancel()
          return true
        })
        .catch(() => false)
      if (ready) break
      await delay(250)
    }
    if (!ready || serverError || server.exitCode !== null) throw new Error("Screenshot preview did not start")

    mkdirSync(directory, { mode: 0o700 })
    browser = await chromium.launch({ env })
    const captures = []
    for (const shot of plan) {
      const context = await browser.newContext({
        viewport: shot.mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        deviceScaleFactor: 1,
        serviceWorkers: "block",
      })
      try {
        await context.route("**/*", (route) => {
          return new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
        })
        await context.routeWebSocket("**/*", (socket) => socket.close())
        const page = await context.newPage()
        page.setDefaultTimeout(8_000)
        const url = new URL(shot.path, origin)
        if (url.origin !== origin) throw new Error("Screenshot route must stay on the local preview")
        const response = await page.goto(url.href, { waitUntil: "load" })
        if (!response?.ok()) throw new Error(`Screenshot route did not load: ${shot.path}`)
        await page.evaluate(() => Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 3_000)),
        ]))
        for (const { type, selector } of shot.actions ?? []) {
          const locator = page.locator(selector)
          await locator[type]()
        }
        const file = `${String(captures.length + 1).padStart(2, "0")}.png`
        const options = { path: path.join(directory, file), animations: "disabled" }
        if (shot.target) {
          await page.locator(shot.target).screenshot(options)
        } else {
          await page.screenshot(options)
        }
        captures.push({ title: shot.title, file })
      } finally {
        await context.close()
      }
    }
    return captures
  } finally {
    try {
      await browser?.close()
    } finally {
      server.kill()
      const timeout = setTimeout(() => server.kill("SIGKILL"), 3_000)
      await exited
      clearTimeout(timeout)
    }
  }
}

export function publishScreenshots({ directory, captures, repository, issueNumber }) {
  const remote = `https://github.com/${repository}.git`
  const branch = `codex/ui-evidence-issue-${issueNumber}-${randomUUID().slice(0, 8)}`
  const git = (...args) => execFileSync("git", args, {
    cwd: directory,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim()

  git("init", "--quiet", `--initial-branch=${branch}`)
  git("add", "--", ...captures.map(({ file }) => file))
  git("-c", "user.name=Codex Issue Bot", "-c", "user.email=codex-issue-bot@users.noreply.github.com",
    "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", `UI screenshots for issue #${issueNumber}`)
  const commit = git("rev-parse", "HEAD")
  git("-c", "credential.helper=!gh auth git-credential", "push", remote, `HEAD:refs/heads/${branch}`)

  const images = captures.map(({ title, file }) => {
    const alt = title.replace(/[\[\]\\\r\n]/g, " ").trim()
    return `![${alt}](https://raw.githubusercontent.com/${repository}/${commit}/${file})`
  })
  return ["## UI screenshots", ...images].join("\n\n")
}
