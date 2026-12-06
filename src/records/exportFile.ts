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
import { canonical, checkSeals, sha256, shortHash, type SealCheck } from './seal'

export const EXPORT_FORMAT = 'kasauti-export/1'

export interface ExportFile {
  format: typeof EXPORT_FORMAT
  exportedAt: string
  appVersion: string
  doc: ExchangeDoc
  /** sha256(canonical({ format, doc })) */
  exportHash: string
}

export async function makeExport(doc: ExchangeDoc, now: string, appVersion: string): Promise<ExportFile> {
  const exportHash = await sha256(canonical({ format: EXPORT_FORMAT, doc }))
  return { format: EXPORT_FORMAT, exportedAt: now, appVersion, doc, exportHash }
}

export const exportFileName = (doc: ExchangeDoc, ext: 'json' | 'html') => `kasauti-${doc.createdAt.slice(0, 10)}-${doc.id.slice(-6).toLowerCase()}.${ext}`

export type Verified =
  | { ok: true; doc: ExchangeDoc; exportHash: string; seals: SealCheck[] }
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
  if (!f || typeof f !== 'object' || f.format !== EXPORT_FORMAT || typeof f.exportHash !== 'string') return { ok: false, problem: 'not_kasauti' }
  // Hash what the file says first: any edit (even one that still looks valid) is caught here.
  if ((await sha256(canonical({ format: EXPORT_FORMAT, doc: f.doc }))) !== f.exportHash) return { ok: false, problem: 'changed' }
  const parsed = ExchangeDoc.safeParse(f.doc)
  if (!parsed.success) return { ok: false, problem: 'invalid', detail: parsed.error.issues[0]?.message ?? '' }
  const seals = await checkSeals(parsed.data)
  if (seals.some((s) => !s.ok)) return { ok: false, problem: 'seal_broken', detail: seals.filter((s) => !s.ok).map((s) => `v${s.n}`).join(', ') }
  return { ok: true, doc: parsed.data, exportHash: f.exportHash, seals }
}

export type ImportResult =
  | { ok: true; status: 'imported' | 'already_here'; doc: ExchangeDoc }
  | { ok: false; problem: Exclude<Verified, { ok: true }>['problem'] | 'conflict'; detail?: string }

/**
 * Restore a verified file into this phone. Same exchange id with different contents is a conflict:
 * nothing is overwritten, the person keeps both by deciding outside the app.
 */
export async function importExport(repo: ExchangeRepo, text: string): Promise<ImportResult> {
  const v = await verifyExport(text)
  if (!v.ok) return v.detail === undefined ? { ok: false, problem: v.problem } : { ok: false, problem: v.problem, detail: v.detail }
  const here = await repo.get(v.doc.id).catch(() => null)
  if (here) {
    const same = (await sha256(canonical({ format: EXPORT_FORMAT, doc: here }))) === v.exportHash
    return same ? { ok: true, status: 'already_here', doc: here } : { ok: false, problem: 'conflict' }
  }
  await repo.db.docs.add({ id: v.doc.id, updatedAt: v.doc.createdAt, doc: v.doc })
  return { ok: true, status: 'imported', doc: v.doc }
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
  const b = computeBreakdown(doc)
  const lines = b.status === 'ok' ? explain(b.breakdown, doc, lang).lines.map((l) => `<li>${esc(l.text)}</li>`).join('') : `<li>${esc(T('Breakdown not available: values not all confirmed.', 'हिसाब उपलब्ध नहीं: सभी मानों की पुष्टि नहीं हुई।'))}</li>`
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
<h2>${T('How each number is worked out', 'हर रक़म कैसे बनी')}</h2><ol>${lines}</ol>
<h2>${T('Versions', 'संस्करण')}</h2><ul>${versions}</ul>
<h2>${T('What happened', 'क्या हुआ')}</h2><ul>${events || `<li>${T('Nothing recorded yet', 'अभी कुछ दर्ज नहीं')}</li>`}</ul>
<p>${T('File fingerprint', 'फ़ाइल फ़िंगरप्रिंट')}: <code>${esc(file.exportHash)}</code></p>
</body></html>`
}
