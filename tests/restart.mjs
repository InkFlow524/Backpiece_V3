import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Separate processes, same temporary on-disk PG store; never attach to a dev server.
const dir = await mkdtemp(join(tmpdir(), 'backpiece-persistence-'))
const program = `
import {transaction} from './lib/db.mjs'
import {handle} from './lib/session.mjs'
import assert from 'node:assert/strict'
const saved=process.env.DEMO
const req={cookies:{get:name=>name==='bp_demo'&&saved?{value:saved}:null},headers:new Headers()}
const {state,cookies}=await handle(req,{type:'open'})
if(!saved){
  await handle({ ...req,cookies:{get:name=>({value:cookies[name]})} },{type:'comment',id:'work1',text:'Survives restart',actor:state.me})
  process.stdout.write(cookies.bp_demo)
}else{
  assert.equal(state.posts.find(p=>p.id==='work1').comments.at(-1).text,'Survives restart')
}
await (await globalThis.backpieceLocal).close()
`
function run(cookie = '') {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: '', BACKPIECE_DB: dir, DEMO: cookie },
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}
try {
  const cookie = run()
  assert.match(cookie, /^[a-f0-9]{64}$/)
  run(cookie)
  console.log('PASS: session and comment persist across two processes')
} finally {
  await rm(dir, { recursive: true, force: true })
}
