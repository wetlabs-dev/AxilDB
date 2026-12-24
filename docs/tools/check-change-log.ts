import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { categories, editions, type Edition } from '../../lib/change-log'
import archive from '../../app/help/changes/archive.json'

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const history = new Map(
  git('log', '--format=%H %as', 'HEAD')
    .split('\n')
    .map((s) => {
      const [sha, date] = s.split(' ')
      return [sha, date] as const
    })
)
const ids = new Set<string>()
const linked = new Set<string>()
let count = 0
for (const entry of [...editions, ...(archive as Edition[])]) {
  assert.match(entry.id, /^[a-z0-9-]+$/)
  assert(!ids.has(entry.id), entry.id)
  ids.add(entry.id)
  assert.equal(new Date(entry.date).toISOString().slice(0, 10), entry.date)
  assert(entry.title.trim() && entry.notes.length)
  const titles = new Set<string>()
  for (const note of entry.notes) {
    assert(categories.includes(note.category), note.title)
    assert(note.title.trim() && !titles.has(note.title), note.title)
    titles.add(note.title)
    assert(note.description.trim().length >= 30 && note.title !== note.description, note.title)
    assert(note.commits.length || entry === editions[0], 'Add the released commit for ' + note.title)
    for (const sha of note.commits) {
      assert.match(sha, /^[a-f0-9]{40}$/)
      assert(history.has(sha), sha)
      if (entry.date === entry.id) assert.equal(history.get(sha), entry.date)
      linked.add(sha)
    }
    count++
  }
}
for (const sha of git('rev-list', '--first-parent', '8bb1bde88ace520275d5b03056b4215632e508c8').split('\n'))
  assert(linked.has(sha), sha)
const base = process.argv[2]
if (base) {
  assert.match(base, /^[a-f0-9]{7,40}$/)
  const original = git('show', base + ':lib/change-log.ts')
  assert(
    !original.includes("'" + editions[0].id + "'") && !original.includes('"' + editions[0].id + '"'),
    'Add a new release entry before shipping'
  )
}
console.log(ids.size + ' editions, ' + count + ' changes, ' + linked.size + ' linked revisions verified')
