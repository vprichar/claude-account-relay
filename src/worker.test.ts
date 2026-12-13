// End-to-end tests of the worker with a mock Orca host and a FAKE `orca` CLI (a small script that keeps the
// "active account" in a temp folder), so no real account is ever touched.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as worker from './worker'
const A = 'acct-a'
const B = 'acct-b'
const C = 'acct-c'
const NAMES: Record<string, string> = { [A]: 'Account A', [B]: 'Account B', [C]: 'Account C' }

const NOTICE = "  ⎿ You've hit your weekly limit · resets Dec 13 at 8pm (America/New_York)"

const FAKE_CLI = `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const dir = process.env.FAKE_ORCA_DIR
const a = process.argv.slice(2)
const read = (f, d) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim() } catch { return d } }
if (a[0] === 'account' && a[1] === 'list') {
  const accounts = JSON.parse(read('accounts.json', '[]'))
  const active = read('active', '')
  console.log(JSON.stringify({ ok: true, result: { claude: { accounts, activeAccountId: active, activeAccountIdsByRuntime: { host: active, wsl: {} } } } }))
} else if (a[0] === 'account' && a[1] === 'select') {
  fs.appendFileSync(path.join(dir, 'selects'), a[a.indexOf('--account') + 1] + '\\n')
  if (read('select-fails', '') === '') fs.writeFileSync(path.join(dir, 'active'), a[a.indexOf('--account') + 1])
} else if (a[0] === 'terminal' && a[1] === 'list') {
  const hosts = JSON.parse(read('hosts.json', '{}'))
  console.log(JSON.stringify({ ok: true, result: { terminals: Object.entries(hosts).map(([handle, executionHostId]) => ({ handle, executionHostId })) } }))
} else { process.exit(2) }
`

type Env = { dir: string; cli: string; selects: () => string[]; active: () => string }

function fakeOrca(active: string, hosts: Record<string, string>, ids: string[] = [A, B]): Env {
  const dir = mkdtempSync(join(tmpdir(), 'relevo-'))
  const cli = join(dir, 'orca')
  writeFileSync(cli, FAKE_CLI)
  chmodSync(cli, 0o755)
  writeFileSync(join(dir, 'accounts.json'), JSON.stringify(ids.map((id) => ({ id, displayName: NAMES[id] ?? id }))))
  writeFileSync(join(dir, 'active'), active)
  writeFileSync(join(dir, 'hosts.json'), JSON.stringify(hosts))
  process.env.FAKE_ORCA_DIR = dir
  return {
    dir,
    cli,
    selects: () => {
      try {
        return readFileSync(join(dir, 'selects'), 'utf8').split('\n').filter(Boolean)
      } catch {
        return []
      }
    },
    active: () => readFileSync(join(dir, 'active'), 'utf8').trim()
  }
}

async function setup(env: Env, settings: Record<string, string | boolean | number>, storage: Record<string, never> | Record<string, unknown> = {}) {
  const host = mockHost({
    settings: { orcaPath: env.cli, lockPath: join(env.dir, 'no-lock'), cooldownSeconds: 0, ...settings },
    storage: storage as never,
    results: { 'terminal.read': { lines: [NOTICE], truncated: false }, 'notifications.show': { shown: true } }
  })
  const w = await mountWorker(worker, { host })
  return { host, w }
}

const event = (terminalId: string, state: 'working' | 'blocked' | 'done' = 'blocked') => ({
  workspaceId: null,
  paneKey: 'p',
  terminalId,
  title: 't',
  state,
  receivedAt: Date.now()
})

const bodyOf = (host: { callsOf(m: string): unknown[] }) =>
  (host.callsOf('notifications.show').at(-1) as { body: string } | undefined)?.body ?? ''

test('dry run (enabled off): nothing is selected, the notice says "Would have switched"', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const { host, w } = await setup(env, { enabled: false })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.equal(env.active(), B)
  assert.ok(bodyOf(host).includes('Would have switched to Account A'))
  assert.ok(w.logs.some((l) => l.includes('"mode":"dry-run"')))
})

test('real switch (enabled on): selects the other account by ID, verifies it, says "Switched"', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [A])
  assert.equal(env.active(), A)
  assert.ok(bodyOf(host).includes('Switched new chats to Account A'))
  const saved = host.data().storage.decisions as { mode: string; from: string; to: string }[]
  assert.equal(saved.length, 1)
  assert.equal(saved[0].mode, 'real')
})

test('the same notice again does not switch twice', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const { w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  await w.emit('agent.status.changed', event('t1'))
  await w.emit('agent.status.changed', event('t1', 'done'))
  assert.deepEqual(env.selects(), [A])
})

test('two events fired at once still switch only once', async () => {
  const env = fakeOrca(B, { t1: 'local', t2: 'local' })
  const { w } = await setup(env, { enabled: true })
  await Promise.all([w.emit('agent.status.changed', event('t1')), w.emit('agent.status.changed', event('t2'))])
  assert.equal(env.selects().length, 1)
})

test('the other account also ran out recently: notice only, no bounce', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const memory = { exhausted: { [A]: { at: Date.now() - 60_000, resetAt: null } }, lastSwitchAt: null, terminals: {} }
  const { host, w } = await setup(env, { enabled: true }, { memory })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('also ran out'))
})

