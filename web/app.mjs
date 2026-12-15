import { icon } from './icons.mjs'
import * as db from './storage.mjs'
import { createViewer } from '/src/viewer.mjs'
import { inspectModel } from '/src/model.mjs'
import { compareModels } from '/src/diff.mjs'
import { createIssue, buildReview, validateReview, toMarkdown } from '/src/review.mjs'
import { exportZip, importZip } from '/src/archive.mjs'
import { recolorPocket, reshapePocket } from '/src/demo.mjs'
import { heatPanel } from './heat.mjs'
import { connectAgent } from './agent.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const pressed = (el,value) => el.setAttribute('aria-pressed',String(value))
function el(tag,cls='',...contents) {
  const item = document.createElement(tag)
  if (cls) item.className=cls
  item.append(...contents)
  return item
}
const button=(title,action,cls='')=>{
  const b=el('button',cls,title)
  b.onclick=action
  return b
}
const p=(text,cls='')=>el('p',cls,text)
const row=(...buttons)=>el('div','actions-row',...buttons)
const close=()=>$('modal').close()
$('close').onclick=close
let cleanup
function disposeDialog(){
  cleanup?.()
  cleanup=null
}
$('modal').onclose=()=>{
  if($('modal').open)return
  disposeDialog()
  $('dialog-body').replaceChildren()
}
function dialog(title,...items){
  disposeDialog()
  $('dialog-title').textContent=title
  $('dialog-body').replaceChildren(...items)
  $('dialog-body').scrollTop=0
  if(!$('modal').open)$('modal').showModal()
}
let timer
function notify(message){
  $('toast').textContent=message
  $('toast').hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>$('toast').hidden=true,3600)
}
function error(e){
  if($('modal').open)dialog('操作未完成',p(e.message,'alert'),row(button('知道了',close)))
  else notify(e.message)
}

