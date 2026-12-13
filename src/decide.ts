// Pure decision logic for the account relay. No Orca API, no I/O: everything it needs comes in as arguments,
// so every rule is covered by a test that can fail.

export type AllowedResult = { ok: true; ids: readonly [string, string] } | { ok: false; reason: 'not-two-accounts' | 'accounts-setting-invalid' }

/**
 * The only two accounts the plugin may ever select. Always matched by ID, never by email (two accounts can share one).
 * - `accountA` and `accountB` both set: they must be two different accounts that Orca lists; they are used as-is.
 * - neither set: Orca must list EXACTLY two managed Claude accounts; those two are used.
 * - anything else (one setting only, unknown IDs, a count other than two without settings): no account is allowed.
 */
export function resolveAllowed(knownIds: readonly string[], accountA?: string, accountB?: string): AllowedResult {
  const a = accountA?.trim() || undefined
  const b = accountB?.trim() || undefined
  if (a !== undefined || b !== undefined) {
    if (a === undefined || b === undefined || a === b || !knownIds.includes(a) || !knownIds.includes(b)) {
      return { ok: false, reason: 'accounts-setting-invalid' }
    }
    return { ok: true, ids: [a, b] }
  }
  const unique = [...new Set(knownIds)]
  if (unique.length !== 2) return { ok: false, reason: 'not-two-accounts' }
  return { ok: true, ids: [unique[0], unique[1]] }
}

/** Minimum time between two switches. */
export const MIN_WAIT_MS = 30 * 60 * 1000

export type Exhaustion = { at: number; resetAt: number | null; holdMs?: number }

/** What is remembered between events (kept in the plugin's own storage). */
export type Memory = {
  exhausted: Record<string, Exhaustion>
  lastSwitchAt: number | null
  /** Account that was active the first time a terminal was seen, by terminal handle. */
  terminals: Record<string, string>
}

export const EMPTY_MEMORY: Memory = { exhausted: {}, lastSwitchAt: null, terminals: {} }

export type State = {
  now: number
  /** The plugin's `enabled` setting. Off = dry run: the decision is made but nothing is executed. */
  enabled: boolean
  /** Account Orca will use for new Claude chats, or null when unknown. */
  activeId: string | null
  /** IDs Orca currently lists as managed Claude accounts. */
  knownIds: readonly string[]
  /** `local` for this machine; anything else is a remote host; null when it could not be determined. */
  host: string | null
  /** Optional `accountA` / `accountB` settings (account IDs) that pin the two accounts when Orca lists more than two. */
  accountA?: string
  accountB?: string
  /** True when the optional lock exists and its process is alive. */
  lockAlive: boolean
  memory: Memory
}

export type Notice = {
  /** Account believed to be the one that ran out, or null when unknown. */
  exhaustedId: string | null
  /** Reset time in epoch ms when it is known. Never guessed: null when not known. */
  resetAt: number | null
  /** How long to hold the account as exhausted when `resetAt` is null (e.g. 12 h for a weekly limit). Default: the minimum wait. */
  holdMs?: number
}

export type Decision =
  | { kind: 'switch'; to: string; execute: boolean }
  | { kind: 'notify-only'; reason: NotifyReason }
  | { kind: 'nothing'; reason: 'exhausted-account-not-active' }

export type NotifyReason =
  | 'not-two-accounts'
  | 'accounts-setting-invalid'
  | 'active-account-not-allowed'
  | 'exhausted-account-unknown'
  | 'exhausted-account-not-allowed'
  | 'no-other-account'
  | 'unknown-host'
  | 'remote-host'
  | 'lock-held'
  | 'min-wait'
  | 'other-account-exhausted'

/** Is a recorded exhaustion still in force? Known reset time wins; otherwise only the minimum wait counts. */
export function stillExhausted(entry: Exhaustion | undefined, now: number): boolean {
  if (!entry) return false
  if (entry.resetAt !== null) return now < entry.resetAt
  return now - entry.at < Math.max(MIN_WAIT_MS, entry.holdMs ?? 0)
}

export function decide(state: State, notice: Notice): Decision {
  const { activeId, knownIds, memory, now } = state

  const allowed = resolveAllowed(knownIds, state.accountA, state.accountB)
  if (!allowed.ok) return { kind: 'notify-only', reason: allowed.reason }
  const ids: readonly string[] = allowed.ids

  if (activeId === null || !ids.includes(activeId)) {
    return { kind: 'notify-only', reason: 'active-account-not-allowed' }
  }
  if (notice.exhaustedId === null) return { kind: 'notify-only', reason: 'exhausted-account-unknown' }
  if (!ids.includes(notice.exhaustedId)) {
    return { kind: 'notify-only', reason: 'exhausted-account-not-allowed' }
  }
  // The chat that hit the limit was not on the account new chats use: switching would not help it.
  if (notice.exhaustedId !== activeId) return { kind: 'nothing', reason: 'exhausted-account-not-active' }

  const other = ids.find((id) => id !== activeId)
  if (!other || !knownIds.includes(other)) return { kind: 'notify-only', reason: 'no-other-account' }

  if (state.host === null) return { kind: 'notify-only', reason: 'unknown-host' }
  if (state.host !== 'local') return { kind: 'notify-only', reason: 'remote-host' }
  if (state.lockAlive) return { kind: 'notify-only', reason: 'lock-held' }

  if (memory.lastSwitchAt !== null && now - memory.lastSwitchAt < MIN_WAIT_MS) {
    return { kind: 'notify-only', reason: 'min-wait' }
  }
  // Never bounce back to an account that also ran out: that would loop.
  if (stillExhausted(memory.exhausted[other], now)) return { kind: 'notify-only', reason: 'other-account-exhausted' }

  return { kind: 'switch', to: other, execute: state.enabled }
}

/** Memory after a notice was handled. `switched` is true only when the account really changed. */
export function remember(memory: Memory, notice: Notice, switched: boolean, now: number, allowedIds: readonly string[]): Memory {
  const exhausted = { ...memory.exhausted }
  if (notice.exhaustedId !== null && allowedIds.includes(notice.exhaustedId)) {
    exhausted[notice.exhaustedId] = { at: now, resetAt: notice.resetAt, ...(notice.holdMs ? { holdMs: notice.holdMs } : {}) }
  }
  return { ...memory, exhausted, lastSwitchAt: switched ? now : memory.lastSwitchAt }
}

const MAX_TERMINALS = 200

/** Remember which account was active when a terminal was first seen; the first sighting is never overwritten. */
export function noteTerminal(memory: Memory, terminalId: string, activeId: string | null): Memory {
  if (activeId === null || terminalId in memory.terminals) return memory
  const entries = Object.entries(memory.terminals)
  const kept = entries.slice(Math.max(0, entries.length - (MAX_TERMINALS - 1)))
  return { ...memory, terminals: { ...Object.fromEntries(kept), [terminalId]: activeId } }
}

/** The account a notice most likely belongs to: the one active when its terminal was first seen, else the active one. */
export function guessExhausted(memory: Memory, terminalId: string, activeId: string | null): string | null {
  return memory.terminals[terminalId] ?? activeId
}
