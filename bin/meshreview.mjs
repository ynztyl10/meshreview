#!/usr/bin/env node
import { textFor } from './messages.mjs'
import { failure } from '../src/errors.mjs'
import { localDiagnostic } from './diagnostics.mjs'
import { parseArgs } from 'node:util'
import { runtime } from './runtime.mjs'
import { startSession, stopSession } from './session.mjs'

const usage=`MeshReview · ${textFor('title')} · Node.js 22+

  meshreview start [--install] [--port 0]
  meshreview open model.glb [--parts parts.json] [--install]
  meshreview start [--install] model.glb [--parts parts.json] [--port 0] [--project DIR | --browser-only]
  meshreview mcp [model.glb] [--parts parts.json] [--root revisions] [--port 0] [--project DIR | --browser-only] [--install]
  meshreview doctor [--install]
  meshreview stop [SESSION]
  meshreview review model.glb [--parts parts.json] --review notes.zip [--issue UUID] [--out NEW_DIR]
  meshreview diff before.glb after.glb [--parts parts.json] [--review notes.zip] [--issue UUID]
  meshreview [model.glb] [--parts parts.json] [--port 4687] [--project DIR | --browser-only]

${['startHelp','projectHelp','mcpHelp','installHelp','reviewHelp','languageHelp','exits'].map(textFor).join('\n')}`

const print=value=>console.log(JSON.stringify(value,null,2))
const options={
  port:{type:'string'},parts:{type:'string'},review:{type:'string'},issue:{type:'string'},out:{type:'string'},
  install:{type:'boolean'},root:{type:'string'},project:{type:'string'},'browser-only':{type:'boolean'},help:{type:'boolean',short:'h'}
}
const accepted={doctor:['install'],open:['install','parts'],start:['port','parts','install','project','browser-only'],serve:['port','parts','project','browser-only'],stop:[],
  mcp:['port','parts','install','root','project','browser-only'],
  review:['parts','review','issue','out'],diff:['parts','review','issue']}
async function main(){
  const {values:v,positionals:pos,tokens}=parseArgs({allowPositionals:true,options,tokens:true})
  const seen=new Set()
  for(const token of tokens){
    if(token.kind!=='option')continue
    if(seen.has(token.name))throw failure('DUPLICATE_OPTION', token.name)
    seen.add(token.name)
  }
  if(v.help){console.log(usage);return}
  const action=Object.hasOwn(accepted,pos[0])?pos.shift():'serve'
  for(const key of Object.keys(v))if(!accepted[action].includes(key)||v[key]==='')throw failure('INVALID_OPTION', key)
  const browserOnly=!!v['browser-only']
  if(browserOnly&&v.project)throw failure('CLI_USAGE')
  const counts={doctor:[0],start:[0,1],open:[1],serve:[0,1],mcp:[0,1],stop:[0,1],review:[1],diff:[2]}
  if(!counts[action].includes(pos.length)||(!pos.length&&v.parts)||pos.some(x=>!x))throw failure('CLI_USAGE')
  const port=v.port===undefined?undefined:Number(v.port)
  if(v.port!==undefined&&(!/^\d+$/.test(v.port)||port>65535))throw failure('INVALID_PORT')
  if(action==='stop')return print(pos.length?await stopSession(pos[0]):await (await import('./launcher.mjs')).stopDefault())

  const status=runtime(v.install)
  if(action==='doctor'){
    print(status)
    if(!status.ok)process.exitCode=1
    return
  }
  if(!status.ok)throw failure(status.code)
  if(action==='open'){
    const {openModel}=await import('./launcher.mjs')
    return print(await openModel(pos[0],v.parts))
  }
  if(action==='mcp'){
    const {runMcp}=await import('./mcp.mjs')
    return runMcp({file:pos[0],parts:v.parts,project:v.project,automatic:!browserOnly,port:port??0,root:v.root})
  }
  if(action==='start')return print(await startSession({file:pos[0],parts:v.parts,project:v.project,browserOnly,port}))
  if(action==='diff'||action==='review'){
    const {diffCommand,reviewCommand}=await import('./handoff.mjs')
    const result=await (action==='diff'?diffCommand:reviewCommand)(pos,v)
    print(result)
    if(!result.ok)process.exitCode=2
    return
  }
  const {createServer}=await import('../src/server.mjs')
  const {prepareWorkspace}=await import('./workspace.mjs')
  const workspace=await prepareWorkspace(pos[0],v.parts,v.project,{browserOnly})
  const server=createServer({file:pos[0],parts:v.parts,...workspace})
  server.once('error',e=>{
    console.error(JSON.stringify({ok:false,...localDiagnostic(e)}))
    process.exitCode=1
  })
  server.listen(port??4687,'127.0.0.1',async()=>{
    const url='http://127.0.0.1:'+server.address().port+'/'
    if(workspace.home){
      try{await (await import('./launcher.mjs')).advertise(url,workspace.home)}
      catch(error){console.error(JSON.stringify(localDiagnostic(error)))}
    }
    console.log('MeshReview  '+url)
  })
}
try{await main()}catch(e){
  const payload=localDiagnostic(e)
  if (['CLI_USAGE','INVALID_OPTION'].includes(payload.code)) {
    payload.error+='\n'+textFor('usage')
  }
  console.error(JSON.stringify({ok:false,...payload}))
  process.exitCode=1
}
