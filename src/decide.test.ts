import { assert, test } from 'orca/testing'
import {
  decide,
  EMPTY_MEMORY,
  guessExhausted,
  MIN_WAIT_MS,
  noteTerminal,
  remember,
  resolveAllowed,
  type Decision,
  type Notice,
  type State
} from './decide'

const A = 'acct-a'
const B = 'acct-b'
const C = 'acct-c'
const ALLOWED = [A, B]
const NOW = 1_800_000_000_000
const base: State = {
  now: NOW,
  enabled: true,
  activeId: B,
  knownIds: [A, B],
  host: 'local',
  lockAlive: false,
  memory: EMPTY_MEMORY
}
const notice: Notice = { exhaustedId: B, resetAt: null }
const withState = (patch: Partial<State>): State => ({ ...base, ...patch })

test('switches from the exhausted active account to the other one', () => {
  assert.deepEqual(decide(base, notice), { kind: 'switch', to: A, execute: true })
  assert.deepEqual(decide(withState({ activeId: A }), { exhaustedId: A, resetAt: null }), {
    kind: 'switch',
    to: B,
    execute: true
  })
})

test('switch off: the decision says what it would do but execute is false', () => {
  assert.deepEqual(decide(withState({ enabled: false }), notice), { kind: 'switch', to: A, execute: false })
})

test('an account outside the allowed list is rejected, as active and as exhausted', () => {
  const stranger = 'acct-unknown'
  assert.deepEqual(decide(withState({ activeId: stranger }), notice), {
    kind: 'notify-only',
    reason: 'active-account-not-allowed'
  })
  assert.deepEqual(decide(base, { exhaustedId: stranger, resetAt: null }), {
    kind: 'notify-only',
    reason: 'exhausted-account-not-allowed'
  })
  assert.deepEqual(decide(withState({ activeId: null }), notice), { kind: 'notify-only', reason: 'active-account-not-allowed' })
  assert.deepEqual(decide(base, { exhaustedId: null, resetAt: null }), { kind: 'notify-only', reason: 'exhausted-account-unknown' })
})

test('does nothing when the exhausted account is not the active one', () => {
  assert.deepEqual(decide(base, { exhaustedId: A, resetAt: null }), { kind: 'nothing', reason: 'exhausted-account-not-active' })
})

test('only one account listed by Orca: notify only', () => {
  assert.deepEqual(decide(withState({ knownIds: [B] }), notice), { kind: 'notify-only', reason: 'not-two-accounts' })
  assert.deepEqual(decide(withState({ knownIds: [B], accountA: A, accountB: B }), notice), {
    kind: 'notify-only',
    reason: 'accounts-setting-invalid'
  })
})

test('both accounts exhausted: no bounce back (known reset time)', () => {
  const memory = remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: NOW + 3_600_000 }, false, NOW - 10 * 3_600_000, ALLOWED)
  const state = withState({ memory })
  assert.deepEqual(decide(state, notice), { kind: 'notify-only', reason: 'other-account-exhausted' })
  // Once the other account's reset time has passed it may be used again.
  assert.deepEqual(decide({ ...state, now: NOW + 3_600_001 }, notice), { kind: 'switch', to: A, execute: true })
})

test('both accounts exhausted, reset unknown: the other counts only for the minimum wait', () => {
  const memory = remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: null }, false, NOW - 5 * 60_000, ALLOWED)
  assert.deepEqual(decide(withState({ memory }), notice), { kind: 'notify-only', reason: 'other-account-exhausted' })
  const old = remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: null }, false, NOW - MIN_WAIT_MS - 1, ALLOWED)
  assert.deepEqual(decide(withState({ memory: old }), notice), { kind: 'switch', to: A, execute: true })
})

test('two notices in a row cause one switch: the second sees the minimum wait and the new active account', () => {
  const first = decide(base, notice)
  assert.deepEqual(first, { kind: 'switch', to: A, execute: true })
  const memory = remember(base.memory, notice, true, NOW, ALLOWED)
  // Same terminal repeats the notice 1 minute later; the active account is now the other one.
  const second = decide(withState({ now: NOW + 60_000, activeId: A, memory }), { exhaustedId: B, resetAt: null })
  assert.deepEqual(second, { kind: 'nothing', reason: 'exhausted-account-not-active' })
  // Even a notice that does hit the new active account is held by the minimum wait.
  const third = decide(withState({ now: NOW + 60_000, activeId: A, memory }), { exhaustedId: A, resetAt: null })
  assert.deepEqual(third, { kind: 'notify-only', reason: 'min-wait' })
})

test('minimum wait ends after 30 minutes', () => {
  const memory = remember(EMPTY_MEMORY, { exhaustedId: null, resetAt: null }, true, NOW - MIN_WAIT_MS, ALLOWED)
  assert.deepEqual(decide(withState({ memory }), notice), { kind: 'switch', to: A, execute: true })
})

test('a live lock blocks the switch', () => {
  assert.deepEqual(decide(withState({ lockAlive: true }), notice), { kind: 'notify-only', reason: 'lock-held' })
})

test('a remote or unknown host blocks the switch', () => {
  assert.deepEqual(decide(withState({ host: 'ssh:remote-box' }), notice), { kind: 'notify-only', reason: 'remote-host' })
  assert.deepEqual(decide(withState({ host: null }), notice), { kind: 'notify-only', reason: 'unknown-host' })
})

