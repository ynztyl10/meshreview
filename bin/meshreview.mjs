#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { runtime } from './runtime.mjs'
import { startSession, stopSession } from './session.mjs'

const usage=`MeshReview · Local 3D review · Node.js 22+

  meshreview start --install [model.glb] [--parts parts.json] [--port 0]
  meshreview mcp [model.glb] [--parts parts.json] [--root revisions] [--port 0] [--install]
  meshreview doctor [--install]
  meshreview stop SESSION
  meshreview review model.glb [--parts parts.json] --review notes.zip [--issue UUID] [--out NEW_DIR]
  meshreview diff before.glb after.glb [--parts parts.json] [--review notes.zip] [--issue UUID]
  meshreview [model.glb] [--parts parts.json] [--port 4687]

start 在后台运行，返回 JSON 的 url 和 session。省略模型时使用九件相机。
mcp 提供 stdio 工具。仅在指定 --root 后可从此目录提交修订版供复核。
--install 仅在独立目录缺少依赖时按锁文件安装。只监听本机，不自动打开浏览器。
review 和 diff 可读原始 ZIP 或 review.json。多条批注做 diff 时请指定单个 UUID。
0 成功，1 输入或运行错误，2 超出授权或需要复核。`

const print=value=>console.log(JSON.stringify(value,null,2))
const options={
  port:{type:'string'},parts:{type:'string'},review:{type:'string'},issue:{type:'string'},out:{type:'string'},
  install:{type:'boolean'},root:{type:'string'},help:{type:'boolean',short:'h'}
}
const accepted={doctor:['install'],start:['port','parts','install'],serve:['port','parts'],stop:[],
  mcp:['port','parts','install','root'],
  review:['parts','review','issue','out'],diff:['parts','review','issue']}
async function main(){
  const {values:v,positionals:pos,tokens}=parseArgs({allowPositionals:true,options,tokens:true})
  const seen=new Set()
  for(const token of tokens){
    if(token.kind!=='option')continue
    if(seen.has(token.name))throw Error('重复参数 --'+token.name)
    seen.add(token.name)
  }
  if(v.help){console.log(usage);return}
  const action=Object.hasOwn(accepted,pos[0])?pos.shift():'serve'
  for(const key of Object.keys(v))if(!accepted[action].includes(key)||v[key]==='')throw Error('参数不适用 --'+key+'\n'+usage)
  const counts={doctor:[0],start:[0,1],serve:[0,1],mcp:[0,1],stop:[1],review:[1],diff:[2]}
  if(!counts[action].includes(pos.length)||(!pos.length&&v.parts)||pos.some(x=>!x))throw Error(usage)
  const port=v.port===undefined?undefined:Number(v.port)
  if(v.port!==undefined&&(!/^\d+$/.test(v.port)||port>65535))throw Error('端口需要为 0 至 65535 的整数')
  if(action==='stop')return print(await stopSession(pos[0]))

  const status=runtime(v.install)
  if(action==='doctor'){
    print(status)
    if(!status.ok)process.exitCode=1
    return
  }
  if(!status.ok)throw Error(status.hint)
  if(action==='mcp'){
    const {runMcp}=await import('./mcp.mjs')
    return runMcp({file:pos[0],parts:v.parts,port:port??0,root:v.root})
  }
  if(action==='start')return print(await startSession({file:pos[0],parts:v.parts,port}))
  if(action==='diff'||action==='review'){
    const {diffCommand,reviewCommand}=await import('./handoff.mjs')
    const result=await (action==='diff'?diffCommand:reviewCommand)(pos,v)
    print(result)
    if(!result.ok)process.exitCode=2
    return
  }
  const {createServer}=await import('../src/server.mjs')
  const server=createServer({file:pos[0],parts:v.parts})
  server.once('error',e=>{
    console.error(e.code==='EADDRINUSE'?'端口占用，请使用 --port 0 分配新端口':e.message)
    process.exitCode=1
  })
  server.listen(port??4687,'127.0.0.1',()=>console.log('MeshReview  http://127.0.0.1:'+server.address().port+'/'))
}
try{await main()}catch(e){
  console.error(JSON.stringify({ok:false,error:e.message}))
  process.exitCode=1
}
