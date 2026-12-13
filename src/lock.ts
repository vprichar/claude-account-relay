// Optional coordination with an autonomous process of your own: its lock is a DIRECTORY holding a `pid` file.
// It counts only while that pid is alive. The worker only checks it when the `lockPath` setting is not empty.
// File and process access are injected so the rules are testable.

export type LockProbe = {
  /** Contents of the pid file, or null when the lock directory (or the file) is missing. */
  readPid: () => string | null
  /** True when the lock directory exists. */
  exists: () => boolean
  /** `process.kill(pid, 0)` semantics: returns normally when alive, throws with `code` otherwise. */
  signal0: (pid: number) => void
}

export function lockIsAlive(probe: LockProbe): boolean {
  if (!probe.exists()) return false
  const text = probe.readPid()
  const pid = text === null ? NaN : Number.parseInt(text.trim(), 10)
  // A lock whose pid cannot be read is treated as held: wrongly switching mid-run of your own process costs more than waiting.
  if (!Number.isInteger(pid) || pid <= 0) return true
  try {
    probe.signal0(pid)
    return true
  } catch (error) {
    // EPERM means the process exists but belongs to someone else: still alive.
    return (error as { code?: string }).code === 'EPERM'
  }
}
