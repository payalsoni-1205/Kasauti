import { useId } from 'react'
import { formatIndian, numberToWords, parseUserNumber, type ParseOptions, type Unit } from './numbers'
export type { Lang } from './numbers'
import type { Lang } from './numbers'

/**
 * Text box for a decimal value. Shows, while typing:
 *  - the value as understood, with Indian grouping, and
 *  - the value read back in words (FM-1: catches 14 vs 40),
 * or the reason it was not understood. It never rounds or guesses.
 */
export function NumberField(props: {
  label: string
  raw: string
  onRaw: (raw: string) => void
  opts: ParseOptions
  unit: Unit
  lang: Lang
  optional?: boolean
  testId?: string
}) {
  const id = useId()
  const { raw, opts, unit, lang } = props
  const empty = raw.trim() === ''
  const parsed = empty ? null : parseUserNumber(raw, opts)
  return (
    <div className="field">
      <label htmlFor={id}>
        {props.label}
        {props.optional && <span className="muted"> · {lang === 'hi' ? 'वैकल्पिक' : 'optional'}</span>}
      </label>
      <input
        id={id}
        data-testid={props.testId}
        inputMode="decimal"
        autoComplete="off"
        value={raw}
        onChange={(e) => props.onRaw(e.target.value)}
        aria-invalid={parsed !== null && !parsed.ok}
      />
      {parsed?.ok && (
        <p className="readback" aria-live="polite">
          <strong>{formatIndian(parsed.value)}</strong> — {numberToWords(parsed.value, lang, unit)}
        </p>
      )}
      {parsed && !parsed.ok && (
        <p className="error" aria-live="polite">
          {parsed.error[lang]}
          {parsed.suggestion && (
            <>
              {' '}
              <button type="button" className="link" onClick={() => props.onRaw(parsed.suggestion!)}>
                {lang === 'hi' ? `${parsed.suggestion} लिखें?` : `Use ${parsed.suggestion}?`}
              </button>
            </>
          )}
        </p>
      )}
    </div>
  )
}
