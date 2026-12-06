/**
 * Export, verify and import (tasks 2-B2, 2-B3).
 *
 * The JSON file is the record. Its exportHash covers the whole exchange (canonical JSON), so
 * changing even one digit is detected. Each accepted version also carries its own seal.
 * The HTML file is only a readable view made from the same data: editing it changes nothing.
 */
import { computeBreakdown } from '../engine/compute'
import { explain } from '../explain/explain'
import { ExchangeDoc, type ExchangeRepo } from '../store'
import { formatIndian } from '../screens/entry/numbers'
import { canonical, checkSeals, docAtAcceptance, sha256, shortHash, type SealCheck } from './seal'

/** Current format. /2 fingerprints exportedAt + appVersion + doc; /1 (files made before 6 Dec 21:10) fingerprints doc only. */
export const EXPORT_FORMAT = 'kasauti-export/2'
export const EXPORT_FORMAT_V1 = 'kasauti-export/1'
const COVERS = { [EXPORT_FORMAT_V1]: ['doc'], [EXPORT_FORMAT]: ['doc', 'exportedAt', 'appVersion'] } as const
/** Each version is checked with the rule it was written with. */
function hashInput(f: Partial<ExportFile> & { format: string }) {
  return f.format === EXPORT_FORMAT_V1 ? { format: f.format, doc: f.doc } : { format: f.format, exportedAt: f.exportedAt, appVersion: f.appVersion, doc: f.doc }
}

export interface ExportFile {
  format: typeof EXPORT_FORMAT | typeof EXPORT_FORMAT_V1
  exportedAt: string
  appVersion: string
  doc: ExchangeDoc
  /** sha256(canonical({ format, exportedAt, appVersion, doc })): every field of the file except the hash itself. */
  exportHash: string
}

export async function makeExport(doc: ExchangeDoc, now: string, appVersion: string): Promise<ExportFile> {
  const exportHash = await sha256(canonical(hashInput({ format: EXPORT_FORMAT, exportedAt: now, appVersion, doc })))
  return { format: EXPORT_FORMAT, exportedAt: now, appVersion, doc, exportHash }
}

export const exportFileName = (doc: ExchangeDoc, ext: 'json' | 'html') => `kasauti-${doc.createdAt.slice(0, 10)}-${doc.id.slice(-6).toLowerCase()}.${ext}`

export type Verified =
  | { ok: true; doc: ExchangeDoc; exportHash: string; seals: SealCheck[]; format: string; /** what the fingerprint protects */ covers: readonly string[] }
  | { ok: false; problem: 'not_json' | 'not_kasauti' | 'invalid' | 'changed' | 'seal_broken'; detail?: string }

/** Check a file's text: format, schema, export hash, and every seal inside. Never trusts the file. */
export async function verifyExport(text: string): Promise<Verified> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, problem: 'not_json' }
  }
  const f = raw as Partial<ExportFile>
  if (!f || typeof f !== 'object' || (f.format !== EXPORT_FORMAT && f.format !== EXPORT_FORMAT_V1) || typeof f.exportHash !== 'string') return { ok: false, problem: 'not_kasauti' }
  // Hash what the file says first: any edit (even one that still looks valid) is caught here.
  // The fingerprint shows the file is unchanged since export. It does not prove who made it.
  if ((await sha256(canonical(hashInput(f as ExportFile)))) !== f.exportHash) return { ok: false, problem: 'changed' }
  const parsed = ExchangeDoc.safeParse(f.doc)
  if (!parsed.success) return { ok: false, problem: 'invalid', detail: parsed.error.issues[0]?.message ?? '' }
  const seals = await checkSeals(parsed.data)
  if (seals.some((s) => !s.ok)) return { ok: false, problem: 'seal_broken', detail: seals.filter((s) => !s.ok).map((s) => `v${s.n}`).join(', ') }
  return { ok: true, doc: parsed.data, exportHash: f.exportHash, seals, format: f.format!, covers: COVERS[f.format as keyof typeof COVERS] }
}

export type ImportResult =
  | { ok: true; status: 'imported' | 'already_here'; doc: ExchangeDoc; covers: readonly string[] }
  | { ok: false; problem: Exclude<Verified, { ok: true }>['problem'] | 'conflict'; detail?: string }

/**
 * Restore a verified file into this phone. Same exchange id with different contents is a conflict:
 * nothing is overwritten, the person keeps both by deciding outside the app.
 */
export async function importExport(repo: ExchangeRepo, text: string): Promise<ImportResult> {
  const v = await verifyExport(text)
  if (!v.ok) return v.detail === undefined ? { ok: false, problem: v.problem } : { ok: false, problem: v.problem, detail: v.detail }
  const compare = async () => {
    const here = await repo.get(v.doc.id).catch(() => null)
    if (!here) return null
    return canonical(here) === canonical(v.doc) ? ({ ok: true, status: 'already_here', doc: here, covers: v.covers } as const) : ({ ok: false, problem: 'conflict' } as const)
  }
  const existing = await compare()
  if (existing) return existing
  try {
    await repo.db.docs.add({ id: v.doc.id, updatedAt: v.doc.createdAt, doc: v.doc })
  } catch {
    // Another import of the same id won the race between the check and the insert: never overwrite.
    return (await compare()) ?? { ok: false, problem: 'conflict' }
  }
  return { ok: true, status: 'imported', doc: v.doc, covers: v.covers }
}

