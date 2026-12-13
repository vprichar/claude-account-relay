// Thin wrappers over the `orca` CLI. The plugin only ever runs `account list`, `account select` and `terminal list`.
import { execFile } from 'node:child_process'

export type Account = { id: string; name: string }
export type AccountsView = { accounts: Account[]; activeId: string | null }

type Json = Record<string, unknown>

/** Parses `orca account list --json` for the claude agent. Pure. */
export function parseAccounts(raw: string): AccountsView {
  const root = JSON.parse(raw) as Json
  const claude = ((root.result as Json | undefined)?.claude ?? {}) as Json
  const list = Array.isArray(claude.accounts) ? (claude.accounts as Json[]) : []
  const accounts = list
    .filter((a) => typeof a.id === 'string')
    .map((a) => ({ id: a.id as string, name: String(a.displayName ?? a.email ?? a.id) }))
  const byRuntime = claude.activeAccountIdsByRuntime as Json | undefined
  const host = typeof byRuntime?.host === 'string' ? byRuntime.host : null
  const active = host ?? (typeof claude.activeAccountId === 'string' ? claude.activeAccountId : null)
  return { accounts, activeId: active }
}

/** Execution host of one terminal from `orca terminal list --json`, or null when it is not listed. Pure. */
export function parseTerminalHost(raw: string, handle: string): string | null {
  const root = JSON.parse(raw) as Json
  const terminals = ((root.result as Json | undefined)?.terminals ?? []) as Json[]
  const found = terminals.find((t) => t.handle === handle)
  return found && typeof found.executionHostId === 'string' ? found.executionHostId : null
}

function run(orcaPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(orcaPath, args, { timeout: 20_000, maxBuffer: 4 * 1024 * 1024, env: process.env }, (error, stdout, stderr) => {
      if (error) reject(new Error(`orca ${args.join(' ')} failed: ${error.message} ${stderr}`.trim()))
      else resolve(stdout)
    })
  })
}

export async function listAccounts(orcaPath: string): Promise<AccountsView> {
  return parseAccounts(await run(orcaPath, ['account', 'list', '--json']))
}

export async function terminalHost(orcaPath: string, handle: string): Promise<string | null> {
  return parseTerminalHost(await run(orcaPath, ['terminal', 'list', '--json']), handle)
}

/** Selects an account for new Claude chats. Refuses any ID outside the allowed pair, whatever the caller says. */
export async function selectAccount(orcaPath: string, accountId: string, allowedIds: readonly string[]): Promise<void> {
  if (!allowedIds.includes(accountId)) throw new Error(`refusing to select account outside the allowed list`)
  await run(orcaPath, ['account', 'select', '--agent', 'claude', '--account', accountId])
}
