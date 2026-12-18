import { failure, fromResponse } from '../src/errors.mjs'
import { diagnostic } from './diagnostics.mjs'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createConnection, createServer as ipcServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'

// Only this instance can be stopped. No PID lookup and no HTTP control endpoint.
const address=id=>{
  if(!/^[a-f0-9]{32}$/.test(id))throw failure('INVALID_SESSION')
  const name='mr-'+id
  if(process.platform==='win32')return '\\\\.\\pipe\\'+name
  const dir=Buffer.byteLength(tmpdir())<=64?tmpdir():'/tmp'
  return join(dir,name)
}

export async function stopSession(id){
  const client=createConnection(address(id))
  client.setTimeout(4000,()=>client.destroy(failure('STOP_TIMEOUT')))
  try{
    await once(client,'connect')
    client.write('stop '+id+'\n')
    const [response]=await once(client,'data')
    if(String(response)!=='stopped')throw failure('STOP_UNCONFIRMED')
    return {ok:true,stopped:true}
  }finally{client.destroy()}
}

export function startSession(options){
  const worker=fork(fileURLToPath(import.meta.url),['serve-local'],{
    detached:true,stdio:['ignore','ignore','ignore','ipc'],windowsHide:true,execArgv:[]
  })
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{worker.kill();fail(failure('START_TIMEOUT'))},30000)
    function fail(error){clearTimeout(timeout);reject(error)}
    worker.once('error',fail)
    worker.once('exit',()=>fail(failure('START_FAILED')))
    worker.once('message',result=>{
      clearTimeout(timeout)
      worker.unref()
      if(result.ok)resolve(result)
      else fail(fromResponse(result, 'START_FAILED'))
    })
    worker.send(options)
  })
}

export async function listenLocal(server,port){
  const listen=async n=>{
    server.listen(n,'127.0.0.1')
    await once(server,'listening')
  }
  try{await listen(port??4687)}
  catch(e){
    if(e.code!=='EADDRINUSE'||port!==undefined)throw e
    await listen(0)
  }
  return 'http://127.0.0.1:'+server.address().port+'/'
}

async function serve({file,parts,port,project,browserOnly}){
  const {createServer}=await import('../src/server.mjs')
  const {prepareWorkspace}=await import('./workspace.mjs')
  const workspace=await prepareWorkspace(file,parts,project,{browserOnly})
  const model=workspace.source?.model
  const server=createServer({file,parts,...(browserOnly?{}:workspace)})
  const url=await listenLocal(server,port)
  for(const path of ['/boot.json','/',...(model?['/model.glb']:[]),'/app.mjs','/three/three.module.js']){
    const response=await fetch(new URL(path,url),{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(3000)})
    if(!response.ok)throw failure('READINESS_FAILED', path)
  }
  const session=randomBytes(16).toString('hex')
  const channel=ipcServer(socket=>{
    socket.on('error',()=>socket.destroy())
    socket.setTimeout(3000,()=>socket.destroy())
    let text=''
    socket.on('data',chunk=>{
      text+=chunk
      if(text.length>40)return socket.destroy()
      if(!text.endsWith('\n'))return
      if(text!=='stop '+session+'\n')return socket.destroy()
      socket.removeAllListeners('data')
      channel.close()
      server.close(()=>socket.end('stopped'))
      server.closeAllConnections()
    })
  })
  process.umask(0o077)
  channel.listen(address(session))
  await once(channel,'listening')
  if(workspace.home){
    await (await import('./launcher.mjs')).advertise(url,workspace.home,session)
    return {ok:true,url,session,mode:'home',sample:false,name:null,count:0,modelSha256:null,manifestSha256:null}
  }
  return {ok:true,url,session,name:model.name,sample:!file,mode:model.explicit?'parts':'nodes',
    count:model.parts.length,modelSha256:model.modelSha256,manifestSha256:model.manifestSha256}
}

if(process.argv[2]==='serve-local'&&process.send&&process.argv[1]===fileURLToPath(import.meta.url)){
  process.once('disconnect',()=>process.exit(1))
  process.once('message',async options=>{
    try{
      const result=await serve(options)
      process.send(result,err=>{
        if(err)process.exit(1)
        process.removeAllListeners('disconnect')
        process.disconnect()
      })
    }catch(e){process.send({ok:false,...diagnostic(e)},()=>process.exit(1))}
  })
}