// ---------------------------------------------------------------- readable HTML view

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const EVENT_LABEL: Record<string, { en: string; hi: string }> = {
  accepted: { en: 'Terms accepted', hi: 'शर्तें स्वीकार' },
  jeweller_ack: { en: 'Jeweller acknowledged the same terms (identity not verified)', hi: 'जौहरी ने वही शर्तें मानीं (पहचान जाँची नहीं)' },
  inspected: { en: 'Pieces inspected', hi: 'गहने जाँचे गए' },
  test_consented: { en: 'Consent to test', hi: 'जाँच की अनुमति' },
  surrendered: { en: 'Old gold handed over', hi: 'पुराना सोना सौंपा गया' },
  payment: { en: 'Payment', hi: 'भुगतान' },
  walked_away: { en: 'Walked away (no deal)', hi: 'सौदा नहीं किया' },
}

export function exportHtml(file: ExportFile, lang: 'hi' | 'en'): string {
  const { doc } = file
  const T = (en: string, hi: string) => (lang === 'hi' ? hi : en)
  // Each accepted version is shown from ITS OWN seal (what the family accepted then); an open version from current data.
  const section = (title: string, d: ExchangeDoc) => {
    const b = computeBreakdown(d)
    const lines = b.status === 'ok' ? explain(b.breakdown, d, lang).lines.map((l) => `<li>${esc(l.text)}</li>`).join('') : `<li>${esc(T('Breakdown not available: values not all confirmed.', 'हिसाब उपलब्ध नहीं: सभी मानों की पुष्टि नहीं हुई।'))}</li>`
    const who = (by: string | null) => (by === 'owner' ? T('owner', 'मालिक') : by === 'operator' ? T('helper', 'सहायक') : T('not recorded', 'दर्ज नहीं'))
    const conf = d.confirmations.length ? `<p><small>${T('Confirmed by', 'पुष्टि की')}: ${esc([...new Set(d.confirmations.map((c) => who(c.by)))].join(', '))}</small></p>` : ''
    return `<h2>${esc(title)}</h2><ol>${lines}</ol>${conf}`
  }
  const latest = doc.versions.at(-1)!
  const lines = [
    ...doc.versions.filter((v) => v.termsHash).map((v) => section(T(`Version ${v.n}, as accepted`, `संस्करण ${v.n}, जैसा स्वीकार हुआ`), docAtAcceptance(doc, v.n)!)),
    ...(latest.termsHash ? [] : [section(T(`Version ${latest.n} (open, not accepted)`, `संस्करण ${latest.n} (खुला, स्वीकार नहीं)`), doc)]),
  ].join('')
  const versions = doc.versions
    .map((v) => `<li>${T('Version', 'संस्करण')} ${v.n}: ${v.termsHash ? `${T('accepted, seal', 'स्वीकार, सील')} <code>${esc(v.termsHash)}</code>` : T('open (not accepted)', 'खुला (स्वीकार नहीं)')}</li>`)
    .join('')
  const events = doc.events
    .map((e) => {
      const extra = e.type === 'payment' ? ` ${esc(e.kind)} ₹${esc(formatIndian(e.rupees))}` : e.type === 'accepted' || e.type === 'jeweller_ack' ? ` (v${e.n}, ${esc(shortHash(e.termsHash))})` : ''
      return `<li>${esc(e.at)} — ${esc(EVENT_LABEL[e.type]?.[lang] ?? e.type)}${extra}</li>`
    })
    .join('')
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kasauti record</title>
<style>body{font-family:system-ui,'Noto Sans Devanagari',sans-serif;max-width:640px;margin:0 auto;padding:16px;line-height:1.5;color:#1f1a14}h1{color:#7a4a0a}code{font-size:12px;word-break:break-all}.note{background:#fff6e5;padding:8px 12px;border-radius:8px}</style></head><body>
<h1>कसौटी · Kasauti</h1>
<p class="note">${esc(T('This page is only a view. The record is the JSON file with the same name; the app checks it. Editing this page changes nothing.', 'यह पेज केवल देखने के लिए है। रिकॉर्ड उसी नाम की JSON फ़ाइल है, जिसे ऐप जाँचता है। इस पेज को बदलने से कुछ नहीं बदलता।'))}</p>
<p>${T('Exchange', 'सौदा')} <code>${esc(doc.id)}</code> · ${T('created', 'बनाया')} ${esc(doc.createdAt)} (${T('device time', 'फ़ोन का समय')}) · ${T('exported', 'निर्यात')} ${esc(file.exportedAt)}</p>
<p><strong>${T('How each number is worked out', 'हर रक़म कैसे बनी')}</strong></p>${lines}
<h2>${T('Versions', 'संस्करण')}</h2><ul>${versions}</ul>
<h2>${T('What happened', 'क्या हुआ')}</h2><ul>${events || `<li>${T('Nothing recorded yet', 'अभी कुछ दर्ज नहीं')}</li>`}</ul>
<p>${T('File fingerprint', 'फ़ाइल फ़िंगरप्रिंट')}: <code>${esc(file.exportHash)}</code></p>
</body></html>`
}
