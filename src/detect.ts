// Pure detection of Claude Code's usage-limit notice. No Orca API here, so it is easy to test.
//
// Real text seen in Claude Code:
//   You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)
// The 5-hour window is assumed to read the same with a different word; confirm when one is captured.

// Anchored at the start of the line, after an optional Claude marker. A quote block ("▎ ..."), a bullet or a sentence that
// merely mentions the text does not count: that was a real false positive.
const LIMIT_NOTICE = /^\s*(?:[⎿⏺●]\s*)?You['’]ve hit your (weekly|5-hour|session|usage|opus|sonnet)?\s*limit/i

/** How long to treat an account as exhausted when the reset time is not known. Weekly limits last days, not minutes. */
export const WEEKLY_HOLD_MS = 12 * 60 * 60 * 1000
export function holdMsFor(kind: string): number | null {
  return kind === 'weekly' ? WEEKLY_HOLD_MS : null
}

export type LimitHit = { kind: string; line: string }

export type Language = 'en' | 'es'

export function parseLanguage(value: unknown): Language {
  return value === 'es' ? 'es' : 'en'
}

const KIND: Record<Language, Record<string, string>> = {
  en: { weekly: 'weekly', '5-hour': '5-hour', session: 'session', usage: 'usage' },
  es: { weekly: 'semanal', '5-hour': 'de 5 horas', session: 'de sesión', usage: 'de uso' }
}

/** What happened with the account when the notice was handled. */
export type Outcome =
  | { kind: 'switched'; to: string }
  | { kind: 'dry-run'; to: string }
  | { kind: 'failed'; to: string }
  | { kind: 'notify-only'; reason: string }

const REASON: Record<Language, Record<string, string>> = {
  en: {
    'not-two-accounts': 'Orca does not list exactly two managed Claude accounts (set accountA and accountB to choose two)',
    'accounts-setting-invalid': 'the accountA / accountB settings are incomplete or do not match accounts Orca lists',
    'active-account-not-allowed': 'the active account is not one of the two allowed accounts',
    'exhausted-account-unknown': 'it is not known which account ran out',
    'exhausted-account-not-allowed': 'the account that ran out is not one of the two allowed accounts',
    'no-other-account': 'there is no other account available',
    'unknown-host': 'could not tell which machine this terminal runs on',
    'remote-host': 'the terminal belongs to another machine (the switch would apply to this one)',
    'lock-held': 'the configured lock is held by a running process',
    'min-wait': 'accounts were already switched less than 30 minutes ago',
    'other-account-exhausted': 'the other account also ran out recently'
  },
  es: {
    'not-two-accounts': 'Orca no lista exactamente dos cuentas administradas de Claude (define accountA y accountB para elegir dos)',
    'accounts-setting-invalid': 'los ajustes accountA / accountB están incompletos o no coinciden con cuentas que Orca lista',
    'active-account-not-allowed': 'la cuenta activa no está entre las dos permitidas',
    'exhausted-account-unknown': 'no se sabe qué cuenta se agotó',
    'exhausted-account-not-allowed': 'la cuenta agotada no está entre las dos permitidas',
    'no-other-account': 'no hay otra cuenta disponible',
    'unknown-host': 'no se pudo saber en qué equipo corre esta terminal',
    'remote-host': 'la terminal es de otro equipo (el cambio aplicaría a este)',
    'lock-held': 'el candado configurado lo tiene un proceso en ejecución',
    'min-wait': 'ya se cambió hace menos de 30 minutos',
    'other-account-exhausted': 'la otra cuenta también se agotó hace poco'
  }
}

/** Text for the on-screen notice, in English or Spanish. Pure, so the wording is tested. */
export function buildNotice(hit: LimitHit, outcome: Outcome, language: Language = 'en'): { title: string; body: string } {
  const es = language === 'es'
  const kind = KIND[language][hit.kind] ?? hit.kind
  // The original line already carries the reset time ("resets Dec 13 at 8pm"), so it is shown as Claude wrote it.
  const original = hit.line.replace(/^[⎿\s]+/, '')
  let action: string
  switch (outcome.kind) {
    case 'switched':
      action = es
        ? `Cambié a ${outcome.to} para los chats nuevos. Este chat sigue con la cuenta agotada.`
        : `Switched new chats to ${outcome.to}. This chat stays on the exhausted account.`
      break
    case 'dry-run':
      action = es
        ? `Habría cambiado a ${outcome.to} (modo ensayo: no se cambió nada).`
        : `Would have switched to ${outcome.to} (dry run: nothing was changed).`
      break
    case 'failed':
      action = es
        ? `Intenté cambiar a ${outcome.to} y no se pudo; revisa "orca account list".`
        : `Tried to switch to ${outcome.to} and failed; check "orca account list".`
      break
    case 'notify-only': {
      const why = REASON[language][outcome.reason] ?? outcome.reason
      action = es ? `No cambié de cuenta: ${why}.` : `Did not switch accounts: ${why}.`
      break
    }
  }
  return { title: es ? `Claude: límite ${kind} alcanzado` : `Claude: ${kind} limit reached`, body: `${original}\n${action}` }
}

/** The first line that looks like the notice, or null. Only the newest lines are passed in. */
export function findLimitNotice(lines: readonly string[]): LimitHit | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = LIMIT_NOTICE.exec(lines[i])
    if (match) return { kind: (match[1] ?? 'unknown').toLowerCase(), line: lines[i].trim() }
  }
  return null
}
