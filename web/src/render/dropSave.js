// PUT merges config at the top level. Keep edits and export metadata in a
// single write queue so two server-side read/modify/write cycles never race.
export function dropSaveQueue(update, status, delay = 700) {
  let tail = Promise.resolve()
  let pending, timer, revision = 0
  function write(config) {
    const result = tail.then(() => update(config))
    tail = result.catch(() => {})
    return result
  }
  function schedule(snapshot) {
    clearTimeout(timer)
    pending = { snapshot, id: ++revision }
    status('pending')
    timer = setTimeout(flush, delay)
  }
  async function flush() {
    clearTimeout(timer)
    if (!pending) return tail
    const item = pending
    pending = null
    const drop = JSON.parse(JSON.stringify(item.snapshot()))
    try {
      await write({ stage: 'drop', drop })
      if (revision === item.id) status('saved')
    } catch {
      if (revision === item.id) {
        pending = item
        status('failed')
      }
    }
  }
  return { schedule, flush, write }
}