test('remember: marks the exhausted account, moves lastSwitchAt only on a real switch, ignores unknown IDs', () => {
  const a = remember(EMPTY_MEMORY, notice, false, NOW, ALLOWED)
  assert.deepEqual(a.exhausted[B], { at: NOW, resetAt: null })
  assert.equal(a.lastSwitchAt, null)
  assert.equal(remember(a, notice, true, NOW + 1, ALLOWED).lastSwitchAt, NOW + 1)
  assert.deepEqual(remember(EMPTY_MEMORY, { exhaustedId: 'nope', resetAt: null }, false, NOW, ALLOWED).exhausted, {})
})

test('terminal memory: first sighting wins, later accounts do not overwrite it', () => {
  let mem = noteTerminal(EMPTY_MEMORY, 't1', B)
  mem = noteTerminal(mem, 't1', A)
  assert.equal(mem.terminals.t1, B)
  assert.equal(guessExhausted(mem, 't1', A), B)
  assert.equal(guessExhausted(mem, 'unseen', A), A)
  assert.deepEqual(noteTerminal(EMPTY_MEMORY, 't2', null), EMPTY_MEMORY)
})

test('terminal memory stays bounded', () => {
  let mem = EMPTY_MEMORY
  for (let i = 0; i < 500; i++) mem = noteTerminal(mem, `t${i}`, B)
  assert.equal(Object.keys(mem.terminals).length, 200)
  assert.ok('t499' in mem.terminals)
})

test('decisions are plain data (no function or hidden state)', () => {
  const d: Decision = decide(base, notice)
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d)
})

test('a weekly hold keeps the other account blocked for 12 h, so two exhausted accounts do not alternate every 30 min', () => {
  const memory = remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: null, holdMs: 12 * 3_600_000 }, false, NOW, ALLOWED)
  const base = withState({ now: NOW + 2 * 3_600_000, activeId: B, memory })
  assert.deepEqual(decide(base, { exhaustedId: B, resetAt: null }), { kind: 'notify-only', reason: 'other-account-exhausted' })
  const later = withState({ now: NOW + 12 * 3_600_000 + 1, activeId: B, memory })
  assert.equal(decide(later, { exhaustedId: B, resetAt: null }).kind, 'switch')
})

test('without a hold the old 30 min rule still applies', () => {
  const memory = remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: null }, false, NOW, ALLOWED)
  const base = withState({ now: NOW + 2 * 3_600_000, activeId: B, memory })
  assert.equal(decide(base, { exhaustedId: B, resetAt: null }).kind, 'switch')
})

test('exactly two managed accounts: those two are the allowed pair, whatever their IDs', () => {
  assert.deepEqual(resolveAllowed(['x1', 'x2']), { ok: true, ids: ['x1', 'x2'] })
  assert.deepEqual(decide(withState({ knownIds: ['x1', 'x2'], activeId: 'x2' }), { exhaustedId: 'x2', resetAt: null }), {
    kind: 'switch',
    to: 'x1',
    execute: true
  })
})

test('one account or three accounts without settings: notify only, never switch', () => {
  assert.deepEqual(resolveAllowed([A]), { ok: false, reason: 'not-two-accounts' })
  assert.deepEqual(resolveAllowed([]), { ok: false, reason: 'not-two-accounts' })
  assert.deepEqual(resolveAllowed([A, B, C]), { ok: false, reason: 'not-two-accounts' })
  assert.deepEqual(decide(withState({ knownIds: [A, B, C] }), notice), { kind: 'notify-only', reason: 'not-two-accounts' })
  assert.deepEqual(decide(withState({ knownIds: [B] }), notice), { kind: 'notify-only', reason: 'not-two-accounts' })
})

test('with accountA and accountB and three accounts: only those two are used', () => {
  const three = { knownIds: [A, B, C], accountA: A, accountB: B }
  assert.deepEqual(decide(withState(three), notice), { kind: 'switch', to: A, execute: true })
  // The third account is never a destination, even when it is the exhausted or the active one.
  assert.deepEqual(decide(withState({ ...three, activeId: C }), { exhaustedId: C, resetAt: null }), {
    kind: 'notify-only',
    reason: 'active-account-not-allowed'
  })
  assert.deepEqual(decide(withState(three), { exhaustedId: C, resetAt: null }), {
    kind: 'notify-only',
    reason: 'exhausted-account-not-allowed'
  })
  // Settings win over the "exactly two" rule too.
  assert.deepEqual(resolveAllowed([A, B], A, C), { ok: false, reason: 'accounts-setting-invalid' })
})

test('bad accountA / accountB settings block everything', () => {
  const known = [A, B, C]
  assert.deepEqual(resolveAllowed(known, A, undefined), { ok: false, reason: 'accounts-setting-invalid' })
  assert.deepEqual(resolveAllowed(known, undefined, B), { ok: false, reason: 'accounts-setting-invalid' })
  assert.deepEqual(resolveAllowed(known, A, A), { ok: false, reason: 'accounts-setting-invalid' })
  assert.deepEqual(resolveAllowed(known, A, 'acct-gone'), { ok: false, reason: 'accounts-setting-invalid' })
  assert.deepEqual(resolveAllowed(known, '  ', ''), { ok: false, reason: 'not-two-accounts' })
  assert.deepEqual(decide(withState({ knownIds: known, accountA: A }), notice), { kind: 'notify-only', reason: 'accounts-setting-invalid' })
})

test('remember ignores accounts outside the allowed pair', () => {
  assert.deepEqual(remember(EMPTY_MEMORY, { exhaustedId: C, resetAt: null }, false, NOW, ALLOWED).exhausted, {})
  assert.deepEqual(remember(EMPTY_MEMORY, { exhaustedId: A, resetAt: null }, false, NOW, []).exhausted, {})
})

test('the minimum wait is 30 minutes and the weekly hold is 12 hours', () => {
  assert.equal(MIN_WAIT_MS, 30 * 60 * 1000)
})
