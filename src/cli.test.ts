import { assert, test } from 'orca/testing'
import { parseAccounts, parseTerminalHost, selectAccount } from './cli'

const LIST = JSON.stringify({
  ok: true,
  result: {
    claude: {
      accounts: [
        { id: 'a', displayName: 'Account A', email: 'user@example.com' },
        { id: 'b', email: 'user@example.com' }
      ],
      activeAccountId: 'b',
      activeAccountIdsByRuntime: { host: 'b', wsl: {} }
    }
  }
})

test('parses accounts, names and the active one from the real JSON shape', () => {
  assert.deepEqual(parseAccounts(LIST), {
    accounts: [
      { id: 'a', name: 'Account A' },
      { id: 'b', name: 'user@example.com' }
    ],
    activeId: 'b'
  })
})

test('no claude block means no accounts and no active one', () => {
  assert.deepEqual(parseAccounts('{"ok":true,"result":{}}'), { accounts: [], activeId: null })
})

test('finds the execution host of a terminal handle, null when unlisted', () => {
  const raw = JSON.stringify({ result: { terminals: [{ handle: 't1', executionHostId: 'local' }, { handle: 't2', executionHostId: 'ssh:remote-box' }] } })
  assert.equal(parseTerminalHost(raw, 't1'), 'local')
  assert.equal(parseTerminalHost(raw, 't2'), 'ssh:remote-box')
  assert.equal(parseTerminalHost(raw, 't3'), null)
})

test('selectAccount refuses an ID outside the allowed list before running anything', async () => {
  let message = ''
  try {
    await selectAccount('/nonexistent/orca', 'acct-c', ['acct-a', 'acct-b'])
  } catch (error) {
    message = String(error)
  }
  assert.ok(message.includes('outside the allowed list'))
})

test('selectAccount with an empty allowed list refuses everything', async () => {
  let message = ''
  try {
    await selectAccount('/nonexistent/orca', 'acct-a', [])
  } catch (error) {
    message = String(error)
  }
  assert.ok(message.includes('outside the allowed list'))
})
