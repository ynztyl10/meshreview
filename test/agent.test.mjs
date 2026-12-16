import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { demo } from '../src/server.mjs'
import { hash } from '../src/diff.mjs'

const cli=fileURLToPath(new URL('../bin/meshreview.mjs',import.meta.url))
function run(cwd,code,...args){
  const r=spawnSync(process.execPath,[cli,...args],{cwd,env:{...process.env,MESHREVIEW_HOME:join(cwd,'data')},encoding:'utf8',timeout:15000})
  assert.equal(r.status,code,r.error?.message||r.stderr||r.stdout)
  return JSON.parse(code===1?r.stderr:r.stdout)
}

test('CLI rejects duplicate options before processing inputs, including aliases and inline values',()=>{
  for(const [name,...args] of [
    ['issue','--issue','first','--issue','second'],
    ['issue','--issue','first','--issue=second'],
    ['project','--project=a','--project=b'],
    ['parts','--parts=a','--parts=a'],
    ['review','--review=a','--review','b'],
    ['out','--out','a','--out=b'],
    ['port','--port=0','--port=1'],
    ['install','--install','--install'],
    ['help','-h','--help']
  ]){
    const result=run(process.cwd(),1,'diff',demo.file,demo.file,...args)
    assert.equal(result.ok,false)
    assert.equal(result.code,'DUPLICATE_OPTION')
    assert.deepEqual(result.args,[name])
  }
})

test('CLI diff can compare a pinned anonymous instance against the same GLB',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'mr-pinned-'))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  const data=await readFile(demo.file)
  const end=20+data.readUInt32LE(12)
  const gltf=JSON.parse(data.subarray(20,end))
  delete gltf.nodes[7].name
  data.fill(32,20,end).write(JSON.stringify(gltf),20)
  const manifest=JSON.parse(await readFile(demo.parts))
  manifest.steps.flatMap(s=>s.parts).find(p=>p.id==='Ring@1').node=7
  manifest.modelSha256=await hash(data)
  await writeFile(join(cwd,'source.glb'),data)
  await writeFile(join(cwd,'parts.json'),JSON.stringify(manifest))
  assert.deepEqual(run(cwd,0,'diff','source.glb','source.glb','--parts=parts.json'),
    {ok:true,changed:[],unexpected:[],uncertain:[]})
})

test('doctor and help work before installing any dependency',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'mr-doctor-'))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  // Run the relocated bin with its project package.json but no node_modules.
  await mkdir(join(cwd,'bin'))
  for(const file of ['meshreview.mjs','runtime.mjs','session.mjs','diagnostics.mjs','messages.mjs']){
    await copyFile(new URL('../bin/'+file,import.meta.url),join(cwd,'bin',file))
  }
  await mkdir(join(cwd,'src'))
  for (const file of ['errors.mjs','error-schema.mjs','en.mjs','zh.mjs','locale.mjs']) {
    await copyFile(new URL('../src/'+file,import.meta.url),join(cwd,'src',file))
  }
  await copyFile(new URL('../package.json',import.meta.url),join(cwd,'package.json'))
  const command=arg=>spawnSync(process.execPath,['bin/meshreview.mjs',arg],{cwd,encoding:'utf8'})
  assert.equal(command('--help').status,0)
  const status=command('doctor')
  assert.equal(status.status,1)
  assert.equal(JSON.parse(status.stdout).ok,false)
})

test('agent launches local model with spaces, verifies readiness and stops only the returned session',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'mr-local-'))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  const name='相机 v1.glb'
  await copyFile(demo.file,join(cwd,name))
  await copyFile(demo.parts,join(cwd,'parts.json'))
  assert.equal(run(cwd,0,'doctor').ok,true)
  const ready=run(cwd,0,'start',name,'--parts','parts.json','--port','0')
  try{
    assert.equal(ready.sample,false)
    assert.equal(ready.name,name)
    assert.equal(ready.mode,'parts')
    assert.equal(ready.count,9)
    assert.equal(new URL(ready.url).hostname,'127.0.0.1')
    assert.equal(run(cwd,1,'stop','../bad').ok,false)
    assert.equal(run(cwd,1,'start','--port',new URL(ready.url).port).ok,false)
    const boot=await (await fetch(ready.url+'boot.json')).json()
    assert.equal(boot.name,name)
    assert.ok(boot.project.automatic)
    assert.ok(boot.recent.token)
  }finally{assert.equal(run(cwd,0,'stop',ready.session).stopped,true)}
  const saved=run(cwd,0,'start',name,'--parts','parts.json','--port','0','--project','本地项目')
  try{
    const {project}=await (await fetch(saved.url+'boot.json')).json()
    assert.ok(project.token)
    const headers={'X-MeshReview-Token':project.token}
    assert.equal((await fetch(saved.url+'project/review',{headers})).status,204)
  }finally{assert.equal(run(cwd,0,'stop',saved.session).stopped,true)}
  assert.equal(run(cwd,1,'start','missing.glb').ok,false)
  const home=run(cwd,0,'start','--port','0')
  try{
    assert.equal(home.mode,'home')
    assert.equal(home.sample,false)
    const opened=run(cwd,0,'open',name,'--parts','parts.json')
    assert.equal(opened.session,home.session)
    assert.equal(opened.name,name)
    assert.ok(opened.url.startsWith(home.url+'#project='))
  }finally{assert.equal(run(cwd,0,'stop').stopped,true)}
  assert.equal(run(cwd,1,'stop').code,'NO_BACKGROUND')
  const auto=run(cwd,0,'open',name)
  try{assert.ok(auto.session)}finally{assert.equal(run(cwd,0,'stop',auto.session).stopped,true)}
})