let viewer,model,manifest,baseBytes,sampleBytes,review,images,revision,agent,loading=false,persist=true
const temporaryReviews=new Map()
let selected=null,active=null,draft=null,marking=false,expanded=null,saving=false
let rows=[],pins=[],urls=[],refURL=null
const display=id=>model.parts.find(a=>a.id===id)?.label||id
const issues=()=>review?.issues||[]
const selectedPart=i=>i.hit?.id||i.selectedId
const cantLeave=()=>draft||loading||saving
function tab(notes){
  $('parts-panel').hidden=notes||!!draft
  $('notes-panel').hidden=!notes||!!draft
  $('editor').hidden=!draft
  pressed($('notes-tab'),notes)
  pressed($('parts-tab'),!notes)
}
function lock(){
  for(const id of ['parts-tab','notes-tab','open','compare','export','spread','pin','inspect','reset']){
    $(id).disabled=!!cantLeave()||(!model&&id!=='open')
  }
  $('spread').disabled||=!model?.explicit
  $('side').inert=loading||saving
}
function mode(mark){
  marking=mark
  pressed($('pin'),mark)
  pressed($('inspect'),!mark)
  $('viewport').classList.toggle('marking',mark)
  $('pins').style.visibility=mark?'hidden':''
  $('hint').textContent=draft?'调整角度后保存当前画面':mark?'点击模型表面定位问题':expanded?'点选零件查看编号 · 再次收起回到原位':model?.explicit?'拖动旋转 · 滚轮缩放 · 点选零件拆回':'网格节点检视 · 载入零件清单可逐件拆装'
}
function select(id){
  selected=id
  viewer.select(id)
  $('whole').hidden=!id
  $('part-tip').textContent=id?display(id):model.explicit?'点选零件拆出，再点一次装回':'点选网格节点查看或批注'
  sync()
}
function choose(id,scroll=false){
  if(cantLeave())return
  mode(false)
  active=null
  tab(false)
  select(id)
  if(id){
    if(model.explicit&&!expanded)viewer.toggle(id)
    if(scroll){
      const part=rows.find(a=>a.id===id).item
      if(part.hidden){$('filter').value='';filter()}
      part.scrollIntoView({block:'nearest'})
    }
  }
}
function pick(hit){
  if(!model||cantLeave())return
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
  if(!viewer||!model||loading)return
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
  const q=$('filter').value.toLowerCase().trim()
  for(const {item} of rows)item.hidden=!item.title.toLowerCase().includes(q)
  $('count').textContent=(q?rows.filter(r=>!r.item.hidden).length+' / ':'')+rows.length+(model.explicit?' 件':' 个节点')
}
function renderParts(){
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
  if(cantLeave())return
  mode(false)
  active=i.id
  tab(true)
  viewer.restore(i.view)
  select(selectedPart(i))
  $('notes').querySelector('.current')?.scrollIntoView({block:'nearest'})
}
function renderNotes(){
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
  agent?.sync(review,images,persist?revision:undefined)
  renderPins()
}
function showReference(blob){
  if(refURL)URL.revokeObjectURL(refURL)
  refURL=blob?URL.createObjectURL(blob):null
  if(blob)$('ref-image').src=refURL
  else $('ref-image').removeAttribute('src')
  $('ref-image').hidden=$('remove-ref').hidden=!blob
  $('attach').replaceChildren(icon('image'),blob?'更换参考图':'添加参考图')
  if(draft)draft.ref=blob
}
const checked=()=>all('#allow-list input:checked').map(n=>n.value)
function edit(hit,previous){
  if(cantLeave())return
  const id=hit?.id||selected
  if(!id)return
  active=previous?.id??null
  $('toast').hidden=true
  draft={hit,previous,id}
  select(id)
  tab(true)
  lock()
  mode(false)
  $('edit-title').textContent=previous?'编辑批注':'新批注'
  $('target').replaceChildren((hit?'命中 ':'选中 ')+display(id),el('small','mono',id+(hit?' · '+hit.assembled.map(x=>x.toFixed(4)).join('  '):' · 整件')))
  if(!model.explicit)$('target').append(el('small','','无清单，仅记录节点位置。绑定零件清单后可指定修改范围。'))
  for(const node of all('.allow-head, .editor-body .muted, #allow-list'))node.hidden=!model.explicit
  $('note').value=previous?.note??''
  showReference(images.get(previous?.reference))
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
  draft=null
  showReference(null)
  tab(true)
  lock()
  mode(false)
  renderPins()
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
    if(!visible)throw Error('标记被遮挡或在画面外，请先调整视角')
    ctx.scale(canvas.width/source.clientWidth,canvas.height/source.clientHeight)
    for(const [radius,color,width] of [[12,'#1f2938',5],[12,'#fff',2],[3,'#ef5730',5]]){
      ctx.beginPath()
      ctx.arc(x,y,radius,0,Math.PI*2)
      ctx.strokeStyle=color
      ctx.lineWidth=width
      ctx.stroke()
    }
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法生成截图')),'image/png'))
}
async function persistReview(next,map){
  if(persist)revision=await db.write(model,{review:next,images:map},revision)
  else if(next.issues.length)temporaryReviews.set(db.keyOf(model),{review:next,images:map})
  else temporaryReviews.delete(db.keyOf(model))
  review=next
  images=map
  renderNotes()
}
async function savingAction(fn){
  if(saving)return
  saving=true
  lock()
  try{await fn()}catch(e){error(e)}
  finally{saving=false;lock()}
}
$('editor').onsubmit=e=>{
  e.preventDefault()
  if(!draft)return
  savingAction(async()=>{
    const {previous,hit,id,ref}=draft
    if(!previous&&issues().length>=200)throw Error('最多保存 200 条批注')
    const i=createIssue({previous,note:$('note').value,hit,selectedId:id,view:viewer.snapshot(),allowedIds:checked(),hasReference:!!ref})
    const map=new Map(images)
    map.set(i.image,await picture(viewer.capture(),hit))
    if(ref)map.set(i.reference,ref)
    else if(previous?.reference)map.delete(previous.reference)
    const next=previous?issues().map(a=>a.id===i.id?i:a):[...issues(),i]
    await persistReview(buildReview(model,next),map)
    active=i.id
    endEdit()
    $('notes').querySelector('.current')?.scrollIntoView({block:'nearest'})
    notify(persist?'批注已保存':'仅保存在当前页面，请导出交接包')
  })
}
function removeIssue(i){
  dialog('删除这条批注？',p(i.note),p('对应的截图和参考图也会移除。'),
    row(button('取消',close),button('确认删除',()=>{
      close()
      savingAction(async()=>{
        const map=new Map(images)
        map.delete(i.image)
        map.delete(i.reference)
        await persistReview(buildReview(model,issues().filter(a=>a.id!==i.id)),map)
        if(active===i.id)active=null
      })
    },'danger')))
}
async function copyIssue(i){
  const text=toMarkdown(buildReview(model,[i]))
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
  const list=issues().map((i,n)=>p('#'+(n+1)+'　定位 '+selectedPart(i)+'　'+(i.allowedIds.length?'允许修改 '+i.allowedIds.join('、'):'只读')))
  const zip=button('下载 ZIP',async()=>{
    zip.disabled=true
    try{
      const blob=await exportZip(review,images)
      download('meshreview-'+model.modelSha256.slice(0,8)+'.zip',blob)
      close()
    }catch(e){error(e)}
    finally{zip.disabled=false}
  },'primary')
  dialog('导出交接 · '+list.length+' 条批注',p('ZIP 包含修改单、截图和参考图，不含模型。请核对每条授权，手动交给协作者或 Agent。'),
    ...list,row(button('仅 Markdown',()=>download('README.md',new Blob([toMarkdown(review)]))),
      button('仅 JSON',()=>download('review.json',new Blob([JSON.stringify(review,null,2)]))),zip))
}
async function importReview(file){
  if(!file||cantLeave())return
  const base=review
  const data=await importZip(file,model)
  if(review!==base||cantLeave())return
  const replace=()=>savingAction(async()=>{
    close()
    await persistReview(data.review,data.images)
    active=null
    tab(true)
    notify('已导入 '+issues().length+' 条批注')
  })
  if(!issues().length)return replace()
  dialog('替换当前批注？',p('导入的 '+data.review.issues.length+' 条将替换本机已有的 '+issues().length+' 条。请先导出需要保留的记录。'),
    row(button('取消',close),button('确认替换',replace,'primary')))
}
function fileInput(accept,id){
  const f=el('input')
  f.id=id
  f.type='file'
  f.accept=accept
  return f
}
function field(title,input){
  const label=el('label','',title)
  label.htmlFor=input.id
  return [label,input]
}
// Render the candidate in isolation. The live camera, selection and annotations
// remain bound to the original even if the revision fails to render.
async function previewPair(container,bytes,after,demo){
  const source=$('model')
  const canvas=el('canvas','comparison-renderer')
  canvas.style.width=source.clientWidth+'px'
  canvas.style.height=source.clientHeight+'px'
  document.body.append(canvas)
  let other
  try{
    const state=viewer.snapshot()
    other=createViewer(canvas)
    await other.load(bytes,after.parts)
    if(!container.isConnected)return
    if(demo)other.setBackground(state.background)
    else other.restore(state)
    const clone=(title,rendered)=>{
      const copy=el('canvas')
      copy.width=rendered.width
      copy.height=rendered.height
      copy.getContext('2d').drawImage(rendered,0,0)
      return el('div','',el('span','muted',title),copy)
    }
    const revised=clone('修订版',other.capture())
    if(demo){
      // Keep the lens visible even if the live camera is behind the body.
      await other.load(sampleBytes,model.parts)
      if(container.isConnected)container.replaceChildren(clone('原版',other.capture()),revised)
    }else{
      viewer.select(null)
      container.replaceChildren(clone('原版',viewer.capture()),revised)
      viewer.select(selected)
    }
  }catch(e){
    viewer.select(selected)
    container.replaceChildren(p('预览不可用 · '+e.message,'alert'))
  }finally{
    other?.dispose()
    canvas.remove()
  }
}
function comparison(proposal){
  function show(title,...items){
    if(!proposal)return dialog(title,...items)
    dialog(title+' · '+proposal.sha.slice(0,8),...items)
    cleanup=proposal.watch(reason=>{
      if($('modal').open)dialog(reason,p('已停止显示旧修订。请回到批注面板核对当前版本。'),
        row(button('回到批注',close,'primary')))
    })
  }
  const scope=el('select')
  scope.id='scope'
  scope.add(new Option('全部锁定',''))
  issues().forEach((i,n)=>scope.add(new Option('#'+(n+1)+'　'+(i.allowedIds.join('、')||'只读')+' · '+i.note.slice(0,32),i.id)))
  scope.value=proposal?.id||active||''
  const file=fileInput('.glb','candidate-file')
  const check=button('检查改动',()=>run(),'primary')
  async function run(example){
    const demo=example!==undefined
    if(!demo&&!proposal&&!file.files.length){file.click();return}
    const base=model, candidate=proposal||file.files[0], issue=issues().find(i=>i.id===scope.value)
    const allowed=demo?['Glass@1']:issue?.allowedIds||[]
    const mapping=manifest?{...manifest}:null
    if(mapping)delete mapping.modelSha256
    check.disabled=true
    try{
      const bytes=example==='bulge'?reshapePocket(sampleBytes):demo?recolorPocket(sampleBytes,example):await candidate.arrayBuffer()
      const after=await inspectModel(bytes,mapping)
      const result=await compareModels(base,after,allowed)
      if(!$('modal').open||!check.isConnected)return
      const names={geometry:'几何',material:'材质',hierarchy:'层级',transform:'变换',added:'新增',removed:'移除'}
      const report=result.changed.map(c=>{
        const locked=result.unexpected.includes(c.id)
        const name=display(c.id)
        return p((name===c.id?'':name+' ')+c.id+' · '+c.fields.map(f=>names[f]||f).join('、')+(locked?' · 超出授权':''),locked?'alert':'')
      })
      if(result.uncertain.length)report.push(p('对应关系需复核　'+result.uncertain.join('、'),'alert'))
      const pair=el('div','pair',p('正在生成同视角预览…'))
      const heat=()=>{
        const panel=heatPanel({
          before:{model:base,bytes:baseBytes,surfaces:viewer.surfaces,frame:viewer.framing()},after:{model:after,bytes},result,back:summary
        })
        show('三维差异热力图',panel.node)
        const unwatch=cleanup
        cleanup=()=>{unwatch?.();panel.dispose()}
        panel.start()
      }
      const showHeat=button('三维热力图',heat,'accent')
      showHeat.disabled=true
      const summary=()=>show('对比结果 · '+result.changed.length+(base.explicit?' 件变化':' 个节点变化'),
        p(demo?'示例任务 · 只允许修改镜片 Glass@1':base.name+' → '+candidate.name+'　'+(allowed.length?'允许修改 '+allowed.join('、'):'全部锁定')),
        ...(report.length?[pair]:[]),
        p(!result.ok?[
          result.unexpected.length?'有 '+result.unexpected.length+' 项超出授权':'',
          result.uncertain.length?'有 '+result.uncertain.length+' 项需要复核':''
        ].filter(Boolean).join('，'):report.length?'变更在授权范围内':'未检测到零件变化',result.ok?'ok':'alert'),
        ...report,p(base.explicit?'此检查只核对修改范围，仍需人工确认修复效果。':'无清单时仅比较网格节点，不能确认实体零件归属。'),
        row(button('重新对比',()=>comparison()),...(report.length?[showHeat]:[]),button('完成',close,'primary')))
      summary()
      if(report.length){
        await previewPair(pair,bytes,after,demo)
        showHeat.disabled=false
        if(example==='bulge'&&pair.isConnected&&$('modal').open)heat()
      }
    }catch(e){if(check.isConnected&&$('modal').open)dialog('无法核对版本',p(e.message,'alert'),row(button('重新选择',()=>comparison())))}
    finally{check.disabled=false}
  }
  if(proposal){
    check.disabled=true
    show('正在核对 Agent 修订版',p(proposal.name),check)
    return run()
  }
  dialog('版本对比',p('将修订版与 '+model.name+' 对照。检查几何、材质、层级和变换。每次只采用一条批注的授权。'),
    ...field('修改范围',scope),...field('修订版 GLB',file),row(check))
  if(sampleBytes)$('dialog-body').append(el('div','demo',p('体验示例 · 只授权修改镜片'),
    row(button('只改镜片',()=>run(false)),button('误改了外圈',()=>run(true)),button('形变热力图',()=>run('bulge'),'accent'))))
}
function openModel(){
  const file=fileInput('.glb','glb-file'),parts=fileInput('.json','parts-file')
  const load=button('打开',async()=>{
    const source=file.files[0],listing=parts.files[0]
    if(!source){file.click();return}
    close()
    try{await mount(source.name,await source.arrayBuffer(),listing?JSON.parse(await listing.text()):null,false)}
    catch(e){dialog('模型未打开',p(e.message,'alert'),row(button('重新选择',openModel)))}
  },'primary')
  dialog('打开本地模型',p('选择自包含的静态 GLB。未提供清单时，每个带网格的节点视为一件。文件仅在当前浏览器中读取，刷新后可重新选择。'),
    ...field('模型 GLB',file),...field('零件清单 JSON（可选）',parts),row(button('载入启动模型',()=>{close();boot()}),load))
}

