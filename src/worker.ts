// When an agent stops, read the tail of its terminal. If Claude's usage-limit notice is there, decide whether new
// chats should use the other Claude account (see decide.ts), do it when the `enabled` setting is on, and tell the
// person. It never types into a terminal and never touches credentials: it only runs `orca account list`,
// `orca account select` and `orca terminal list`.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { listAccounts, selectAccount, terminalHost } from './cli'
import { buildNotice, findLimitNotice, holdMsFor, parseLanguage, type Language, type Outcome } from './detect'
import {
  decide,
  EMPTY_MEMORY,
  guessExhausted,
  noteTerminal,
  remember,
  resolveAllowed,
  type Decision,
  type Memory
} from './decide'
import { lockIsAlive } from './lock'

// Only the newest lines: a real notice is the last thing on screen, while older text may be a quote of it.
const TAIL_LINES = 15
const DEFAULT_ORCA_PATH = '/Applications/Orca.app/Contents/Resources/bin/orca'
const DEFAULT_COOLDOWN_SECONDS = 600
const MAX_DECISIONS = 50

type Config = {
  enabled: boolean
  orcaPath: string
  /** Empty = no lock check. */
  lockPath: string
  cooldownMs: number
  language: Language
  accountA: string
  accountB: string
}

function str(value: JsonValue | undefined, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

async function readConfig(orca: OrcaWorkerApi): Promise<Config> {
  const s = await orca.settings.get()
  const seconds = typeof s.cooldownSeconds === 'number' && s.cooldownSeconds >= 0 ? s.cooldownSeconds : DEFAULT_COOLDOWN_SECONDS
  return {
    enabled: s.enabled === true,
    orcaPath: str(s.orcaPath, DEFAULT_ORCA_PATH),
    lockPath: str(s.lockPath, ''),
    cooldownMs: seconds * 1000,
    language: parseLanguage(s.language),
    accountA: str(s.accountA, ''),
    accountB: str(s.accountB, '')
  }
}

function probeLock(lockPath: string) {
  return {
    exists: () => existsSync(lockPath),
    readPid: () => {
      try {
        return readFileSync(join(lockPath, 'pid'), 'utf8')
      } catch {
        return null
      }
    },
    signal0: (pid: number) => {
      process.kill(pid, 0)
    }
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  const lastSeen = new Map<string, number>()
  let memory: Memory | null = null
  // Events are handled one at a time, so two notices in a row can never both switch.
  let queue: Promise<void> = Promise.resolve()

  async function loadMemory(): Promise<Memory> {
    if (memory) return memory
    const saved = (await orca.storage.get('memory')) as Partial<Memory> | null
    memory = { ...EMPTY_MEMORY, ...(saved ?? {}) }
    return memory
  }

  async function saveMemory(next: Memory): Promise<void> {
    memory = next
    await orca.storage.set('memory', next as unknown as JsonValue)
  }

  async function logDecision(entry: Record<string, JsonValue>): Promise<void> {
    orca.log(`DECISION ${JSON.stringify(entry)}`)
    try {
      const old = ((await orca.storage.get('decisions')) as JsonValue[] | null) ?? []
      await orca.storage.set('decisions', [...old, entry].slice(-MAX_DECISIONS))
    } catch (error) {
      orca.log(`could not save decision: ${String(error)}`)
    }
  }

  async function handle(payload: Parameters<Parameters<typeof orca.events.on<'agent.status.changed'>>[1]>[0]): Promise<void> {
    orca.log(
      `event state=${payload.state} main=${payload.mainAgent?.state ?? '-'} outcome=${payload.mainAgent?.outcome ?? '-'} ` +
        `terminal=${payload.terminalId ?? '-'} title=${JSON.stringify(payload.title ?? '')}`
    )
    const terminalId = payload.terminalId
    if (!terminalId) return
    const config = await readConfig(orca)

    // First sighting of a terminal: remember which account new chats were using then (one cheap CLI call per terminal).
    let mem = await loadMemory()
    if (!(terminalId in mem.terminals)) {
      try {
        const view = await listAccounts(config.orcaPath)
        mem = noteTerminal(mem, terminalId, view.activeId)
        await saveMemory(mem)
      } catch (error) {
        orca.log(`account list failed while noting ${terminalId}: ${String(error)}`)
      }
    }
    if (payload.state === 'working') return

    let lines: string[]
    try {
      lines = (await orca.host.call('terminal.read', { terminalId, maxLines: TAIL_LINES })).lines
    } catch (error) {
      orca.log(`terminal.read failed for ${terminalId}: ${String(error)}`)
      return
    }
    const hit = findLimitNotice(lines)
    if (!hit) return

    const key = `${terminalId}:${hit.line}`
    const now = Date.now()
    if (now - (lastSeen.get(key) ?? 0) < config.cooldownMs) return
    lastSeen.set(key, now)
    orca.log(`LIMIT detected (${hit.kind}) in ${terminalId}: ${hit.line}`)

    let outcome: Outcome
    try {
      const view = await listAccounts(config.orcaPath)
      const nameOf = (id: string) => view.accounts.find((a) => a.id === id)?.name ?? id
      mem = await loadMemory()
      const exhaustedId = guessExhausted(mem, terminalId, view.activeId)
      const allowed = resolveAllowed(view.accounts.map((a) => a.id), config.accountA || undefined, config.accountB || undefined)
      const allowedIds: readonly string[] = allowed.ok ? allowed.ids : []
      const host = await terminalHost(config.orcaPath, terminalId).catch(() => null)
      const notice = { exhaustedId, resetAt: null, holdMs: holdMsFor(hit.kind) ?? undefined } // reset time is shown as written, never parsed or guessed
      const decision: Decision = decide(
        {
          now,
          enabled: config.enabled,
          activeId: view.activeId,
          knownIds: view.accounts.map((a) => a.id),
          host,
          accountA: config.accountA || undefined,
          accountB: config.accountB || undefined,
          lockAlive: config.lockPath !== '' && lockIsAlive(probeLock(config.lockPath)),
          memory: mem
        },
        notice
      )

      let switched = false
      const base = { at: new Date(now).toISOString(), terminal: terminalId, from: view.activeId, host }
      if (decision.kind === 'switch') {
        const to = decision.to
        if (!decision.execute) {
          outcome = { kind: 'dry-run', to: nameOf(to) }
          await logDecision({ ...base, to, mode: 'dry-run', reason: 'would-switch' })
        } else {
          try {
            await selectAccount(config.orcaPath, to, allowedIds)
            const after = await listAccounts(config.orcaPath)
            if (after.activeId !== to) throw new Error(`active account is ${after.activeId} after select`)
            switched = true
            outcome = { kind: 'switched', to: nameOf(to) }
            await logDecision({ ...base, to, mode: 'real', reason: 'switched' })
          } catch (error) {
            outcome = { kind: 'failed', to: nameOf(to) }
            await logDecision({ ...base, to, mode: 'real', reason: `failed: ${String(error)}` })
          }
        }
      } else if (decision.kind === 'notify-only') {
        outcome = { kind: 'notify-only', reason: decision.reason }
        await logDecision({ ...base, to: null, mode: 'notify-only', reason: decision.reason })
      } else {
        await logDecision({ ...base, to: null, mode: 'nothing', reason: decision.reason })
        await saveMemory(remember(mem, notice, false, now, allowedIds))
        return
      }
      await saveMemory(remember(mem, notice, switched, now, allowedIds))
    } catch (error) {
      orca.log(`decision failed: ${String(error)}`)
      outcome = { kind: 'notify-only', reason: 'unknown-host' }
    }

    try {
      await orca.host.call('notifications.show', buildNotice(hit, outcome, config.language))
    } catch (error) {
      orca.log(`notifications.show failed: ${String(error)}`)
    }
  }

  orca.events.on('agent.status.changed', (payload) => {
    queue = queue.then(() => handle(payload)).catch((error) => orca.log(`handler crashed: ${String(error)}`))
    return queue
  })
}
