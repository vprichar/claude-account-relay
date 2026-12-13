import { assert, test } from 'orca/testing'
import { buildNotice, findLimitNotice, holdMsFor, parseLanguage } from './detect'

const WEEKLY = {
  kind: 'weekly',
  line: "⎿ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)"
}

test('English by default: names the limit kind and keeps the reset time as Claude wrote it', () => {
  const notice = buildNotice(WEEKLY, { kind: 'switched', to: 'Account A' })
  assert.equal(notice.title, 'Claude: weekly limit reached')
  assert.ok(notice.body.startsWith("You've hit your weekly limit · resets Dec 13 at 8pm"))
  assert.deepEqual(buildNotice(WEEKLY, { kind: 'switched', to: 'Account A' }, 'en'), notice)
})

test('Spanish when asked: title, switch, dry run, failure and reasons', () => {
  const es = (outcome: Parameters<typeof buildNotice>[1]) => buildNotice(WEEKLY, outcome, 'es')
  assert.equal(es({ kind: 'switched', to: 'Account A' }).title, 'Claude: límite semanal alcanzado')
  assert.ok(es({ kind: 'switched', to: 'Account A' }).body.includes('Cambié a Account A'))
  assert.ok(es({ kind: 'dry-run', to: 'Account A' }).body.includes('Habría cambiado a Account A'))
  assert.ok(es({ kind: 'failed', to: 'X' }).body.includes('no se pudo'))
  assert.ok(es({ kind: 'notify-only', reason: 'lock-held' }).body.includes('candado'))
  assert.ok(es({ kind: 'notify-only', reason: 'other-account-exhausted' }).body.includes('también se agotó'))
  assert.ok(es({ kind: 'notify-only', reason: 'not-two-accounts' }).body.includes('dos cuentas'))
})

test('parseLanguage: es only for "es"; anything else is English', () => {
  assert.equal(parseLanguage('es'), 'es')
  assert.equal(parseLanguage('en'), 'en')
  assert.equal(parseLanguage('fr'), 'en')
  assert.equal(parseLanguage(undefined), 'en')
  assert.equal(parseLanguage(5), 'en')
})

test('says "Switched" only when the switch was real and "Would have switched" in a dry run', () => {
  assert.ok(buildNotice(WEEKLY, { kind: 'switched', to: 'Account A' }).body.includes('Switched new chats to Account A'))
  const dry = buildNotice(WEEKLY, { kind: 'dry-run', to: 'Account A' }).body
  assert.ok(dry.includes('Would have switched to Account A'))
  assert.ok(!dry.includes('Switched new chats'))
})

test('explains why nothing was switched, and a failed switch', () => {
  assert.ok(buildNotice(WEEKLY, { kind: 'notify-only', reason: 'lock-held' }).body.includes('lock'))
  assert.ok(buildNotice(WEEKLY, { kind: 'notify-only', reason: 'other-account-exhausted' }).body.includes('also ran out'))
  assert.ok(buildNotice(WEEKLY, { kind: 'notify-only', reason: 'not-two-accounts' }).body.includes('exactly two'))
  assert.ok(buildNotice(WEEKLY, { kind: 'notify-only', reason: 'accounts-setting-invalid' }).body.includes('accountA'))
  assert.ok(buildNotice(WEEKLY, { kind: 'failed', to: 'X' }).body.includes('failed'))
})

test('an unknown limit kind is shown as written instead of failing', () => {
  assert.equal(
    buildNotice({ kind: 'opus', line: "You've hit your opus limit" }, { kind: 'notify-only', reason: 'min-wait' }).title,
    'Claude: opus limit reached'
  )
  assert.equal(
    buildNotice({ kind: 'opus', line: "You've hit your opus limit" }, { kind: 'notify-only', reason: 'min-wait' }, 'es').title,
    'Claude: límite opus alcanzado'
  )
})

test('finds the weekly notice seen in a real session', () => {
  const hit = findLimitNotice([
    '❯ hola',
    "  ⎿ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)",
    "    /upgrade or /usage-credits to finish what you're working on."
  ])
  assert.deepEqual(hit, {
    kind: 'weekly',
    line: "⎿ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)"
  })
})

test('does not fire on ordinary text that mentions limits', () => {
  assert.equal(findLimitNotice(['the rate limit is 100/min', 'we hit the limit of the table', 'limit reached in code']), null)
  assert.equal(findLimitNotice([]), null)
})

test('uses the newest notice when several are on screen', () => {
  const hit = findLimitNotice(["You've hit your weekly limit", "You've hit your 5-hour limit"])
  assert.equal(hit?.kind, '5-hour')
})

test('does not fire on the notice quoted in a block, a bullet or the middle of a sentence', () => {
  const quoted = [
    "▎ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)",
    "> You've hit your weekly limit",
    "- You've hit your weekly limit",
    "El aviso dice: You've hit your weekly limit · resets Dec 13",
    "ya vimos que \"You've hit your weekly limit\" aparece"
  ]
  for (const line of quoted) assert.equal(findLimitNotice([line]), null)
})

test('still fires on the real shapes: with the Claude marker, indented, or bare', () => {
  for (const line of [
    "  ⎿ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)",
    "⏺ You've hit your weekly limit",
    "You’ve hit your weekly limit · resets Dec 13 at 8pm"
  ]) assert.equal(findLimitNotice([line])?.kind, 'weekly')
})

test('a weekly limit is held for 12 hours when the reset time is unknown; other kinds are not', () => {
  assert.equal(holdMsFor('weekly'), 12 * 3_600_000)
  assert.equal(holdMsFor('5-hour'), null)
})