async function mount(name,bytes,mapping,sample,connection){
  if(cantLeave())return
  loading=true
  lock()
  $('busy').hidden=false
  $('busy').textContent='正在读取模型…'
  try{
    const next={...await inspectModel(bytes,mapping),name}
    let saved=temporaryReviews.get(db.keyOf(next)),local=!saved
    if(!saved)try{saved=await db.read(next)}catch{local=false}
    const data=saved?validateReview(saved.review,next):buildReview(next,[])
    await viewer.load(bytes,next.parts)
    agent?.dispose()
    agent=connectAgent(connection,next,{dialog,p,button,row,close,notify,error,comparison})
    model=next
    baseBytes=bytes
    sampleBytes=sample?bytes:null
    manifest=mapping
    review=data
    persist=local
    images=saved?.images??new Map()
    revision=saved?.revision??null
    $('storage').textContent=!persist?'仅保存在当前页面，请及时导出':temporaryReviews.size?'其他模型有临时批注，关闭前请先导出':'批注保存在此浏览器'
    if(!persist)notify('无法使用本地存储，请及时导出批注')
    $('filename').textContent=name
    $('filename').title=name
    $('badge').hidden=!sample
    $('parts-tab').firstChild.nodeValue=mapping?'零件 ':'节点 '
    $('whole').replaceChildren(icon('plus'),mapping?'批注此件':'批注节点')
    $('spread').title=mapping?'展开全部零件':'添加零件清单后启用'
    $('info').textContent=(mapping?'零件清单':'网格节点')+' · '+model.parts.length+(mapping?' 件 · ':' 个节点 · ')+model.modelSha256.slice(0,8)
    $('info').title=model.modelSha256
    selected=active=expanded=null
    tab(false)
    mode(false)
    renderParts()
    renderNotes()
    select(null)
  }finally{
    loading=false
    $('busy').hidden=!!model
    if(!model)$('busy').textContent='请选择其他静态 GLB'
    lock()
    sync()
  }
}
async function boot(){
  try{
    const get=async url=>{
      const response=await fetch(url)
      if(!response.ok)throw Error('启动文件不可用 '+url)
      return response
    }
    const options=await (await get('/boot.json')).json()
    await mount(options.name,await (await get('/model.glb')).arrayBuffer(),
      options.manifest?await (await get('/parts.json')).json():null,options.sample,options.agent)
  }catch(e){error(e);if(!model)$('busy').textContent=e.message}
}
function onFile(id,action){
  $(id).onchange=async event=>{
    const file=event.target.files[0]
    event.target.value=''
    if(file)try{await action(file)}catch(e){error(e)}
  }
}
onFile('reference',async file=>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>32*1024**2)throw Error('请选择 32 MiB 内的 PNG、JPEG 或 WebP')
  const target=draft
  $('save').disabled=$('attach').disabled=true
  let bitmap
  try{
    bitmap=await createImageBitmap(file)
    const blob=await picture(bitmap)
    if(target&&draft===target)showReference(blob)
  }finally{
    bitmap?.close()
    $('save').disabled=$('attach').disabled=false
  }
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
$('remove-ref').onclick=()=>showReference(null)
$('cancel').onclick=endEdit
$('filter').oninput=filter
$('spread').onclick=()=>viewer.layout(!expanded)
$('reset').onclick=()=>{active=null;viewer.reset();select(null);mode(false)}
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
  if(event.ctrlKey||event.metaKey||event.altKey||event.repeat||!model||cantLeave()||$('modal').open||
      ['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))return
  if(event.key==='Escape')mode(false)
  if(event.key.toLowerCase()==='f')viewer.fit()
  if(event.key.toLowerCase()==='p')$('pin').click()
})
window.addEventListener('beforeunload',event=>{
  if(draft||saving||temporaryReviews.size){event.preventDefault();event.returnValue=true}
})
lock()
try{
  viewer=createViewer($('model'),{onPick:pick,onChange:sync})
  await boot()
}catch(e){
  $('busy').textContent='启动失败，请使用支持 WebGL 2 的浏览器。'+e.message
  $('open').disabled=true
}
