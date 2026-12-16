import { failure } from '/src/errors.mjs'
import { describe, t, language, list, initLanguage } from './language.mjs'
import { $, el, button, p, row, close, dialog, fileInput, field } from './dialog.mjs'
import { openComparison } from './compare.mjs'
import { startup, loadWorkbench } from './transport.mjs'
import { icon } from './icons.mjs'
import { createWorkbench } from './workbench.mjs'
import * as db from './storage.mjs'
import { createViewer } from '/src/viewer.mjs'
import { parseManifest } from '/src/model.mjs'
import { buildReview, toMarkdown, validateReview } from '/src/review.mjs'
import { exportZip, importZip } from '/src/archive.mjs'
import { connectAgent } from './agent.mjs'

const all = selector => [...document.querySelectorAll(selector)]
const pressed = (el,value) => el.setAttribute('aria-pressed',String(value))
let timer
function notify(message){
  $('toast').textContent=message
  $('toast').hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>$('toast').hidden=true,3600)
}
function error(e){
  if($('modal').open)dialog(t('failed'),p(describe(e),'alert'),row(button(t('ok'),close)))
  else notify(describe(e))
}

let viewer,startupError,viewerFailed=false,recent,options,marking=false,expanded=null
let rows=[],pins=[],urls=[],refURL=null
const work=createWorkbench({
  storage:db, lock, render,
  load:(bytes,parts)=>{
    if(!viewer){
      viewerFailed=true
      viewer=createViewer($('model'),{onPick:pick,onChange:sync})
      viewerFailed=false
    }
    return viewer.load(bytes,parts)
  },
  connect:(connection,model,project)=>connectAgent(connection,model,{notify,error,comparison,project,storage:db})
})
const sampleLabels=new Map([
  ['Body@1','body'],['Cap@1','cap'],['Grip@1','grip'],['Shutter@1','shutter'],
  ['Flash@1','flash'],['Mount@1','mount'],['Ring@1','ring'],['Optic@1','optic'],['Glass@1','glass']
])
const partLabels=new Map()
const display=id=>partLabels.get(id)??id
const access=ids=>ids.length?t('allowed',{ids:list(ids)}):t('readOnly')
const total=()=>t(work.current.model.explicit?'partCount':'nodeCount',{count:work.current.model.parts.length})
const issues=()=>work.current?.review.issues||[]
const selectedPart=i=>i.hit?.id||i.selectedId
function tab(notes){
  const {draft}=work
  $('parts-panel').hidden=notes||!!draft
  $('notes-panel').hidden=!notes||!!draft
  $('editor').hidden=!draft
  pressed($('notes-tab'),notes)
  pressed($('parts-tab'),!notes)
}
function lock(){
  const model=work.current?.model
  for(const id of ['parts-tab','notes-tab','open','compare','export','spread','pin','inspect','reset']){
    $(id).disabled=work.blocked||(!model&&id!=='open')
  }
  $('spread').disabled||=!model?.explicit
  $('home').inert=work.busy
  $('language').disabled=work.busy
  $('side').inert=work.busy
  $('help').disabled=work.busy
  $('save').disabled=$('attach').disabled=work.busy||!!work.draft?.pending
  $('busy').hidden=!work.loading&&!!model
  if(work.loading)$('busy').textContent=t('loading')
  else if(model)sync()
  else showStartupStatus()
}
function mode(mark){
  marking=mark
  pressed($('pin'),mark)
  pressed($('inspect'),!mark)
  $('viewport').classList.toggle('marking',mark)
  $('pins').style.visibility=mark?'hidden':''
  $('hint').textContent=t(work.draft?'draftHint':mark?'markHint':expanded?'layoutHint':work.current?.model.explicit?'normalHint':'nodeHint')
}
function showSelection(){
  const id=work.selected
  viewer.select(id)
  $('whole').hidden=!id
  $('part-tip').textContent=id?display(id):t(work.current.model.explicit?'partTip':'nodeTip')
  sync()
}
function choose(id,scroll=false){
  if(!work.select(id))return
  mode(false)
  tab(false)
  showSelection()
  if(id){
    if(work.current.model.explicit&&!expanded)viewer.toggle(id)
    if(scroll){
      const part=rows.find(a=>a.id===id).item
      if(part.hidden){$('filter').value='';filter()}
      part.scrollIntoView({block:'nearest'})
    }
  }
}
function pick(hit){
  if(!work.current||work.blocked)return
  if(marking){
    if(hit)edit(hit)
    else notify(t('pickSurface'))
  }else choose(hit?.id??null,true)
}
function place(element,point){
  element.hidden=!point.visible
  if(!point.visible)return
  element.style.left=point.x+'px'
  element.style.top=point.y+'px'
  if(point.maxWidth)element.style.maxWidth=point.maxWidth+'px'
}
function sync(){
  if(!viewer||!work.current||work.loading)return
  const {selected,active,current:{model}}=work
  const state=viewer.snapshot()
  if(expanded!==state.layout){
    expanded=state.layout
    $('spread').replaceChildren(icon(expanded?'cube':'grid'),expanded?t('collapse'):t('spread'))
    pressed($('spread'),expanded)
    mode(marking)
  }
  for(const b of all('[data-view]'))pressed(b,b.dataset.view===state.view)
  for(const b of all('[data-color]'))pressed(b,b.dataset.color===state.background)
  const out=new Set(state.detached)
  $('putback').hidden=expanded||!out.size
  $('assembly').textContent=!model.explicit?t('nodeMode'):expanded?t('laidOut'):out.size?t('detached',{count:out.size}):t('assembled')
  for(const {id,item,label} of rows){
    const detached=!expanded&&out.has(id)
    if(item.classList.toggle('out',detached)!==(item.dataset.out==='true')){
      item.dataset.out=String(detached)
      item.querySelector('svg').replaceWith(icon(detached?'back':'cube'))
    }
    item.classList.toggle('current',id===selected)
    label.classList.toggle('selected',id===selected)
    place(label,viewer.label(id))
  }
  for(const {item,hit,id} of pins){
    item.classList.toggle('selected',!!id&&id===active)
    place(item,viewer.project(hit))
  }
  for(const card of all('.issue'))card.classList.toggle('current',card.dataset.id===active)
}
function filter(){
  const q=$('filter').value.toLowerCase().trim()
  for(const {item} of rows)item.hidden=!item.title.toLowerCase().includes(q)
  $('count').textContent=(q?rows.filter(r=>!r.item.hidden).length+' / ':'')+total()
}
function renderParts(){
  const {model}=work.current
  $('part-count').textContent=model.parts.length
  $('list').replaceChildren()
  $('labels').replaceChildren()
  rows=model.parts.map(({id},index)=>{
    const name=display(id)
    const item=button('',()=>choose(id),'part')
    item.dataset.piece=id
    item.title=name===id?id:name+' · '+id
    item.append(el('span','num mono',String(index+1).padStart(2,'0')),icon('cube'),el('span','name',name))
    if(name!==id)item.append(el('span','code',id))
    const label=button(name,()=>choose(id,true),'badge3d')
    label.title=item.title
    label.hidden=true
    $('labels').append(label)
    $('list').append(item)
    return {id,item,label}
  })
  filter()
}
function renderPins(){
  const {draft}=work
  $('pins').replaceChildren()
  pins=[]
  const addPin=(hit,id,title,action,isDraft)=>{
    if(!hit)return
    const item=button(title,action,'spot'+(isDraft?' unsaved':''))
    item.setAttribute('aria-label',isDraft?t('unsaved'):t('pinLabel',{number:title}))
    item.hidden=true
    $('pins').append(item)
    pins.push({item,hit,id})
  }
  issues().forEach((i,n)=>{
    if(i.id!==draft?.previous?.id)addPin(i.hit,i.id,String(n+1),()=>replay(i),false)
  })
  if(draft)addPin(draft.hit,null,'+',()=>{},true)
  sync()
}
function replay(i){
  if(!work.select(selectedPart(i),i.id))return
  mode(false)
  tab(true)
  viewer.restore(i.view)
  showSelection()
  $('notes').querySelector('.current')?.scrollIntoView({block:'nearest'})
}
function renderNotes(){
  const {images}=work.current
  for(const url of urls)URL.revokeObjectURL(url)
  urls=[]
  $('note-count').textContent=issues().length
  $('notes').replaceChildren()
  if(!issues().length)$('notes').append(el('div','empty',icon('pin'),t('empty')))
  issues().forEach((i,index)=>{
    const card=el('article','issue')
    card.dataset.id=i.id
    const preview=button('',()=>replay(i),'preview')
    preview.title=t('restore')
    preview.append(el('div','row-title',el('span','code','#'+(index+1)),display(selectedPart(i))),p(i.note),
      el('span','muted',i.allowedIds.length?access(i.allowedIds):t('locked')))
    for(const key of [i.image,i.reference]){
      if(!key||!images.has(key))continue
      const img=el('img')
      img.alt=key===i.image?t('screenshot'):t('reference')
      img.src=URL.createObjectURL(images.get(key))
      urls.push(img.src)
      preview.append(img)
    }
    card.append(preview,row(button(t('edit'),()=>{replay(i);edit(i.hit,i)}),
      button(t('copy'),()=>copyIssue(i)),button(t('delete'),()=>removeIssue(i),'danger')))
    $('notes').append(card)
  })
  renderPins()
}
function showReference(blob){
  if(refURL)URL.revokeObjectURL(refURL)
  refURL=blob?URL.createObjectURL(blob):null
  if(blob)$('ref-image').src=refURL
  else $('ref-image').removeAttribute('src')
  $('ref-image').hidden=$('remove-ref').hidden=!blob
  $('attach').replaceChildren(icon('image'),blob?t('replaceRef'):t('attach'))
}
const checked=()=>all('#allow-list input:checked').map(n=>n.value)
function edit(hit,previous){
  if(!work.edit(hit,previous))return
  const {id}=work.draft
  const {model}=work.current
  $('toast').hidden=true
  showSelection()
  tab(true)
  mode(false)
  editorLabels()
  for(const node of all('.allow-head, .editor-body .muted, #allow-list'))node.hidden=!model.explicit
  $('note').value=previous?.note??''
  const count=()=>$('allow-count').textContent=checked().length+' / '+model.parts.length
  $('allow-list').replaceChildren()
  const ordered=[...model.parts].sort((a,b)=>Number(b.id===id)-Number(a.id===id))
  for(const part of model.explicit?ordered:[]){
    const input=el('input')
    input.type='checkbox'
    input.value=part.id
    input.checked=!!previous?.allowedIds.includes(part.id)
    input.onchange=count
    const label=el('label','',input,el('span','name',display(part.id)))
    if(display(part.id)!==part.id)label.append(el('span','code',part.id))
    $('allow-list').append(label)
  }
  count()
  renderPins()
  $('allow-list').scrollTop=$('editor').firstElementChild.scrollTop=0
  $('note').focus({preventScroll:true})
}
function editorLabels(){
  const {id,previous,hit,ref}=work.draft
  const {model}=work.current
  $('edit-title').textContent=t(previous?'editNote':'newNote')
  $('target').replaceChildren(t(hit?'hit':'selected',{part:display(id)}),
    el('small','mono',id+' · '+(hit?hit.assembled.map(x=>x.toFixed(4)).join('  '):t(model.explicit?'wholePart':'wholeNode'))))
  if(!model.explicit)$('target').append(el('small','',t('noManifest')))
  showReference(ref)
}
function endEdit(){
  showReference(null)
  tab(true)
  mode(false)
}
function picture(source,hit){
  const canvas=el('canvas')
  const scale=Math.min(1,1600/Math.max(source.width,source.height))
  canvas.width=Math.max(1,Math.round(source.width*scale))
  canvas.height=Math.max(1,Math.round(source.height*scale))
  const ctx=canvas.getContext('2d')
  ctx.drawImage(source,0,0,canvas.width,canvas.height)
  if(hit){
    const {x,y,visible}=viewer.project(hit)
    if(!visible)throw failure('HIDDEN_MARKER')
    ctx.scale(canvas.width/source.clientWidth,canvas.height/source.clientHeight)
    for(const [radius,color,width] of [[12,'#1f2938',5],[12,'#fff',2],[3,'#ef5730',5]]){
      ctx.beginPath()
      ctx.arc(x,y,radius,0,Math.PI*2)
      ctx.strokeStyle=color
      ctx.lineWidth=width
      ctx.stroke()
    }
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(failure('SCREENSHOT_FAILED')),'image/png'))
}
$('editor').onsubmit=async e=>{
  e.preventDefault()
  try{
    const fields={note:$('note').value,view:viewer.snapshot(),allowedIds:checked()}
    if(!await work.save(fields,hit=>picture(viewer.capture(),hit)))return
    endEdit()
    $('notes').querySelector('.current')?.scrollIntoView({block:'nearest'})
    notify(t(work.current.project?'projectSaved':work.current.revision!==undefined?'saved':'tempSaved'))
  }catch(e){error(e)}
}
function removeIssue(i){
  dialog(t('deleteTitle'),p(i.note),p(t('deleteDetail')),
    row(button(t('cancel'),close),button(t('confirmDelete'),async()=>{
      close()
      try{await work.remove(i)}catch(e){error(e)}
    },'danger')))
}
async function copyIssue(i){
  const text=toMarkdown(buildReview(work.current.model,[i]),language)
  try{await navigator.clipboard.writeText(text);notify(t('copied'))}
  catch{
    const area=el('textarea')
    area.value=text
    area.rows=12
    dialog(t('copyTitle'),area)
    area.select()
  }
}

