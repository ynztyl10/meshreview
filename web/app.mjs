import { failure } from '/src/errors.mjs'
import { describe } from './language.mjs'
import { $, el, button, p, row, close, dialog, fileInput, field } from './dialog.mjs'
import { openComparison } from './compare.mjs'
import { loadWorkbench } from './transport.mjs'
import { icon } from './icons.mjs'
import { createWorkbench } from './workbench.mjs'
import * as db from './storage.mjs'
import { createViewer } from '/src/viewer.mjs'
import { parseManifest } from '/src/model.mjs'
import { buildReview, toMarkdown } from '/src/review.mjs'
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
  if($('modal').open)dialog('操作未完成',p(describe(e),'alert'),row(button('知道了',close)))
  else notify(describe(e))
}

let viewer,marking=false,expanded=null
let rows=[],pins=[],urls=[],refURL=null
const work=createWorkbench({
  storage:db, lock, render,
  load:(bytes,parts)=>viewer.load(bytes,parts),
  connect:(connection,model)=>connectAgent(connection,model,{notify,error,comparison})
})
const display=id=>work.current.model.parts.find(a=>a.id===id)?.label||id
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
  $('side').inert=work.busy
  $('help').disabled=work.busy
  $('save').disabled=$('attach').disabled=work.busy||!!work.draft?.pending
  $('busy').hidden=!work.loading&&!!model
  if(work.loading)$('busy').textContent='正在读取模型…'
  else if(model)sync()
  else $('busy').textContent='请选择其他静态 GLB'
}
function mode(mark){
  marking=mark
  pressed($('pin'),mark)
  pressed($('inspect'),!mark)
  $('viewport').classList.toggle('marking',mark)
  $('pins').style.visibility=mark?'hidden':''
  $('hint').textContent=work.draft?'调整角度后保存当前画面':mark?'点击模型表面定位问题':expanded?'点选零件查看编号 · 再次收起回到原位':work.current?.model.explicit?'拖动旋转 · 滚轮缩放 · 点选零件拆回':'网格节点检视 · 载入零件清单可逐件拆装'
}
function showSelection(){
  const id=work.selected
  viewer.select(id)
  $('whole').hidden=!id
  $('part-tip').textContent=id?display(id):work.current.model.explicit?'点选零件拆出，再点一次装回':'点选网格节点查看或批注'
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
    else notify('请点在模型表面')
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
    $('spread').replaceChildren(icon(expanded?'cube':'grid'),expanded?'收起零件':'全部展开')
    pressed($('spread'),expanded)
    mode(marking)
  }
  for(const b of all('[data-view]'))pressed(b,b.dataset.view===state.view)
  for(const b of all('[data-color]'))pressed(b,b.dataset.color===state.background)
  const out=new Set(state.detached)
  $('putback').hidden=expanded||!out.size
  $('assembly').textContent=!model.explicit?'节点检视':expanded?'全部展开':out.size?'已拆出 '+out.size+' 件':'完整装配'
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
  const {model}=work.current
  const q=$('filter').value.toLowerCase().trim()
  for(const {item} of rows)item.hidden=!item.title.toLowerCase().includes(q)
  $('count').textContent=(q?rows.filter(r=>!r.item.hidden).length+' / ':'')+rows.length+(model.explicit?' 件':' 个节点')
}
function renderParts(){
  const {model}=work.current
  $('part-count').textContent=model.parts.length
  $('filter').value=''
  $('list').replaceChildren()
  $('labels').replaceChildren()
  rows=model.parts.map(({id,label:name},index)=>{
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
    item.setAttribute('aria-label','批注 '+title)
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
  if(!issues().length)$('notes').append(el('div','empty',icon('pin'),'点击「新增标记」，在模型表面指出需要修改的位置。'))
  issues().forEach((i,index)=>{
    const card=el('article','issue')
    card.dataset.id=i.id
    const preview=button('',()=>replay(i),'preview')
    preview.title='还原批注视角'
    preview.append(el('div','row-title',el('span','code','#'+(index+1)),display(selectedPart(i))),p(i.note),
      el('span','muted',i.allowedIds.length?'允许修改 '+i.allowedIds.join('、'):'只读 · 全部锁定'))
    for(const key of [i.image,i.reference]){
      if(!key||!images.has(key))continue
      const img=el('img')
      img.alt=key===i.image?'批注截图':'参考图'
      img.src=URL.createObjectURL(images.get(key))
      urls.push(img.src)
      preview.append(img)
    }
    card.append(preview,row(button('编辑',()=>{replay(i);edit(i.hit,i)}),
      button('复制给 Agent',()=>copyIssue(i)),button('删除',()=>removeIssue(i),'danger')))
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
  $('attach').replaceChildren(icon('image'),blob?'更换参考图':'添加参考图')
}
const checked=()=>all('#allow-list input:checked').map(n=>n.value)
function edit(hit,previous){
  if(!work.edit(hit,previous))return
  const {id,ref}=work.draft
  const {model}=work.current
  $('toast').hidden=true
  showSelection()
  tab(true)
  mode(false)
  $('edit-title').textContent=previous?'编辑批注':'新批注'
  $('target').replaceChildren((hit?'命中 ':'选中 ')+display(id),el('small','mono',id+(hit?' · '+hit.assembled.map(x=>x.toFixed(4)).join('  '):' · 整件')))
  if(!model.explicit)$('target').append(el('small','','无清单，仅记录节点位置。绑定零件清单后可指定修改范围。'))
  for(const node of all('.allow-head, .editor-body .muted, #allow-list'))node.hidden=!model.explicit
  $('note').value=previous?.note??''
  showReference(ref)
  const count=()=>$('allow-count').textContent=checked().length+' / '+model.parts.length
  $('allow-list').replaceChildren()
  const ordered=[...model.parts].sort((a,b)=>Number(b.id===id)-Number(a.id===id))
  for(const part of model.explicit?ordered:[]){
    const input=el('input')
    input.type='checkbox'
    input.value=part.id
    input.checked=!!previous?.allowedIds.includes(part.id)
    input.onchange=count
    const label=el('label','',input,part.label)
    if(part.label!==part.id)label.append(el('span','code',part.id))
    $('allow-list').append(label)
  }
  count()
  renderPins()
  $('allow-list').scrollTop=$('editor').firstElementChild.scrollTop=0
  $('note').focus({preventScroll:true})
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
    notify(work.current.revision!==undefined?'批注已保存':'仅保存在当前页面，请导出交接包')
  }catch(e){error(e)}
}
function removeIssue(i){
  dialog('删除这条批注？',p(i.note),p('对应的截图和参考图也会移除。'),
    row(button('取消',close),button('确认删除',async()=>{
      close()
      try{await work.remove(i)}catch(e){error(e)}
    },'danger')))
}
async function copyIssue(i){
  const text=toMarkdown(buildReview(work.current.model,[i]))
  try{await navigator.clipboard.writeText(text);notify('已复制修改单，图片请用交接包传递')}
  catch{
    const area=el('textarea')
    area.value=text
    area.rows=12
    dialog('复制修改单',area)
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
    dialog('还没有批注',p('先在模型上标记问题，或选中一个零件后点击「批注此件」。'),
      row(button('开始标记',()=>{close();mode(true)},'primary')))
    return
  }
  const {model,review,images}=work.current
  const list=issues().map((i,n)=>p('#'+(n+1)+'　定位 '+selectedPart(i)+'　'+(i.allowedIds.length?'允许修改 '+i.allowedIds.join('、'):'只读')))
  const zip=button('下载 ZIP',async()=>{
    zip.disabled=true
    try{
      const blob=await exportZip(review,images)
      if(!zip.isConnected||!$('modal').open)return
      download('meshreview-'+model.modelSha256.slice(0,8)+'.zip',blob)
      close()
    }catch(e){if(zip.isConnected&&$('modal').open)error(e)}
    finally{zip.disabled=false}
  },'primary')
  dialog('导出交接 · '+list.length+' 条批注',p('ZIP 包含修改单、截图和参考图，不含模型。请核对每条授权，手动交给协作者或 Agent。'),
    ...list,row(button('仅 Markdown',()=>download('README.md',new Blob([toMarkdown(review)]))),
      button('仅 JSON',()=>download('review.json',new Blob([JSON.stringify(review,null,2)]))),zip))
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
      notify('已导入 '+issues().length+' 条批注')
    }catch(e){error(e)}
  }
  if(!issues().length)return replace()
  dialog('替换当前批注？',p('导入的 '+data.review.issues.length+' 条将替换本机已有的 '+issues().length+' 条。请先导出需要保留的记录。'),
    row(button('取消',close),button('确认替换',replace,'primary')))
}
function comparison(proposal) {
  const {model,manifest,baseBytes,sampleBytes}=work.current
  return openComparison({viewer,model,manifest,baseBytes,sampleBytes,active:work.active,issues,display},proposal)
}
function openModel(){
  const file=fileInput('.glb','glb-file'),parts=fileInput('.json','parts-file')
  const load=button('打开',async()=>{
    const source=file.files[0],listing=parts.files[0]
    if(!source){file.click();return}
    close()
    try{
      await work.open(async()=>({
        options:{name:source.name}, bytes:await source.arrayBuffer(),
        manifest:listing?parseManifest(await listing.text()):null
      }))
    }
    catch(e){dialog('模型未打开',p(describe(e),'alert'),row(button('重新选择',openModel)))}
  },'primary')
  dialog('打开本地模型',p('选择自包含的静态 GLB。未提供清单时，每个带网格的节点视为一件。文件仅在当前浏览器中读取，刷新后可重新选择。'),
    ...field('模型 GLB',file),...field('零件清单 JSON（可选）',parts),row(button('载入启动模型',()=>{close();boot()}),load))
}

function render({model,manifest:mapping,sampleBytes,revision},opened){
  if(opened){
    const {name}=model
    const persist=revision!==undefined
    $('storage').textContent=!persist?'仅保存在当前页面，请及时导出':work.hasTemporary?'其他模型有临时批注，关闭前请先导出':'批注保存在此浏览器'
    if(!persist)notify('无法使用本地存储，请及时导出批注')
    $('filename').textContent=name
    $('filename').title=name
    $('badge').hidden=!sampleBytes
    $('parts-tab').firstChild.nodeValue=mapping?'零件 ':'节点 '
    $('whole').replaceChildren(icon('plus'),mapping?'批注此件':'批注节点')
    $('spread').title=mapping?'展开全部零件':'添加零件清单后启用'
    $('info').textContent=(mapping?'零件清单':'网格节点')+' · '+model.parts.length+(mapping?' 件 · ':' 个节点 · ')+model.modelSha256.slice(0,8)
    $('info').title=model.modelSha256
    expanded=null
    tab(false)
    mode(false)
    renderParts()
    showSelection()
  }
  renderNotes()
}
async function boot(){
  try{await work.open(loadWorkbench)}
  catch(e){error(e);if(!work.current)$('busy').textContent=describe(e)}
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
$('pin').onclick=()=>{mode(!marking);if(marking)notify('点击模型表面添加批注')}
$('add').onclick=()=>{mode(true);notify('点击模型表面添加批注')}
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
$('help').onclick=()=>dialog('使用 MeshReview',
  p('拖动旋转，右键拖动平移，滚轮缩放。按 F 让模型适合画面。单击零件拆出，再点一次装回。全部展开后，点击只选中该件。'),
  p('按 P 后点击表面，填写说明并勾选允许修改的零件。只定位不勾选时，整模型锁定。点击已保存的批注可还原视角。'),
  p('导出 ZIP 与协作者交接。MCP 会话中也可在批注面板主动发送。保存批注时不会自动发送。'),
  p('用「版本对比」核对单条批注，打开「三维热力图」查看形变或修改范围。表面距离按装配位置采样，切换原版和修订版可查看两个方向。'),
  p('批注按模型和零件清单内容保存在此浏览器。清除网站数据或换电脑前请导出备份。'),
  row(button('知道了',close,'primary')))
document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||event.repeat||!work.current||work.blocked||$('modal').open||
      ['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))return
  if(event.key==='Escape')mode(false)
  if(event.key.toLowerCase()==='f')viewer.fit()
  if(event.key.toLowerCase()==='p')$('pin').click()
})
window.addEventListener('beforeunload',event=>{
  if(work.warnOnLeave){event.preventDefault();event.returnValue=true}
})
lock()
try{
  viewer=createViewer($('model'),{onPick:pick,onChange:sync})
  await boot()
}catch(e){
  $('busy').textContent='启动失败，请使用支持 WebGL 2 的浏览器。'+describe(e)
  $('open').disabled=true
}
