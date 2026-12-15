import { failure } from '/src/errors.mjs'
// Each revision is independent. An interrupted write leaves the previous record intact.
let connection
function database(){
  return connection??=new Promise((resolve,reject)=>{
    const r=indexedDB.open('meshreview-local',1)
    r.onupgradeneeded=()=>r.result.createObjectStore('reviews')
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
}
export const keyOf=m=>m.modelSha256+'@'+(m.manifestSha256??'nodes')
export async function read(model){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const r=db.transaction('reviews').objectStore('reviews').get(keyOf(model))
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
}
export async function write(model,data,expected){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('reviews','readwrite')
    const key=keyOf(model), store=tx.objectStore('reviews'), request=store.get(key)
    const revision=crypto.randomUUID()
    tx.oncomplete=()=>resolve(revision)
    tx.onabort=()=>reject(tx.error||failure('STORAGE_CONFLICT'))
    request.onsuccess=()=>{
      if((request.result?.revision??null)!==expected){tx.abort();return}
      store.put({...data,revision},key)
    }
  })
}