test('a live lock blocks the switch; a dead pid does not', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const lock = join(env.dir, 'lock')
  mkdirSync(lock)
  writeFileSync(join(lock, 'pid'), String(process.pid))
  const live = await setup(env, { enabled: true, lockPath: lock })
  await live.w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(live.host).includes('lock'))

  const env2 = fakeOrca(B, { t1: 'local' })
  const lock2 = join(env2.dir, 'lock')
  mkdirSync(lock2)
  writeFileSync(join(lock2, 'pid'), '999999')
  const dead = await setup(env2, { enabled: true, lockPath: lock2 })
  await dead.w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env2.selects(), [A])
})

test('a remote terminal, or one whose host is unknown, only gets a notice', async () => {
  const env = fakeOrca(B, { t1: 'ssh:remote-box' })
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('another machine'))
  await w.emit('agent.status.changed', event('not-listed'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('could not tell'))
})

test('an active account outside the allowed list is never touched', async () => {
  const env = fakeOrca('acct-unknown', { t1: 'local' })
  const { w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
})

test('a chat opened before a switch does not switch the accounts back when it hits its limit', async () => {
  const env = fakeOrca(B, { old: 'local', other: 'local' })
  const { w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('old', 'working')) // first seen while B was active
  await w.emit('agent.status.changed', event('other')) // limit hit elsewhere: switches to A
  assert.deepEqual(env.selects(), [A])
  await w.emit('agent.status.changed', event('old')) // the old chat (B) hits its limit now
  assert.deepEqual(env.selects(), [A])
})

test('a failed select is reported and does not count as a switch', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  writeFileSync(join(env.dir, 'select-fails'), '1')
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.ok(bodyOf(host).includes('failed'))
  assert.equal(env.active(), B)
  assert.equal((host.data().storage.memory as { lastSwitchAt: number | null }).lastSwitchAt, null)
})

test('terminals showing no limit notice cause no calls to the CLI that change anything', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const host = mockHost({
    settings: { orcaPath: env.cli, enabled: true, cooldownSeconds: 0 },
    results: { 'terminal.read': { lines: ['all fine'], truncated: false }, 'notifications.show': { shown: true } }
  })
  const w = await mountWorker(worker, { host })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.equal(host.callsOf('notifications.show').length, 0)
})

test('after a real switch the new account is not abandoned within 30 minutes, and the switch time is stored', async () => {
  const env = fakeOrca(B, { t1: 'local', t2: 'local' })
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [A])
  assert.equal(typeof (host.data().storage.memory as { lastSwitchAt: number | null }).lastSwitchAt, 'number')
  // A chat started after the switch (so on the new account) hits its limit right away.
  await w.emit('agent.status.changed', event('t2'))
  assert.deepEqual(env.selects(), [A])
  assert.ok(bodyOf(host).includes('less than 30 minutes'))
})

test('three accounts and no accountA/B: notice only, nothing selected', async () => {
  const env = fakeOrca(B, { t1: 'local' }, [A, B, C])
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('exactly two'))
})

test('one account only: notice only, nothing selected', async () => {
  const env = fakeOrca(B, { t1: 'local' }, [B])
  const { host, w } = await setup(env, { enabled: true })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('exactly two'))
})

test('three accounts with accountA/accountB: switches between those two only', async () => {
  const env = fakeOrca(B, { t1: 'local' }, [A, B, C])
  const { w } = await setup(env, { enabled: true, accountA: A, accountB: B })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [A])
  assert.equal(env.active(), A)
})

test('three accounts with accountA/accountB: the third account is never touched, even when it is the active one', async () => {
  const env = fakeOrca(C, { t1: 'local' }, [A, B, C])
  const { host, w } = await setup(env, { enabled: true, accountA: A, accountB: B })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.equal(env.active(), C)
  assert.ok(bodyOf(host).includes('not one of the two allowed'))
})

test('accountA set without accountB: notice only', async () => {
  const env = fakeOrca(B, { t1: 'local' }, [A, B, C])
  const { host, w } = await setup(env, { enabled: true, accountA: A })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [])
  assert.ok(bodyOf(host).includes('accountA'))
})

test('an empty lockPath means no lock check at all', async () => {
  const env = fakeOrca(B, { t1: 'local' })
  const { w } = await setup(env, { enabled: true, lockPath: '' })
  await w.emit('agent.status.changed', event('t1'))
  assert.deepEqual(env.selects(), [A])
})

test('language es: the notice is in Spanish; en and unknown values give English', async () => {
  const es = fakeOrca(B, { t1: 'local' })
  const a = await setup(es, { enabled: true, language: 'es' })
  await a.w.emit('agent.status.changed', event('t1'))
  assert.ok(bodyOf(a.host).includes('Cambié a Account A'))
  assert.equal((a.host.callsOf('notifications.show').at(-1) as { title: string }).title, 'Claude: límite semanal alcanzado')

  const en = fakeOrca(B, { t1: 'local' })
  const b = await setup(en, { enabled: true, language: 'en' })
  await b.w.emit('agent.status.changed', event('t1'))
  assert.equal((b.host.callsOf('notifications.show').at(-1) as { title: string }).title, 'Claude: weekly limit reached')

  const odd = fakeOrca(B, { t1: 'local' })
  const c = await setup(odd, { enabled: true, language: 'xx' })
  await c.w.emit('agent.status.changed', event('t1'))
  assert.equal((c.host.callsOf('notifications.show').at(-1) as { title: string }).title, 'Claude: weekly limit reached')
})
