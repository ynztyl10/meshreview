// Keep discovery and setup usable in a freshly unpacked directory.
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
  if(Number(process.versions.node.split('.')[0])<22)throw Error('需要 Node.js 22 或更新版本')
  let three=installed()
  const canInstall=existsSync(lock)&&!existsSync(join(root,'node_modules'))
  if(install&&three!==expected&&canInstall){
    const pinned=read(lock).packages?.['node_modules/three']
    if(pinned?.version!==expected || !pinned.integrity)throw Error('请使用完整且版本一致的源码包或 Skill 包')
    const args=['ci','--ignore-scripts','--no-fund','--no-audit','--workspaces=false','--prefer-offline']
    const windows=process.platform==='win32'
    // Windows npm.cmd needs cmd.exe. All arguments are constants, even for paths with spaces.
    const result=spawnSync(windows?'cmd.exe':'npm',windows?['/d','/s','/c','npm.cmd',...args]:args,
      {cwd:root,stdio:['ignore',2,2],timeout:120000,windowsHide:true})
    if(result.error||result.status!==0)throw Error('依赖安装失败。检查 npm、网络、缓存和目录权限。'+(result.error?.message||''))
    three=installed()
  }
  const ok=three===expected
  return {ok,version:pkg.version,node:process.versions.node,three,expected,
    ...(!ok?{hint:canInstall?'在可信的独立包内使用 start --install 或 doctor --install':
      '依赖缺失或不匹配。请用完整包解压到新目录，保留原有 node_modules。'}:{})}
}
