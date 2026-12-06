#!/usr/bin/env node
// C7.2 — check that no secret reaches a public frontend bundle (Astra #8, R14-05).
// Secret VALUES come from worker/.dev.vars and/or environment variables (CI); they are never printed.
// Every file under the folder is searched (JS, HTML, CSS, source maps …) for each value, its base64 and URL-encoded
// forms, and generic key patterns.
// Exit codes: 0 clean · 1 secret found · 2 INCOMPLETE (a secret value unknown, a file unreadable, folder missing).
// A clean result means "none of these values found", not "no leak is possible".
//   node scripts/secret-scan.mjs [folder]            (default: ../dist, the built web app)
import { readFileSync, readdirSync, lstatSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SECRET_NAMES = ['SARVAM_API_KEY', 'LYZR_API_KEY', 'DEMO_TOKEN']
const GENERIC = [/sk_[A-Za-z0-9]{20,}/, /api-subscription-key["']?\s*[:=]\s*["'`][A-Za-z0-9_-]{12,}/i, /x-api-key["']?\s*[:=]\s*["'`][A-Za-z0-9_-]{12,}/i]
const MIN_LEN = 8

/** dotenv-style parse: `export`, single/double quotes, inline `# comment` after unquoted values, CRLF. */
export function parseDevVars(text) {
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let v = m[2]
    const q = v[0]
    if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) v = v.slice(1, v.indexOf(q, 1))
    else v = v.replace(/\s+#.*$/, '').trim()
    out[m[1]] = v
  }
  return out
}

/** Values from .dev.vars, overridden by environment variables (CI). Lists names with no usable value. */
export function collectSecrets({ devVarsPath, env = {} } = {}) {
  const file = devVarsPath && existsSync(devVarsPath) ? parseDevVars(readFileSync(devVarsPath, 'utf8')) : {}
  const secrets = [], missing = []
  for (const name of SECRET_NAMES) {
    const value = (env[name] ?? file[name] ?? '').trim()
    if (value.length >= MIN_LEN) secrets.push({ name, value })
    else missing.push(name)
  }
  return { secrets, missing }
}

const forms = (v) => [v, Buffer.from(v).toString('base64').replace(/=+$/, ''), encodeURIComponent(v)]

/** Findings as { file, what } (never the secret), plus files that could not be read. */
/** `fs` is only swapped in tests, so the unreadable-file path is covered on every OS (Windows cannot always make symlinks). */
export function scan(dir, secrets, fs = { readFileSync, readdirSync, lstatSync, statSync }) {
  const findings = [], unreadable = []
  const walk = (d) => {
    let entries
    try { entries = fs.readdirSync(d) } catch { unreadable.push(relative(dir, d) || '.'); return }
    for (const e of entries) {
      const p = join(d, e)
      let st
      try { st = fs.lstatSync(p).isSymbolicLink() ? fs.statSync(p) : fs.lstatSync(p) } catch { unreadable.push(relative(dir, p)); continue }
      if (st.isDirectory()) { if (e !== 'node_modules') walk(p); continue }
      let text
      try { text = fs.readFileSync(p, 'latin1') } catch { unreadable.push(relative(dir, p)); continue }
      for (const s of secrets) if (forms(s.value).some((f) => f.length >= MIN_LEN && text.includes(f))) findings.push({ file: relative(dir, p), what: s.name })
      for (const g of GENERIC) if (g.test(text)) findings.push({ file: relative(dir, p), what: `pattern ${g.source.slice(0, 20)}…` })
    }
  }
  walk(dir)
  return { findings, unreadable }
}

/** Full check, as the CLI runs it. */
export function check(dir, { devVarsPath, env, fs } = {}) {
  if (!existsSync(dir)) return { code: 2, lines: [`INCOMPLETE: folder not found: ${dir}`] }
  const { secrets, missing } = collectSecrets({ devVarsPath, env })
  const { findings, unreadable } = scan(dir, secrets, fs)
  const lines = findings.map((f) => `✗ ${f.what} found in ${f.file}`)
  if (findings.length) return { code: 1, lines }
  const gaps = [...missing.map((n) => `no value known for ${n} (set it in .dev.vars or the environment)`), ...unreadable.map((f) => `could not read ${f}`)]
  if (gaps.length) return { code: 2, lines: gaps.map((g) => `INCOMPLETE: ${g}`) }
  return { code: 0, lines: [`✓ None of the ${secrets.length} secret values (or their encoded forms) found in ${dir}.`] }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = fileURLToPath(new URL('.', import.meta.url))
  const dir = process.argv[2] ?? join(here, '..', '..', 'dist')
  const r = check(dir, { devVarsPath: join(here, '..', '.dev.vars'), env: process.env })
  for (const l of r.lines) console.log(l)
  process.exit(r.code)
}
