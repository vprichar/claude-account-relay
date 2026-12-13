import { assert, test } from 'orca/testing'
import { lockIsAlive, type LockProbe } from './lock'

const probe = (patch: Partial<LockProbe>): LockProbe => ({
  exists: () => true,
  readPid: () => '4242\n',
  signal0: () => undefined,
  ...patch
})
const err = (code: string) => () => {
  throw Object.assign(new Error(code), { code })
}

test('no lock directory: free', () => {
  assert.equal(lockIsAlive(probe({ exists: () => false })), false)
})

test('lock with a live pid: held', () => {
  assert.equal(lockIsAlive(probe({})), true)
})

test('lock with a dead pid: free', () => {
  assert.equal(lockIsAlive(probe({ signal0: err('ESRCH') })), false)
})

test('a pid owned by someone else (EPERM) is alive', () => {
  assert.equal(lockIsAlive(probe({ signal0: err('EPERM') })), true)
})

test('lock without a readable pid is treated as held', () => {
  assert.equal(lockIsAlive(probe({ readPid: () => null })), true)
  assert.equal(lockIsAlive(probe({ readPid: () => 'garbage' })), true)
})

test('the pid is passed to the signal check', () => {
  let seen = 0
  lockIsAlive(probe({ signal0: (pid) => void (seen = pid) }))
  assert.equal(seen, 4242)
})
