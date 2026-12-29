import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Separate processes, same temporary on-disk PG store; never attach to a dev server.
const dir = await mkdtemp(join(tmpdir(), 'backpiece-persistence-'))
const program = `
import {transaction} from './lib/db.mjs'
import {handle,Problem} from './lib/session.mjs'
import {hash} from './lib/privacy/tokens.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const saved=process.env.DEMO
const req={cookies:{get:name=>name==='bp_demo'&&saved?{value:saved}:null},headers:new Headers()}
const {state,cookies}=await handle(req,{type:'open'})
if(!saved){
  await handle({ ...req,cookies:{get:name=>({value:cookies[name]})} },{type:'comment',id:'work1',text:'Survives restart',actor:state.me})
  process.stdout.write(cookies.bp_demo)
}else{
  assert.equal(state.posts.find(p=>p.id==='work1').comments.at(-1).text,'Survives restart')
  const file=new File([await readFile('public/art/relic.webp')],'test.webp',{type:'image/webp'})
  await assert.rejects(handle(req,{type:'upload',actor:'artist'},file),e=>e instanceof Problem&&e.status===401)
  const tokenHash=hash(saved)
  const [{network}]=await transaction(sql=>sql('select network from sessions where token_hash=$1',[tokenHash]))
  assert.ok(network)
  const before=Number((await transaction(sql=>sql('select count(*)::int as n from media where network=$1',[network])))[0].n)
  await transaction(sql=>sql(
    "insert into media(id,network,owner_id,content) values (gen_random_uuid(),$1,$2,decode(repeat('61',33554432),'hex'))",
    [network,state.me],
  ))
  await assert.rejects(
    handle({ ...req,cookies:{get:name=>({value:saved})} },{type:'upload',actor:state.me},file),
    e=>e instanceof Problem&&e.status===413,
  )
  const after=Number((await transaction(sql=>sql('select count(*)::int as n from media where network=$1',[network])))[0].n)
  assert.equal(after,before+1)
  const check=await handle({ ...req,cookies:{get:name=>({value:saved})} },{type:'open'})
  assert.equal(check.state.posts.find(p=>p.id==='work1').comments.at(-1).text,'Survives restart')
  let legacyBlocked=false
  try{
    await transaction(sql=>sql("update networks set body=coalesce(body,'{}'::jsonb)||jsonb_build_object('probe',true) where id=$1",[network]))
  }catch(e){
    legacyBlocked=String(e.message||e).includes('upgraded')
  }
  assert.ok(legacyBlocked,'structured networks must reject legacy body writes')
}
await (await globalThis.backpieceLocal).close()
`
function run(cookie = '') {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: '', BACKPIECE_DB: dir, DEMO: cookie, CURSOR_APP_ID: '' },
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return result.stdout
}
try {
  const cookie = run()
  assert.match(cookie, /^[a-f0-9]{64}$/)
  run(cookie)
  console.log(
    'PASS: cross-process demo persistence, upload auth, V3 media quota rollback, legacy body guard',
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}