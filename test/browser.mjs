// Browser regression. Test-only Playwright is pinned in test/package-lock.json.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, mkdir, copyFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReviewSession } from '../bin/bridge.mjs'
import { reshapePocket } from '../src/demo.mjs'
import { createServer, demo } from '../src/server.mjs'
import { inspectModel } from '../src/model.mjs'
import { importZip } from '../src/archive.mjs'
import { hash } from '../src/diff.mjs'
import { stalePreview } from './browser-preview.mjs'
import { checkProject, checkRecents } from './browser-project.mjs'
import { checkLanguages } from './browser-language.mjs'
import { workbenchRaces } from './browser-state.mjs'
import { submitEnglishArchive, staleTab, replaceRevision, disconnectedEdit, sendAcrossDisconnect } from './browser-agent.mjs'

const { chromium }=await import(process.env.PLAYWRIGHT_MODULE||'playwright')
// The browser scenarios exercise navigator preferences on fresh origins.
// Environment overrides are covered separately in server.test.mjs.
delete process.env.MESHREVIEW_LANG
const server=createServer()
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']})
try{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/'
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1390,height:862},acceptDownloads:true})
  page.setDefaultTimeout(20000)
  const events=[]
  page.on('pageerror',e=>events.push(e.message))
  page.on('console',m=>{if(m.type()==='error')events.push(m.text())})
  page.on('request',r=>{if(!r.url().startsWith(url)&&!r.url().match(/^(blob:|data:)/))events.push(r.url())})
  const click=s=>page.locator(s).click()
  const wait=ms=>page.waitForTimeout(ms)
  const count=async n=>page.waitForFunction(n=>document.querySelectorAll('.issue').length===n,n)
  const shot=async name=>{
    await wait(550)
    await page.screenshot({path:'reports/'+name+'.png'})
  }
  await mkdir('reports',{recursive:true})
  const bytes=await readFile(demo.file)
  const model={...await inspectModel(bytes,JSON.parse(await readFile(demo.parts))),name:'pocket.glb'}
  await checkLanguages(browser,url)
  await page.goto(url)
  const transportCodes = await page.evaluate(async () => {
    const { createAgentRequest } = await import('/transport.mjs')
    const request = createAgentRequest('test', new AbortController().signal)
    const codes = []
    for (const url of ['https://example.invalid/agent/state', '/agent/../boot.json']) {
      try { await request(url) } catch (error) { codes.push(error.code) }
    }
    return codes
  })
  assert.deepEqual(transportCodes, ['INVALID_SESSION_URL', 'INVALID_SESSION_URL'])
  await page.locator('[data-piece="Glass@1"]').waitFor()
  assert.ok(await page.locator('#agent').isHidden())
  await stalePreview(page)
  await workbenchRaces(page)
  await shot('assembled')
  await click('[data-piece="Glass@1"]')
  await shot('single')
  assert.equal(await page.locator('.part.out').count(),1)
  await click('#spread')
  await shot('spread')
  for(const view of ['iso','front','left','back','right','top','bottom']){
    await click('[data-view="'+view+'"]')
    await wait(550)
    assert.equal(await page.locator('.badge3d:visible').count(),9)
    assert.ok(await page.evaluate(()=>{
      const box=document.querySelector('canvas').getBoundingClientRect()
      return [...document.querySelectorAll('.badge3d')].every(b=>{
        const r=b.getBoundingClientRect()
        return r.left>=box.left&&r.top>=box.top&&r.right<=box.right&&r.bottom<=box.bottom
      })
    }))
  }
  await click('#spread')
  await wait(500)
  assert.equal(await page.locator('.part.out').count(),1)
  await click('#putback')
  await wait(400)
  const mark=async(x,y,text,attach=false)=>{
    await click('#pin')
    await page.mouse.click(x,y)
    await page.locator('#note').fill(text)
    assert.equal(await page.locator('#allow-list :checked').count(),0)
    await page.check('#allow-list input[value="Glass@1"]')
    if(attach){
      await page.setInputFiles('#reference','reports/spread.png')
      await page.locator('#ref-image').waitFor()
      await shot('editor')
    }
    await click('#save')
    await page.locator('#editor').waitFor({state:'hidden'})
  }
  const exportReview=async()=>{
    await click('#export')
    const pending=page.waitForEvent('download')
    await page.getByText('下载 ZIP',{exact:true}).click()
    const file=await (await pending).path()
    const data=await importZip(new Blob([await readFile(file)]),model)
    const checksums=await Promise.all(data.review.issues.map(async i=>hash(await data.images.get(i.image).arrayBuffer())))
    return {...data,file,checksums}
  }
  const del=async n=>{
    const total=await page.locator('.issue').count()
    await page.locator('.issue .danger').nth(n).click()
    await page.getByText('确认删除',{exact:true}).click()
    await count(total-1)
  }
  await mark(600,490,'请核对外圈和镜片交界，只调整镜片的颜色。',true)
  const one=await exportReview()
  await copyFile(one.file,'reports/one-issue.zip')
  await page.locator('.issue').first().getByText('编辑',{exact:true}).click()
  await click('[data-view="back"]')
  await wait(500)
  assert.equal(await page.locator('.spot:visible').count(),0)
  await click('#save')
  await page.locator('#toast').filter({hasText:'遮挡'}).waitFor()
  assert.ok(await page.locator('#editor').isVisible())
  await click('#cancel')
  await page.locator('.preview').first().click()
  await page.locator('.spot:visible').waitFor()
  await mark(350,441,'B')
  await mark(670,545,'C')
  const initial=await exportReview()
  assert.equal(initial.review.issues[0].hit.id,'Ring@1')
  assert.deepEqual(initial.review.issues[0].allowedIds,['Glass@1'])
  assert.ok(initial.review.issues[0].reference)
  await del(1)
  await mark(450,510,'D')
  const final=await exportReview()
  assert.equal(new Set(final.checksums).size,3)
  assert.deepEqual(final.checksums.slice(0,2),[initial.checksums[0],initial.checksums[2]])
  assert.equal(new Set(final.review.issues.map(i=>i.image)).size,3)
  await page.reload()
  await page.locator('#busy').waitFor({state:'hidden'})
  await click('#notes-tab')
  await count(3)
  await click('[data-view="back"]')
  await wait(500)
  await page.locator('.preview').first().click()
  await shot('replay')
  assert.equal(await page.locator('[data-view="iso"]').getAttribute('aria-pressed'),'true')
  const restored=await exportReview()
  assert.deepEqual(restored.checksums,final.checksums)
  assert.deepEqual(restored.review,final.review)
  await del(2);await del(1);await del(0)
  await page.setInputFiles('#archive',final.file)
  await count(3)
  const imported=await exportReview()
  assert.deepEqual(imported.review,final.review)
  assert.deepEqual(imported.checksums,final.checksums)
  await click('#compare')
  await page.setInputFiles('#candidate-file',demo.file)
  await page.getByText('检查改动',{exact:true}).click()
  await page.getByText('未检测到零件变化',{exact:true}).waitFor()
  await click('#close')
  for(const [demoButton,result] of [['只改镜片','变更在授权范围内'],['误改了外圈','外圈 Ring@1 · 材质 · 超出授权']]){
    if(demoButton==='只改镜片'){
      await click('[data-view="back"]')
      await wait(500)
    }
    await click('#compare')
    await page.getByText(demoButton,{exact:true}).click()
    await page.getByText(result,{exact:true}).waitFor()
    await page.locator('.pair canvas').nth(1).waitFor()
    assert.ok(await page.locator('.pair canvas').evaluateAll(([a,b])=>{
      const data=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data
      const left=data(a),right=data(b)
      let changed=0
      for(let i=0;i<left.length;i+=4)if(Math.abs(left[i+2]-right[i+2])>25)changed++
      return changed>1000
    }))
    await shot(demoButton==='只改镜片'?'compare-ok':'compare-extra')
    if(demoButton==='只改镜片'){
      await page.getByText('三维热力图',{exact:true}).click()
      await page.locator('.heat-max').getByText('0',{exact:true}).waitFor()
      assert.equal(await page.locator('[data-mode="scope"]').getAttribute('aria-pressed'),'true')
    }
    await click('#close')
    if(demoButton==='只改镜片'){
      assert.equal(await page.locator('[data-view="back"]').getAttribute('aria-pressed'),'true')
      await click('[data-view="iso"]')
      await wait(500)
    }
  }
  // The measurement ignores disassembly transforms, and can't mutate the review stage.
  await click('#parts-tab')
  await click('[data-piece="Grip@1"]')
  await wait(400)
  await click('#compare')
  await page.getByText('形变热力图').click()
  await page.locator('.heat-max').waitFor()
  assert.equal(await page.locator('.heat-max').innerText(),'0.06477')
  assert.match(await page.locator('.heat-item[data-id="Ring@1"]').innerText(),/超出授权/)
  assert.match(await page.locator('.heat-item[data-id="Glass@1"]').innerText(),/0\.052/)
  await shot('heatmap')
  const stage=page.locator('.heat-stage canvas')
  async function pixels(){
    const image=await stage.screenshot()
    return page.evaluate(async encoded=>{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d')
      ctx.drawImage(bitmap,0,0)
      const {data}=ctx.getImageData(0,0,bitmap.width,bitmap.height)
      let hot=0,cool=0,green=0,orange=0,x=0,y=0
      for(let i=0;i<data.length;i+=4){
        if(data[i]>205&&data[i+1]<130&&data[i+2]<75)hot++
        if(data[i]<65&&data[i+1]>150&&data[i+2]>150)cool++
        // In scope mode only the lens is green and only the locked ring is orange.
        if(data[i]<60&&data[i+1]>130&&data[i+2]>105){
          green++
          x+=(i/4)%bitmap.width
          y+=Math.floor(i/4/bitmap.width)
        }
        if(data[i]>155&&data[i+1]<120&&data[i+2]<80)orange++
      }
      bitmap.close()
      return {hot,cool,green,orange,x:x/green,y:y/green}
    },image.toString('base64'))
  }
  const initialHeat=await pixels()
  assert.ok(initialHeat.hot>20&&initialHeat.cool>100)
  await page.locator('.heat-scale input').press('Home')
  assert.equal(await page.locator('.heat-scale output').innerText(),'1%')
  assert.ok((await pixels()).hot>initialHeat.hot*2,'lowering the color limit changes actual pixels')
  await click('[data-mode="scope"]')
  const initialScope=await pixels()
  const box=await stage.boundingBox()
  const x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+42,y+8,{steps:6})
  await page.mouse.up()
  const rotated=await pixels()
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
  assert.ok(distance(rotated,initialScope)>5,'rotation moves the lens on screen')
  await click('[data-side="before"]')
  await page.locator('[data-side="before"][aria-pressed=true]').waitFor()
  const original=await pixels()
  assert.ok(original.green>500&&distance(original,rotated)<2,'switching versions preserves the rotated lens projection')
  await click('.heat-only')
  const isolated=await pixels()
  assert.ok(isolated.green===0&&isolated.orange>200,'only the out-of-scope ring remains')
  const pickLens=()=>stage.click({position:{x:original.x,y:original.y}})
  await pickLens()
  assert.doesNotMatch(await page.locator('.heat-readout').textContent(),/Glass@1/)
  await click('.heat-only')
  await pickLens()
  assert.match(await page.locator('.heat-readout').innerText(),/Glass@1/)
  await click('.heat-item[data-id="Ring@1"]')
  assert.match(await page.locator('.heat-readout').innerText(),/Ring@1/)
  await page.setViewportSize({width:390,height:844})
  assert.ok(await page.locator('#dialog-body').evaluate(n=>n.scrollWidth<=n.clientWidth))
  await page.setViewportSize({width:1390,height:862})
  await click('.heat-foot button')
  await page.locator('.pair canvas').nth(1).waitFor()
  await click('#close')
  assert.equal(await page.locator('.part.out').getAttribute('data-piece'),'Grip@1')
  await click('#putback')
  await click('#open')
  await page.setInputFiles('#glb-file',{name:'renamed.glb',mimeType:'model/gltf-binary',buffer:bytes})
  await click('#dialog-body .primary')
  await page.getByText('renamed.glb',{exact:true}).waitFor()
  assert.equal(await page.locator('#part-count').innerText(),'9')
  assert.equal(await page.locator('#note-count').innerText(),'0')
  await click('#notes-tab')
  await page.setInputFiles('#archive',final.file)
  await page.locator('#toast').filter({hasText:'不匹配'}).waitFor()
  await count(0)
  assert.equal(await page.locator('#spread').isDisabled(),true)
  await click('#pin')
  await page.mouse.click(450,510)
  await page.locator('#note').fill('仅核对节点')
  assert.equal(await page.locator('#allow-list input').count(),0)
  await click('#save')
  await count(1)
  assert.match(await page.locator('.issue .muted').innerText(),/只读/)
  await click('#open')
  await page.setInputFiles('#glb-file',{name:'renamed.glb',mimeType:'model/gltf-binary',buffer:bytes})
  await page.setInputFiles('#parts-file',demo.parts)
  await click('#dialog-body .primary')
  await count(3)
  await page.setViewportSize({width:390,height:844})
  await click('#spread')
  await shot('mobile')
  assert.equal(await page.locator('.badge3d:visible').count(),9)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  await page.setViewportSize({width:1390,height:862})
  await page.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:undefined}))
  await page.reload()
  await page.locator('#busy').waitFor({state:'hidden'})
  await mark(600,490,'临时记录')
  await count(1)
  await click('#open')
  await page.setInputFiles('#glb-file',demo.file)
  await click('#dialog-body .primary')
  await count(0)
  await click('#open')
  await page.getByText('载入启动模型',{exact:true}).click()
  await count(1)
  assert.match(await page.locator('.issue').innerText(),/临时记录/)
  assert.deepEqual(events,[])
  const root=await mkdtemp(join(tmpdir(),'meshreview-ui-'))
  const session=await createReviewSession({root})
  try{
    const context=await browser.newContext({locale:'zh-CN',viewport:{width:1390,height:862}})
    const live=await context.newPage()
    live.setDefaultTimeout(20000)
    live.on('pageerror',e=>events.push(e.message))
    live.on('request',r=>{if(!r.url().startsWith(session.url)&&!r.url().match(/^(blob:|data:)/))events.push(r.url())})
    const call=async(name,args)=>(await session.call(name,args)).data
    const press=text=>live.getByText(text,{exact:true}).click()
    await live.goto(session.url)
    await live.locator('#notes-tab').click()
    await live.setInputFiles('#archive',one.file)
    await live.locator('.issue').waitFor()
    assert.equal((await call('list_issues')).issues.length,0)
    await staleTab(live,session,one.file)
    await sendAcrossDisconnect(live)
    await submitEnglishArchive(session,one)
    const {submission,issues:[{id}]}=await call('list_issues')
    assert.equal(id,one.review.issues[0].id)
    await call('reply_issue',{id,submission,text:'请检视镜片中心。'})
    await writeFile(join(root,'lens.glb'),new Uint8Array(reshapePocket(bytes,false)))
    const change=await call('publish_revision',{id,submission,file:'lens.glb'})
    assert.equal(change.published,true)
    await live.getByText('对比修订版').waitFor()
    await live.reload()
    await live.locator('#notes-tab').click()
    await live.getByText('Agent · 请检视镜片中心。').waitFor()
    await live.waitForTimeout(400)
    await live.screenshot({path:'reports/mcp.png'})
    await press('对比修订版')
    await press('三维热力图')
    await live.locator('.heat-max').waitFor()
    assert.equal(await live.locator('.heat-max').innerText(),'0.052')
    await replaceRevision(live,session,root,bytes,id,submission)
    await press('发送给 Agent')
    await press('确认发送 1 条')
    await live.getByText('已发送 1 条',{exact:true}).waitFor()
    const resent=await call('list_issues')
    assert.notEqual(resent.submission,submission)
    await call('reply_issue',{id,submission:resent.submission,text:'仅针对重新发送的版本'})
    await live.locator('.responses').filter({hasText:'仅针对重新发送的版本'}).waitFor()
    await live.selectOption('#language','en')
    await live.getByText('1 note sent',{exact:true}).waitFor()
    await live.getByText('Manage',{exact:true}).click()
    await live.getByText('Withdraw',{exact:true}).waitFor()
    await live.click('#close')
    await live.selectOption('#language','zh')
    await disconnectedEdit(live)
    assert.equal(await live.locator('.responses').count(),0)
    await press('管理发送')
    await press('撤回本批')
    await live.getByText('MCP · 尚未发送').waitFor()
    assert.equal((await call('list_issues')).issues.length,0)
    // The documented temporary-only mode still permits an explicit handoff.
    await live.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:undefined}))
    await live.reload()
    await live.click('#notes-tab')
    await live.setInputFiles('#archive',one.file)
    await press('发送给 Agent')
    await press('确认发送 1 条')
    await live.getByText('已发送 1 条',{exact:true}).waitFor()
    assert.equal((await call('list_issues')).issues[0].id,id)
    await context.close()
    assert.deepEqual(events,[])
  }finally{
    await session.close()
    await rm(root,{recursive:true,force:true})
  }
  await checkProject(browser)
  await checkRecents(browser)
  console.log('Browser checks passed · recent projects, zh/en, GLB, 7 views, detach, permissions, delete/add, ZIP, reload, compare, heatmap, narrow viewport, MCP handoff and revision, local requests')
}finally{
  server.close()
  await browser.close()
}
