// Synthetic camera, no texture or external model. Run with npm run example.
import fs from 'node:fs'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'

globalThis.FileReader=class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.()}
}
const source=new T.Group()
source.name='Pocket'
const p=[]
function piece(id,label,geo,color,x,y,z){
 const m=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:.43,metalness:.16}))
 m.position.set(x,y,z);m.name=id
 source.add(m);p.push({id,label})
 return m
}
const box=(x,y,z,r)=>new RoundedBoxGeometry(x,y,z,5,r)
const disc=(r,z)=>new T.CylinderGeometry(r,r,z,80).rotateX(Math.PI/2)
piece('Body@1','机身',box(2.6,1.52,.73,.19),0x278783,0,0,0)
piece('Cap@1','顶盖',box(2.55,.235,.70,.098),0xe7dac1,0,.87,0)
piece('Grip@1','握把',box(.41,1.38,.29,.12),0x203641,-.985,0,.44)
piece('Shutter@1','快门',new T.CylinderGeometry(.176,.176,.118,50),0xf67236,-.86,1.044,0)
piece('Flash@1','取景窗',box(.39,.196,.076,.035),0xf5ecdb,.911,.473,.39)
piece('Mount@1','镜座',disc(.692,.15),0x1c343a,.116,-.004,.44)
piece('Ring@1','外圈',disc(.594,.18),0xf9e2b8,.116,-.004,.605)
piece('Optic@1','镜头',disc(.494,.076),0x1a303e,.116,-.004,.733)
piece('Glass@1','镜片',disc(.351,.034),0x44838b,.116,-.004,.788)
const model=Buffer.from(await new GLTFExporter().parseAsync(source,{binary:true}))
const manual=Buffer.from(JSON.stringify({totalParts:p.length,instancesOnKit:1,steps:p.map((part,i)=>({step:i+1,parts:[part]}))},null,2))
fs.writeFileSync(new URL('pocket.glb',import.meta.url),model)
fs.writeFileSync(new URL('parts.json',import.meta.url),manual)