function download(name,blob){
  const link=el('a')
  link.href=URL.createObjectURL(blob)
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
}
function exportReview(){
  if(!issues().length){
    dialog(t('noNotes'),p(t('noNotesDetail')),
      row(button(t('startPin'),()=>{close();mode(true)},'primary')))
    return
  }
  const {model,review,images}=work.current
  const summary=issues().map((i,n)=>p('#'+(n+1)+' · '+t('location',{id:selectedPart(i)})+' · '+access(i.allowedIds)))
  function zipButton(label,locale,style=''){
    const zip=button(label,async()=>{
      zip.disabled=true
      try{
        const blob=await exportZip(review,images,locale)
        if(!zip.isConnected||!$('modal').open)return
        // Preserve the historical filename for ZIPs that old readers accept.
        const suffix=locale==='en'?'-en.zip':'.zip'
        download('meshreview-'+model.modelSha256.slice(0,8)+suffix,blob)
        close()
      }catch(e){if(zip.isConnected&&$('modal').open)error(e)}
      finally{zip.disabled=false}
    },style)
    return zip
  }
  dialog(t('exportTitle',{count:summary.length}),p(t('zipContent')),
    ...summary,...(language==='en'?[p(t('legacyHint'),'muted')]:[]),row(button(t('markdown'),()=>download('README.md',new Blob([toMarkdown(review,language)]))),
      button(t('json'),()=>download('review.json',new Blob([JSON.stringify(review,null,2)]))),...(language==='en'?[zipButton(t('legacyZip'),'zh')]:[]),zipButton(t('zip'),language,'primary')))
}
async function importReview(file){
  const pending=await work.prepareImport(model=>importZip(file,model))
  if(!pending||$('modal').open)return
  const {base,data}=pending
  const replace=async()=>{
    close()
    try{
      if(!await work.replace(base,data))return
      tab(true)
      notify(t('imported',{count:issues().length}))
    }catch(e){error(e)}
  }
  if(!issues().length)return replace()
  dialog(t('replaceTitle'),p(t('replaceDetail',{incoming:data.review.issues.length,existing:issues().length})),
    row(button(t('cancel'),close),button(t('replace'),replace,'primary')))
}
function comparison(proposal) {
  const {model,manifest,baseBytes,sampleBytes}=work.current
  return openComparison({viewer,model,manifest,baseBytes,sampleBytes,active:work.active,issues,display},proposal)
}
function rememberPage(state){
  const url=new URL(location.href)
  url.hash=''
  history.replaceState(state,'',url)
}
async function resume(item){
  close()
  try{
    if(await work.open(()=>recent.open(item))){
      rememberPage({recent:item.id})
      if(issues().length)tab(true)
      await offerMigration(work.current)
    }
  }catch(e){
    dialog(t('openFailed'),p(describe(e),'alert'),row(button(t('ok'),close)))
  }
}
async function showHome(){
  document.body.classList.add('at-home')
  $('home').hidden=false
  $('home-list').replaceChildren()
  $('home-resume').hidden=true
  rememberPage(null)
  await showRecent(undefined,true)
}
async function showRecent(items,home=false){
  try{
    items??=await recent.list()
    const cards=items.map(item=>{
      const open=button('',()=>resume(item),'recent-open')
      const date=new Date(item.updated).toLocaleDateString(language,{month:'short',day:'numeric',year:'numeric'})
      const [model,manifest]=item.id.split('-')
      const detail=(item.parts||t('meshMode'))+' · '+model.slice(0,8)+(item.parts?' / '+manifest.slice(0,8):'')
      open.append(el('strong','',item.name),el('small','',detail),el('small','',date))
      open.title=item.name+' · '+detail
      const forget=button(t('forget'),async()=>{
        try{
          await recent.forget(item.id)
          if(history.state?.recent===item.id)rememberPage(null)
          if(forget.isConnected&&(home||$('modal').open))await showRecent(undefined,home)
        }catch(e){error(e)}
      },'link')
      return el('div','recent-item',open,forget)
    })
    if(home){
      $('home-resume').hidden=!items.length
      $('home-resume').onclick=()=>resume(items[0])
      $('home-list').replaceChildren(...(items.length?cards:[p(t('noRecent'))]))
      return
    }
    dialog(t('recent'),p(t(cards.length?'recentHint':'noRecent')),...cards,
      row(button(t('openModel'),openModel),button(t('continueModel'),close,'primary')))
  }catch(e){error(e)}
}
function openModel(){
  const file=fileInput('.glb','glb-file'),parts=fileInput('.json','parts-file')
  async function load(keep){
    const source=file.files[0],listing=parts.files[0]
    if(!source){file.click();return}
    close()
    try{
      let saved
      const opened=await work.open(async()=>{
        const manifest=listing?parseManifest(await listing.text()):null
        if(keep)saved=await recent.copy(source,listing)
        return {options:{name:source.name},bytes:await source.arrayBuffer(),manifest,project:saved?.project}
      })
      if(!opened)return
      rememberPage(saved?{recent:saved.id}:null)
      if(issues().length)tab(true)
      if(keep)await offerMigration(work.current)
    }
    catch(e){dialog(t('openFailed'),p(viewerFailed?t('startupFailed'):describe(e),'alert'),row(button(t('retry'),openModel)))}
  }
  const navigation=[]
  if($('home').hidden){
    if(options?.home)navigation.push(button(t('home'),()=>{close();showHome()},'accent'))
    if(recent)navigation.push(button(t('recent'),()=>showRecent(),'accent'))
  }
  const buttons=recent?[button(t('browserOnly'),()=>load(false)),button(t('keepLocal'),()=>load(true),'primary')]:
    [button(t('open'),()=>load(false),'primary')]
  if(!options?.home)buttons.unshift(button(t('startup'),()=>{close();boot()}))
  dialog(t('localTitle'),...navigation,p(t(recent?'copyInfo':'localInfo')),
    ...field(t('glb'),file),...field(t('manifest'),parts),row(...buttons))
}

