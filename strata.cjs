'use strict'
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

function shallowBoundaries(directory) {
  // Ask Git for the shared metadata path, including in linked worktrees.
  const file = execFileSync('git', ['-C',directory,'rev-parse','--git-path','shallow'],
    {encoding:'utf8',stdio:['ignore','pipe','pipe']}).replace(/\r?\n$/, '')
  try {
    const ids = readFileSync(resolve(directory,file),'utf8')
    return new Set(ids.split(/\s+/).filter(Boolean))
  } catch (error) {
    if (error.code === 'ENOENT') return new Set()
    throw error
  }
}

// With --name-status -z a rename has two paths. Only the destination
// participates in co-edit counts for this commit.
function changedPaths(fields, commit, renames) {
  const paths = []
  for (let i = 0; i < fields.length;) {
    const status = fields[i++]
    if (/^R[0-9]+$/.test(status)) {
      const from = fields[i++], to = fields[i++]
      if (!from || !to) throw Error('Incomplete rename in Git log')
      renames.push({commit,from,to,similarity:Number(status.slice(1))})
      paths.push(to)
    } else {
      if (!/^[ADMTUXB]$/.test(status) || !fields[i]) throw Error('Unexpected Git file status')
      paths.push(fields[i++])
    }
  }
  return paths
}

function analyze(directory, limit = 200, {detectRenames = false} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000)
    throw Error('Commit count must be an integer between 1 and 2000')

  const boundaries = shallowBoundaries(directory)
  const renames = []
  const format = detectRenames
    ? ['--find-renames=50%', '-l1000', '--name-status']
    : ['--no-renames', '--name-only']
  // NUL cannot occur in Git paths. Empty fields separate commit records.
  const log = execFileSync('git', [
    '-C', directory, 'log', '--root', '--no-merges', ...format, '--no-color',
    '--no-ext-diff', '--no-show-signature', '-n', String(limit),
    '--format=%x00%H', '-z', 'HEAD', '--'
  ], {encoding:'utf8', maxBuffer:64 * 1024 * 1024, stdio:['ignore','pipe','pipe']})

  const hits = new Map(), histories = new Map()
  let commits = 0, skipped = 0, shallowExcluded = 0
  for (const block of log.split('\0\0')) {
    const parts = block.replace(/^\0/, '').split('\0')
    const id = parts.shift()
    if (!id) continue
    // Git presents a truncated history as a root diff of the entire tree.
    if (boundaries.has(id)) { shallowExcluded++; continue }
    commits++
    // Git inserts one LF between the header and the first path or status.
    if (parts.length) parts[0] = parts[0].replace(/^\n/, '')
    const fields = parts.filter(Boolean)
    const paths = [...new Set(detectRenames ? changedPaths(fields,id,renames) : fields)]
    for (const file of paths) hits.set(file, (hits.get(file) || 0) + 1)
    // Bulk imports and generated changes can swamp pair counts.
    if (paths.length > 50) { skipped++; continue }
    // Share the same path list across all files touched by this commit.
    for (const file of paths) {
      if (!histories.has(file)) histories.set(file, [])
      histories.get(file).push(paths)
    }
  }

  // Count one file's neighbors at a time. Only repeated pairs need to
  // survive until ranking, and each pair belongs to its smaller path.
  const pairs = new Map()
  for (const [file, history] of histories) {
    if (history.length < 2) continue
    const counts = new Map()
    for (const paths of history) {
      for (const other of paths) {
        if (other > file) counts.set(other, (counts.get(other) || 0) + 1)
      }
    }
    for (const [other, count] of counts) {
      if (count >= 2) pairs.set(JSON.stringify([file, other]), count)
    }
  }
  const rank = map => [...map].sort(([a,x],[b,y]) => y-x || a.localeCompare(b))
  return {
    commits, skipped, shallow:boundaries.size > 0, shallowExcluded,
    ...(detectRenames ? {renames} : {}),
    files:rank(hits).map(([path,count]) => ({path,count})),
    pairs:rank(pairs)
      .map(([key,count]) => ({paths:JSON.parse(key),count}))
  }
}

function escapeHtml(value) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

function report(data) {
  function row(label, count) {
    const width = 100 * count / data.commits
    return '<li><div><code>' + escapeHtml(label) + '</code><b>' + count +
      '</b></div><i style="width:' + width + '%"></i></li>'
  }
  const warning = data.shallow
    ? '<p><strong>Shallow repository.</strong> History may be incomplete. ' +
      'Boundary commits excluded from this sample: ' + data.shallowExcluded +
      '. For full history, run <code>git fetch --unshallow</code> from a complete remote and regenerate the report.</p>'
    : ''
  const moves = data.renames
    ? '<h2>Detected renames (' + data.renames.length + ')</h2>' +
      '<p>Each move counts at the destination only. Earlier edits stay under the old path. ' +
      'Showing up to 20 moves with Git similarity scores.</p><ul>' +
      data.renames.slice(0,20).map(move => '<li><code>' + move.commit.slice(0,10) + ' · ' +
        escapeHtml(move.from) + ' → ' + escapeHtml(move.to) + '</code> · ' +
        move.similarity + '%</li>').join('') + '</ul>'
    : ''
  const files = data.files.slice(0,20).map(f => row(f.path,f.count)).join('')
  const pairs = data.pairs.slice(0,15).map(p => row(p.paths.join('  ↔  '),p.count)).join('')
  return '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Git Strata</title>' +
    '<style>body{background:#10151c;color:#faf6eb;max-width:960px;margin:6vh auto;padding:0 5%;font:16px system-ui}' +
    'h1{font-size:clamp(44px,8vw,86px);margin:0;letter-spacing:-.06em}p{color:#becbd8;line-height:1.6}' +
    'ul{padding:0;list-style:none}li{padding:12px 0;border-bottom:1px solid #283542}' +
    'div{display:flex;justify-content:space-between;gap:20px}code{overflow-wrap:anywhere;white-space:pre-wrap}' +
    'i{display:block;height:5px;background:#63ebbf;margin-top:10px}section i{background:#ffaf66}' +
    'h2{margin-top:48px}</style><main><h1>Git Strata</h1><p>' +
    data.commits + ' non-merge commits · ' + data.files.length + ' distinct paths</p>' + warning +
    '<h2>Most edited files</h2><p>Bar length shows the fraction of commits touching each file.</p><ul>' +
    (files || '<li>No changed files.</li>') + '</ul><section><h2>Files edited together</h2><p>' +
    data.skipped + ' bulk commits excluded from pair counts. Minimum two shared commits.</p><ul>' +
    (pairs || '<li>No repeated pairs in this sample.</li>') + '</ul></section>' + moves + '</main></html>'
}

module.exports = {analyze,report}
if (require.main === module) {
  try {
    const args = process.argv.slice(2)
    const json = args.includes('--json')
    const detectRenames = args.includes('--detect-renames')
    const [dir='.', count='200'] = args.filter(a => a !== '--json' && a !== '--detect-renames')
    const data = analyze(dir,Number(count),{detectRenames})
    process.stdout.write(json ? JSON.stringify(data,null,2) : report(data))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
