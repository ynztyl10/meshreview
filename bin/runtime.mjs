// Keep discovery and setup usable in a freshly unpacked directory.
import { failure } from '../src/errors.mjs'
import { diagnostic } from './diagnostics.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require=createRequire(import.meta.url)
const root=fileURLToPath(new URL('../',import.meta.url))
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const pkg=read(join(root,'package.json'))
const expected=pkg.dependencies.three
const lock=join(root,'package-lock.json')

function installed(){
  try{
    const build=dirname(require.resolve('three'))
    return read(join(build,'..','package.json')).version
  }catch{return null}
}

export function runtime(install=false){
  if(Number(process.versions.node.split('.')[0])<22)throw failure('NODE_VERSION')
  let three=installed()
  const canInstall=existsSync(lock)&&!existsSync(join(root,'node_modules'))
  if(install&&three!==expected&&canInstall){
    const pinned=read(lock).packages?.['node_modules/three']
    if(pinned?.version!==expected || !pinned.integrity)throw failure('INVALID_INSTALL')
    const args=['ci','--ignore-scripts','--no-fund','--no-audit','--workspaces=false','--prefer-offline']
    const windows=process.platform==='win32'
    // Windows npm.cmd needs cmd.exe. All arguments are constants, even for paths with spaces.
    const result=spawnSync(windows?'cmd.exe':'npm',windows?['/d','/s','/c','npm.cmd',...args]:args,
      {cwd:root,stdio:['ignore',2,2],timeout:120000,windowsHide:true})
    if(result.error||result.status!==0)throw failure('INSTALL_FAILED')
    three=installed()
  }
  const ok=three===expected
  const code=canInstall?'DEPENDENCY_MISSING':'DEPENDENCY_VERSION'
  return {ok,version:pkg.version,node:process.versions.node,three,expected,
    ...(!ok?{code,hint:diagnostic(failure(code)).error}:{})}
}