function modelLabels(){
  const {model,sampleBytes,revision}=work.current
  partLabels.clear()
  for(const {id,label,anonymous,nodes} of model.parts){
    const key=sampleBytes&&sampleLabels.get(id)
    partLabels.set(id,key?t(key):anonymous?t('nodeLabel',{index:nodes[0]}):label||id)
  }
  const explicit=model.explicit
  $('workspace-label').textContent=t(work.current.project?'project':'local')
  $('storage').textContent=t(work.current.project?.automatic?'autoStorage':work.current.project?'projectStorage':revision===undefined?'temporary':work.hasTemporary?'otherTemporary':'persistent')
  $('filename').textContent=$('filename').title=model.name
  $('badge').hidden=!sampleBytes
  $('parts-tab').querySelector('span').textContent=t(explicit?'parts':'nodes')
  $('filter').placeholder=t(explicit?'search':'searchNode')
  $('filter').setAttribute('aria-label',$('filter').placeholder)
  $('whole').replaceChildren(icon('plus'),t(explicit?'whole':'annotateNode'))
  $('spread').title=t(explicit?'layoutTitle':'layoutDisabled')
  $('info').textContent=t(explicit?'manifestMode':'meshMode')+' · '+total()+' · '+model.modelSha256.slice(0,8)
  $('info').title=model.modelSha256
}
function render({revision},opened){
  if(opened){
    $('home').hidden=true
    document.body.classList.remove('at-home')
    startupError=undefined
    modelLabels()
    if(revision===undefined)notify(t('storageFailed'))
    expanded=null
    $('filter').value=''
    tab(false)
    mode(false)
    renderParts()
    showSelection()
  }
  renderNotes()
}
function showStartupStatus(){
  if(!startupError){
    $('busy').textContent=t('chooseOther')
    return
  }
  const detail=describe(startupError)
  $('busy').textContent=viewerFailed?t('startupFailed')+' '+detail:detail
}
$('home-open').onclick=openModel
$('home-sample').onclick=()=>boot(false,true)
async function boot(initial=false,sample=false){
  try{
    const state=initial?history.state:null
    const requested=initial&&location.hash.startsWith('#project=')?location.hash.slice(9):null
    if(initial||!options)({options,recent}=await startup())
    if(recent&&(requested||state?.recent)){
      const items=await recent.list()
      const item=items.find(i=>i.id===(requested||state.recent))
      if(options.home)await showHome()
      if(item)return resume(item)
      if(requested)throw failure('RECENT_UNAVAILABLE')
    }
    if(options.home&&!sample&&!state?.sample)return showHome()
    if(!await work.open(()=>loadWorkbench(options)))return
    rememberPage(options.home?{sample:true}:null)
    const base=work.current
    if(recent&&!base.sampleBytes&&!base.model.explicit&&base.revision===null){
      const list=await recent.list()
      if(base!==work.current||work.blocked||$('modal').open)return
      const choices=list.filter(i=>i.id.startsWith(base.model.modelSha256+'-')&&i.parts)
      if(choices.length)return showRecent(choices)
    }
    await offerMigration(base)
  }catch(e){
    error(e)
    if(!work.current){startupError=e;showStartupStatus()}
  }
}
async function offerMigration(base){
    // Keep older browser data intact. Migration is always an explicit copy.
    if(base.project?.automatic && base.revision===null){
      const saved=await db.read(base.model).catch(()=>null)
      if(!saved?.review?.issues?.length||work.current!==base||work.blocked||$('modal').open)return
      const review=validateReview(saved.review,base.model)
      const copy=async()=>{
        close()
        try{
          const latest=await db.read(base.model)
          if(!latest||latest.revision!==saved.revision)throw failure('STORAGE_CONFLICT')
          if(await work.replace(base,{review,images:saved.images})){tab(true);notify(t('imported',{count:review.issues.length}))}
        }catch(e){error(e)}
      }
      dialog(t('legacyTitle'),p(t('legacyInfo',{count:review.issues.length})),
        row(button(t('cancel'),close),button(t('copyNotes'),copy,'primary')))
    }
}
function onFile(id,action){
  $(id).onchange=async event=>{
    const file=event.target.files[0]
    event.target.value=''
    if(file)try{await action(file)}catch(e){error(e)}
  }
}
onFile('reference',async file=>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>32*1024**2)throw failure('REFERENCE_FORMAT')
  const attached=await work.attach(async()=>{
    const bitmap=await createImageBitmap(file)
    try{return await picture(bitmap)}
    finally{bitmap.close()}
  })
  if(attached)showReference(work.draft.ref)
})
onFile('archive',importReview)
$('open').onclick=openModel
$('export').onclick=exportReview
$('import').onclick=()=>$('archive').click()
$('compare').onclick=()=>comparison()
$('parts-tab').onclick=()=>tab(false)
$('notes-tab').onclick=()=>tab(true)
$('inspect').onclick=()=>mode(false)
$('pin').onclick=()=>{mode(!marking);if(marking)notify(t('pinHint'))}
$('add').onclick=()=>{mode(true);notify(t('pinHint'))}
$('whole').onclick=()=>edit(null)
$('attach').onclick=()=>$('reference').click()
$('remove-ref').onclick=()=>{if(work.removeReference())showReference(null)}
$('cancel').onclick=()=>{if(work.cancel()){endEdit();renderPins()}}
$('filter').oninput=filter
$('spread').onclick=()=>viewer.layout(!expanded)
$('reset').onclick=()=>{if(work.select(null)){viewer.reset();showSelection();mode(false)}}
$('fit').onclick=()=>viewer?.fit()
$('putback').onclick=()=>{for(const id of viewer.snapshot().detached)viewer.toggle(id)}
for(const b of all('[data-view]'))b.onclick=()=>viewer?.setView(b.dataset.view)
for(const b of all('[data-color]'))b.onclick=()=>viewer?.setBackground(b.dataset.color)
$('help').onclick=()=>dialog(t('helpTitle'),
  ...['helpView','helpPin','helpSend','helpCompare',recent&&work.current?.project?'localCopyHelp':work.current?.project?'helpProject':'helpStorage'].map(key=>p(t(key))),
  row(button(t('ok'),close,'primary')))
document.addEventListener('keydown',event=>{
  if(!$('home').hidden||event.ctrlKey||event.metaKey||event.altKey||event.repeat||!work.current||work.blocked||$('modal').open||
      ['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))return
  if(event.key==='Escape')mode(false)
  if(event.key.toLowerCase()==='f')viewer.fit()
  if(event.key.toLowerCase()==='p')$('pin').click()
})
window.addEventListener('beforeunload',event=>{
  if(work.warnOnLeave){event.preventDefault();event.returnValue=true}
})
initLanguage($('language'),()=>{
  $('toast').hidden=true
  if(!$('home').hidden){showHome();return}
  if(!work.current){
    showStartupStatus()
    return
  }
  const scroll=$('list').scrollTop
  modelLabels()
  renderParts()
  $('list').scrollTop=scroll
  renderNotes()
  work.refreshSessionLabels()
  if(work.draft){
    editorLabels()
    for(const label of all('#allow-list label')){
      label.querySelector('.name').textContent=display(label.querySelector('input').value)
    }
  }
  expanded=null
  showSelection()
})
lock()
try{
  await boot(true)
}catch(e){
  startupError=e
  showStartupStatus()
  $('open').disabled=true
}
