#!/usr/bin/env node
// Serves scripts/recorder.html on http://localhost:5173 (an allowed origin in wrangler.toml).
// Listens on 127.0.0.1 only. The demo token is read from .dev.vars and put into the page; it never leaves this computer.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readVars } from './sarvam-probe.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 5173)
const token = readVars(join(resolve(here, '..'), '.dev.vars')).DEMO_TOKEN || ''
if (token.length < 16) {
  console.error('✗ DEMO_TOKEN in worker/.dev.vars is missing or shorter than 16 characters.')
  process.exit(1)
}
const page = readFileSync(join(here, 'recorder.html'), 'utf8').replace('__DEMO_TOKEN__', token.replace(/[^A-Za-z0-9_-]/g, ''))
createServer((req, res) => {
  if (req.url !== '/' && req.url !== '/index.html') { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(page)
}).listen(PORT, '127.0.0.1', () => console.log(`Recorder: http://localhost:${PORT}  (worker must be running: npm run dev)`))
