const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {execFileSync} = require('node:child_process')
const {analyze,report} = require('./strata.cjs')

function repo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'strata-'))
  t.after(() => fs.rmSync(cwd,{recursive:true,force:true}))
  const git = (...args) => execFileSync('git',args,{cwd,stdio:'pipe'})
  git('init','-q')
  function commit(files) {
    for (const name of files) fs.appendFileSync(path.join(cwd,name),'edit\n')
    git('add','.')
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid',
        'commit','--no-gpg-sign','--allow-empty','-qm','sample')
  }
  return {cwd,commit,git}
}

test('counts edits, repeated pairs and empty commits in real Git history',t => {
  const {cwd,commit} = repo(t)
  commit(['a file','b'])
  commit([])
  commit(['a file','b','c'])
  commit(['c'])
  const data = analyze(cwd)
  assert.equal(data.commits,4)
  assert.deepEqual(data.pairs,[{paths:['a file','b'],count:2}])
  assert.equal(data.files.length,3)
  assert.equal(analyze(cwd,1).files[0].path,'c')
})
test('bulk changes count toward files only',t => {
  const {cwd,commit} = repo(t)
  commit(Array.from({length:51},(_,i) => 'asset'+i))
  const result = analyze(cwd)
  assert.equal(result.skipped,1)
  assert.equal(result.files.length,51)
})
test('escapes markup in file names',() => {
  const html = report({files:[{path:'<script>&',count:1}],pairs:[],commits:1,skipped:0})
  assert.ok(html.includes('&lt;script&gt;&amp;'))
  assert.ok(!html.includes('<script>'))
})
test('rejects out-of-range history sizes',() => {
  for (const count of [0,1.25,2001,NaN]) assert.throws(()=>analyze('.',count),/integer/)
})
test('counts initial files even when Git hides root diffs',t => {
  const {cwd,commit} = repo(t)
  commit(['first'])
  execFileSync('git',['config','--local','log.showRoot','false'],{cwd})
  assert.deepEqual(analyze(cwd).files,[{path:'first',count:1}])
})
test('keeps unusual paths intact in reports and pair counts',t => {
  const {cwd,commit} = repo(t)
  const names=['two words','café','a&b']
  // Windows disallows control characters in file names.
  if (process.platform!=='win32') names.push('\nleading','tab\there','line\nbreak')
  commit(names)
  commit(names)
  const data = analyze(cwd)
  assert.deepEqual(data.files.map(f=>f.path).sort(),names.slice().sort())
  assert.ok(data.files.every(f=>f.count===2))
  assert.equal(data.pairs.length,names.length*(names.length-1)/2)
  assert.ok(data.pairs.every(p=>p.count===2 && p.paths.every(name=>names.includes(name))))
  assert.ok(report(data).includes('<code>a&amp;b</code>'))
})
test('counts shared commits independently of path frequency and bulk edits',t => {
  const {cwd,commit} = repo(t)
  commit(['a','b','c',...Array.from({length:47},(_,i)=>'first'+i)])
  commit(['b','c','once'])
  commit(['a','b'])
  commit(['c','b'])
  commit(['a','b','c',...Array.from({length:48},(_,i)=>'bulk'+i)])
  const data=analyze(cwd)
  assert.equal(data.skipped,1)
  assert.equal(data.files.find(f=>f.path==='b').count,5)
  assert.deepEqual(data.pairs,[
    {paths:['b','c'],count:3},
    {paths:['a','b'],count:2}
  ])
})

test('includes both histories but excludes merge-only edits and merge commits from the limit',t => {
  const {cwd,commit,git} = repo(t)
  commit(['base'])
  const primary = git('branch','--show-current').toString().trim()
  git('checkout','-qb','topic-fixture')
  commit(['topic'])
  git('checkout','-q',primary)
  commit(['primary'])
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid',
      'merge','--no-commit','--no-ff','topic-fixture')
  commit(['only-in-merge'])
  const all = analyze(cwd)
  assert.equal(all.commits,3)
  assert.deepEqual(all.files.map(f=>f.path).sort(),['base','primary','topic'])
  assert.deepEqual(all.pairs,[])
  const limited = analyze(cwd,2)
  assert.equal(limited.commits,2)
  assert.ok(limited.files.every(f=>f.path!=='only-in-merge'))
})
