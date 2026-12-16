import { supportedLanguage } from './locale.mjs'
import { failure } from './errors.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const three = path.dirname(createRequire(import.meta.url).resolve('three'))
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.mjs':'text/javascript', '.jpg':'image/jpeg', '.glb':'model/gltf-binary', '.json':'application/json' }
const sample = path.join(root,'examples/pocket')
export const demo = {file:path.join(sample,'pocket.glb'), parts:path.join(sample,'parts.json')}

function regular(file) {
  const stat = fs.statSync(file)
  if (!stat.isFile()) throw failure('FILE_REQUIRED')
  return fs.realpathSync(file)
}
/**
 * @typedef {{boot:{token:string}, handle:(req:http.IncomingMessage,res:http.ServerResponse)=>Promise<void>}} LocalEndpoint
 * @param {{file?:string,parts?:string,home?:string,agent?:LocalEndpoint,project?:LocalEndpoint,recent?:LocalEndpoint,source?:{modelBytes:Buffer,partsBytes:Buffer|null}}} [options]
 */
export function createServer({file,parts,source,agent,project,recent,home}={}) {
  const assets = new Map()
  function set(url, src) {
    try {
      assets.set(url, Buffer.isBuffer(src) ? src : regular(src))
    } catch (error) {
      if (error instanceof Error) {
        if (url === '/model.glb') Object.assign(error, {inputRole:'baseModel'})
        if (url === '/parts.json') Object.assign(error, {inputRole:'manifest'})
      }
      throw error
    }
  }
  for(const name of ['index.html','app.mjs','documents.mjs','workbench.mjs','style.css','storage.mjs','icons.mjs','heat.mjs','agent.mjs',
    'dialog.mjs','compare.mjs','transport.mjs','language.mjs','messages.mjs','project.mjs']){
    set(name==='index.html'?'/':'/'+name,path.join(root,'web',name))
  }
  const locale = supportedLanguage(process.env.MESHREVIEW_LANG)
  if (locale) {
    const template = fs.readFileSync(path.join(root,'web/index.html'),'utf8')
    set('/', Buffer.from(template.replace('<html ', '<html data-language="'+locale+'" ')))
  }
  for(const name of fs.readdirSync(path.join(root,'src'))){
    if (/^[a-z-]+\.mjs$/.test(name) && name!=='server.mjs') set('/src/'+name,path.join(root,'src',name))
  }
  for(const name of ['three.core.js','three.module.js']) set('/three/'+name,path.join(three,name))
  const addons=path.resolve(three,'../examples/jsm')
  const fallback = !file
  // Project and MCP sessions keep the exact source buffers that were inspected, even when disk files change.
  if(!home){
    set('/model.glb',source?.modelBytes??(file||demo.file))
    if(parts||fallback)set('/parts.json',source?.partsBytes??(parts||demo.parts))
  }
  const init = JSON.stringify(home?{home,recent:recent?.boot}:{name:path.basename(file||demo.file),sample:fallback,
    manifest:assets.has('/parts.json'),agent:agent?.boot,project:project?.boot,recent:recent?.boot})
  const server=http.createServer((req,res)=>{
    /** @param {number} status @param {string|Buffer} [msg] */
    const send=(status,msg='')=>{res.statusCode=status;res.end(msg)}
    const host='127.0.0.1:'+req.socket.localPort
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-R6boo7iL+7+rSbZItZXrjz8VNp4zvZHtM9x+eRGKWQE='; img-src 'self' blob: data:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; worker-src 'self'")
    if (!req.url || !req.method) return send(400)
    const url=req.url.split('?')[0]
    const entry=url==='/' && req.headers['sec-fetch-mode']==='navigate'
    if(req.headers.host!==host || (req.headers.origin&&req.headers.origin!=='http://'+host) ||
        (req.headers['sec-fetch-site']==='cross-site'&&!entry))return send(403)
    const endpoint=url.startsWith('/agent/')?agent:url.startsWith('/project/')?project:
      url.startsWith('/recent/')?recent:undefined
    if(endpoint){
      if(req.headers['x-meshreview-token']!==endpoint.boot.token ||
          (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin') ||
          (req.method==='POST'&&req.headers.origin!=='http://'+host))return send(403)
      return endpoint.handle(req,res).catch(()=>send(500))
    }
    if(!['GET','HEAD'].includes(req.method))return send(405)
    if(url==='/boot.json'){
      res.setHeader('Content-Type',types['.json'])
      return send(200,init)
    }
    let src=assets.get(url)
    if(home&&url==='/sample.glb')src=demo.file
    if(home&&url==='/sample.json')src=demo.parts
    // Addons use relative ES module imports. No user-controlled filesystem roots.
    if(/^\/addons\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.js$/.test(url)){
      const dest=path.join(addons,url.slice('/addons/'.length))
      try{
        const real=regular(dest)
        if(real.startsWith(addons+path.sep))src=real
      }catch{}
    }
    if(!src)return send(404)
    try{
      const length=Buffer.isBuffer(src)?src.length:fs.statSync(src).size
      const type=types[path.extname(url==='/'?'index.html':url)]||'application/octet-stream'
      res.setHeader('Content-Type',type)
      res.setHeader('Content-Length',length)
      if(req.method==='HEAD')return send(200)
      if(Buffer.isBuffer(src))return send(200,src)
      const stream=fs.createReadStream(src)
      stream.on('error',()=>res.destroy())
      res.on('close',()=>stream.destroy())
      stream.pipe(res)
    }catch{send(404)}
  })
  return server
}
