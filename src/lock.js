// The local database allows one program at a time. Two on the same folder destroy it, for example when a new container
// starts before the old one has stopped. Process numbers say nothing between containers, so a living copy touches a file.
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

/** Waits for a copy that is just stopping. Throws when it goes on. Gives a function that opens the folder again. */
export async function lockFolder(folder, { every = 5_000, stale = 30_000, patience = 45_000 } = {}) {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, 'in-use')
  const mine = randomBytes(12).toString('hex')
  const isMine = () => {
    try {
      return readFileSync(path, 'utf8') === mine
    } catch {
      return false
    }
  }
  const start = performance.now()
  let seen = null
  for (;;) {
    try {
      writeFileSync(path, mine, { flag: 'wx' })
      // Two waiting copies can both remove a stale file. Only the one whose name is still there goes on.
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (isMine()) break
      continue
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    // Measured by how long the file does not change, so a wrong clock does not matter.
    const touched = statSync(path, { throwIfNoEntry: false })?.mtimeMs
    if (touched === undefined) continue
    if (touched !== seen?.touched) seen = { touched, since: performance.now() }
    if (performance.now() - seen.since > stale) rmSync(path, { force: true })
    else if (performance.now() - start > patience) throw new Error(`Another copy of this app uses the folder ${folder}. Stop it first, or set DATABASE_URL.`)
    else await new Promise((resolve) => setTimeout(resolve, Math.min(every, 500)))
  }
  const timer = setInterval(() => {
    if (isMine()) utimesSync(path, new Date(), new Date())
  }, every)
  timer.unref()
  return () => {
    clearInterval(timer)
    if (isMine()) rmSync(path, { force: true })
  }
}
