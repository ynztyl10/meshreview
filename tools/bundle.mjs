// Assemble source and portable Skill archives from the same reviewed files.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { hash } from '../src/diff.mjs'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const pkg=JSON.parse(fs.readFileSync('package.json'))
const base=pkg.name+'-'+pkg.version
const core=[
  'package.json','package-lock.json','pnpm-lock.yaml','LICENSE','THIRD_PARTY.md',
  'bin/meshreview.mjs','bin/launcher.mjs','bin/runtime.mjs','bin/session.mjs','bin/handoff.mjs',
  'bin/diagnostics.mjs','bin/messages.mjs','bin/mcp.mjs','bin/bridge.mjs','bin/workspace.mjs','bin/catalog.mjs','bin/project-store.mjs','docs/mcp.md','docs/mcp.en.md',
  'src/locale.mjs','src/report.mjs','src/errors.mjs','src/error-schema.mjs','src/en.mjs','src/zh.mjs','src/revision.mjs',
  'src/heatmap.mjs','src/heat-render.mjs','src/heat-worker.mjs',
  'src/archive.mjs','src/demo.mjs','src/diff.mjs','src/layout.mjs','src/model.mjs',
  'src/review.mjs','src/server.mjs','src/viewer.mjs','src/visibility.mjs',
  'web/app.mjs','web/documents.mjs','web/workbench.mjs','web/index.html','web/style.css','web/icons.mjs','web/storage.mjs',
  'web/dialog.mjs','web/compare.mjs','web/transport.mjs','web/project.mjs','web/language.mjs','web/messages.mjs',
  'web/heat.mjs','web/agent.mjs',
  'examples/pocket/parts.json','examples/pocket/pocket.glb','examples/pocket/generate.mjs'
]
const skill=['SKILL.md','agents/openai.yaml'].map(name=>'skills/meshreview/'+name)
const tests=['agent','errors','history','archive','bridge','demo','diff','handoff','heatmap','layout','mcp','model','review','server','visibility','workbench','locale','project']
  .map(name=>'test/'+name+'.test.mjs')
const source=[...core,...skill,...tests,
  'test/fixtures/v0.1.0-alpha.3.zip.b64','test/fixtures/v0.2.0-alpha.1.zip.b64','test/fixtures/report-v1-en.zip.b64',
  'test/browser.mjs','test/browser-project.mjs','test/browser-language.mjs','test/browser-state.mjs','test/browser-agent.mjs','test/browser-preview.mjs','.gitignore','.gitattributes','AGENTS.md',
  'CONTRIBUTING.md','README.md','README.en.md','docs/compare.png','docs/parts.png','docs/heatmap.png',
  'tools/package.json','tools/package-lock.json','tools/eslint.config.mjs','tools/lint.test.mjs','tools/tsconfig.json','tools/tsconfig.core.json','tools/prettier.json',
  'test/package.json','test/package-lock.json','tools/coverage.mjs',
  '.github/ISSUE_TEMPLATE/bug_report.md','.github/workflows/checks.yml','.github/workflows/publish.yml',
  'tools/check-package.mjs','tools/bundle.mjs']
fs.mkdirSync('dist',{recursive:true})
async function build(kind,paths){
  const files={}
  for(const path of paths){
    if(!fs.lstatSync(path).isFile())throw Error('Expected a regular file: '+path)
    const name=kind==='skill'?path.replace(/^skills\/meshreview\//,''):path
    const data=fs.readFileSync(path)
    const text=path.endsWith('.glb')?data.subarray(20,20+data.readUInt32LE(12)).toString():data.toString()
    if(/\/Users\/[^/]+\/|\/home\/[^/]+\/|C:\\Users\\|BEGIN \w+ PRIVATE KEY|gh[pso]_[a-z0-9]{20}|AKIA[A-Z0-9]{16}/i.test(text))throw Error('Inspect '+path)
    files['meshreview/'+name]=[new Uint8Array(data),{os:3,attrs:(name==='bin/meshreview.mjs'?0o100755:0o100644)<<16,
      mtime:new Date(2000,0,1)}]
  }
  const archive=zipSync(files)
  const file=base+'-'+kind+'.zip'
  fs.writeFileSync('dist/'+file,archive)
  return await hash(archive)+'  '+file
}
const sums=[await build('skill',[...skill,...core]),await build('source',source)].join('\n')+'\n'
fs.writeFileSync('dist/SHA256SUMS',sums)
process.stdout.write(sums)
