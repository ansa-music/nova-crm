import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {Projector} from 'three/examples/jsm/renderers/Projector.js';
export function mountHero(el,color,photo,onError){
let target;
const scene=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.1,100)
let renderer,ctx,canvas;
const gl=document.createElement('canvas').getContext('webgl2',{alpha:true,antialias:true})
if(gl){
 renderer=new T.WebGLRenderer({canvas:gl.canvas,context:gl,alpha:true,antialias:true});canvas=renderer.domElement
 renderer.setPixelRatio(Math.min(1.6,devicePixelRatio));renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08
 const room=new RoomEnvironment(); const pm=new T.PMREMGenerator(renderer);target=pm.fromScene(room,.04);scene.environment=target.texture;scene.environmentIntensity=.66;pm.dispose();room.dispose()
}else{canvas=document.createElement('canvas');ctx=canvas.getContext('2d')}
el.append(canvas)
const rig=new T.Group(),head=new T.Group(),body=new T.Group();scene.add(rig);rig.add(body,head);head.position.y=1.72
function light(c,p,x,y,z){let l=new T.DirectionalLight(c,p);l.position.set(x,y,z);scene.add(l)}
light(0xeaffff,2.5,3,6,4);light(0x32dfff,5,-3,2,-2);light(0x72bdff,4,4,1,-4);light(0xbdd3ff,.55,-4,0,4)
const mat=(c,roughness=.5,metalness=.25)=>new T.MeshStandardMaterial({color:c,roughness,metalness,side:T.DoubleSide})
const neon=c=>new T.MeshBasicMaterial({color:c,side:T.DoubleSide})
const ink=mat(0x070b13,.58),titan=mat(0x475464,.33,.83),plate=mat(0x212b39,.31,.64),cloth=mat(0x192331,.89,.08),black=mat(0x030609,.75),glass=mat(0x081625,.095,.85),silver=mat(0xb8c6cd,.26,.71),accent=mat(color,.4,.35),lit=neon(color),ice=neon(0x6dfbff),white=neon(0xdafaff)
function put(parent,geo,m,x=0,y=0,z=0){let o=new T.Mesh(geo,m);o.position.set(x,y,z);parent.add(o);return o}
function box(p,m,x,y,z,w,h,d,r=.02){return put(p,r?new RoundedBoxGeometry(w,h,d,ctx?1:2,r):new T.BoxGeometry(w,h,d),m,x,y,z)}
function orb(p,m,x,y,z,w,h,d){let o=put(p,new T.SphereGeometry(1,ctx?12:32,ctx?8:20),m,x,y,z);o.scale.set(w,h,d);return o}
function disc(p,m,x,y,z,r,d){let o=put(p,new T.CylinderGeometry(r,r,d,ctx?16:48),m,x,y,z);o.rotation.z=Math.PI/2;return o}
function tube(p,m,arr,r){return put(p,new T.TubeGeometry(new T.CatmullRomCurve3(arr.map(v=>new T.Vector3(...v))),ctx?8:24,r,ctx?4:8),m)}
function loft(p,m,rings,n=32){
 let a=[],f=[];rings.forEach(([y,w,d,z=0],j)=>{for(let i=0;i<n;i++){
 let t=i*2*Math.PI/n;a.push(w*Math.sin(t),y,z+d*Math.cos(t));if(j){let u=j*n+i,v=j*n+(i+1)%n;f.push(u-n,v-n,u,u,v-n,v)}
 }});let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(a,3));g.setIndex(f);g.computeVertexNormals();return put(p,g,m)
}
function panel(p,m,pts){let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pts.flat(),3));let idx=[];for(let i=1;i<pts.length-1;i++)idx.push(0,i,i+1);g.setIndex(idx);g.computeVertexNormals();return put(p,g,m)}
// Sculpted racing jacket
loft(body,cloth,[[-1.9,.88,.49],[-1.3,.91,.56],[-1.16,.87,.57],[-1.08,.94,.58],[-.99,.9,.55],[-.45,.96,.59],[-.36,1.01,.62],[-.26,.97,.61],[.23,1.09,.64],[.57,1.24,.59],[.75,1.17,.52],[.93,.66,.44],[1,.36,.33]])
loft(body,black,[[.7,.43,.4],[1.64,.4,.39]])
loft(body,ink,[[.47,.62,.48],[.83,.83,.66],[1.16,.76,.6],[1.2,.68,.57],[1.14,.53,.45],[.83,.43,.4]])
loft(body,accent,[[1.11,.78,.62],[1.155,.77,.61]])
for(let s of [-1,1]){
 let arm=new T.Group();body.add(arm);arm.position.set(s*1.1,.38,0);arm.rotation.z=s*.17
 loft(arm,cloth,[[-2.5,.29,.34,.18],[-1.66,.38,.41,.02],[-1.57,.33,.39],[-1.47,.4,.43],[-1.33,.35,.41],[-1.24,.39,.42],[-.51,.415,.47],[-.12,.447,.5],[.18,.42,.46],[.35,.31,.31],[.42,.15,.22]])
 loft(arm,accent,[[-.72,.418,.47],[-.57,.43,.48]])
 loft(arm,ink,[[-.82,.416,.465],[-.76,.423,.478]])
 box(arm,plate,s*.13,.047,.01,.68,.54,.91,.2).rotation.z=s*-.23
 box(arm,black,s*.23,-.25,.36,.33,.32,.1,.045)
 for(let j=0;j<3;j++)box(arm,j===0?lit:titan,s*.23,-.18-j*.067,.42,.22,.025,.016,.005)
 tube(body,ink,[[s*.63,.89,.33],[s*.84,.53,.465],[s*.74,-.15,.46],[s*.62,-1.38,.44]],.113)
 tube(body,titan,[[s*.62,.89,.442],[s*.84,.53,.58],[s*.74,-.15,.578],[s*.62,-1.38,.56]],.011)
 box(body,plate,s*.79,.18,.55,.245,.31,.095,.04).rotation.z=-s*.11
 box(body,black,s*.79,.18,.612,.17,.19,.04,.025)
 box(body,lit,s*.79,.2,.64,.118,.027,.01,.005)
 tube(body,accent,[[s*.08,.49,.65],[s*.35,.62,.61],[s*.61,.85,.47],[s*.72,1.16,.26]],.037)
 tube(body,ink,[[s*.06,-1.5,.57],[s*.06,-.36,.64],[s*.06,.27,.65],[s*.1,.49,.65]],.035)
 for(let j=0;j<3;j++)box(body,ink,s*.45,-.55-j*.11,.54,.49,.06,.058,.01).rotation.z=s*.19
}
box(body,titan,0,.28,.687,.055,.18,.04,.01)
for(let i=0;i<19;i++)box(body,titan,0,.16-i*.05,.647,.036,.013,.018,0)
for(let s of [-1,1])box(body,lit,.4+s*.077,.057,.625,.061,.308,.02,.004).rotation.z=s*.54
box(body,lit,.4,.005,.64,.08,.057,.02,.002)
box(body,black,-.39,.055,.619,.34,.23,.065,.028)
for(let i=0;i<5;i++)box(body,i<3?ice:titan,-.51+i*.059,.055,.658,.028,.109,.008,0).rotation.z=-.22
// Helmet, wraparound smoked visor and headphones
loft(head,plate,[[-.53,.27,.34,.12],[-.44,.44,.45,.065],[-.18,.56,.57],[.16,.67,.645],[.53,.67,.65],[.72,.62,.59],[.89,.49,.47],[1,.28,.29],[1.04,.01,.01]])
orb(head,ink,0,.34,.105,.686,.601,.68)
orb(head,glass,0,.323,.145,.68,.532,.68)
loft(head,plate,[[.63,.703,.726,.044],[.78,.63,.65,.035],[.94,.476,.49,.023],[1.043,.25,.29],[1.067,.006,.01]])
loft(head,accent,[[.618,.705,.724,.047],[.657,.697,.72,.047]])
loft(head,ink,[[-.57,.25,.34,.238],[-.485,.393,.46,.208],[-.25,.49,.55,.17],[-.07,.53,.57,.152],[.014,.43,.56,.16]],12)
for(let s of [-1,1]){
 let path=[[.044,.248,.826],[.21,.272,.793],[.402,.329,.704],[.568,.417,.515],[.65,.46,.33]]
 let mirror=pts=>pts.map(([x,y,z])=>[x*s,y,z])
 tube(head,lit,mirror(path),.026)
 tube(head,white,mirror(path.slice(0,3).map(([x,y,z])=>[x,y+.005,z+.02])),.008)
 tube(head,titan,mirror([[.04,.67,.773],[.23,.67,.733],[.48,.67,.57],[.68,.67,.21]]),.022)
 panel(head,plate,mirror([[.01,.075,.79],[.23,-.025,.762],[.29,-.325,.66],[.14,-.486,.66],[.01,-.51,.704]]))
 panel(head,titan,mirror([[.29,-.325,.66],[.24,-.02,.76],[.57,.12,.533],[.574,-.13,.44],[.41,-.42,.454]]))
 tube(head,lit,mirror([[.25,-.055,.766],[.42,.009,.666],[.55,.104,.534]]),.012)
 for(let i=0;i<4;i++)box(head,black,s*(.087+i*.039),-.169-i*.018,.778-i*.012,.021,.134,.021,.005).rotation.z=s*.12
 for(let [x,r,d,m] of [[.638,.397,.19,ink],[.736,.341,.092,titan],[.79,.317,.042,lit],[.825,.29,.079,plate],[.872,.225,.043,ink],[.901,.17,.032,titan],[.925,.15,.023,black]])disc(head,m,x*s,.252,-.061,r,d)
 for(let j=0;j<3;j++)box(head,lit,.94*s,.25,-.134+j*.071,.015,.123,.029,.004).rotation.x=-.3
 box(head,plate,s*.732,.608,-.096,.175,.479,.17,.052).rotation.x=-.16
 tube(head,titan,mirror([[.735,.645,-.115],[.673,.83,-.13],[.49,1,-.131],[.05,1.088,-.13]]),.049)
 tube(head,accent,mirror([[.161,.677,.751],[.16,.9,.564],[.145,1.028,.3],[.12,1.064,.07]]),.024)
}
tube(head,black,[[-.8,.15,.11],[-.84,-.113,.422],[-.634,-.314,.723],[-.296,-.32,.828]],.024)
box(head,ink,-.259,-.32,.824,.243,.107,.119,.05)
box(head,ice,-.223,-.315,.887,.084,.026,.013,.005)


const gold=mat(0xf6b960,.27,.8),bronze=mat(0x96602d,.37,.72)
titan.color.setHex(0xb49265);plate.color.setHex(0x302b2b);cloth.color.setHex(0x111921)

const crest=new T.Group();head.add(crest)
for(let s of [-1,1]){
 const sym=arr=>arr.map(([x,y,z])=>[s*x,y,z])
 const horns=sym([[.01,.622,.797],[.295,.735,.717],[.575,.908,.528],[.893,1.27,.28],[.68,.764,.47],[.36,.643,.656]])
 panel(crest,gold,horns)
 panel(crest,bronze,[horns[0],horns[3],horns[4],horns[5]])
 tube(crest,gold,horns.slice(0,4),.014)
 tube(head,gold,sym([[.008,.078,.802],[.118,.01,.79],[.25,-.042,.773],[.49,.075,.62]]),.017)
 tube(head,gold,sym([[.042,.186,.822],[.27,.211,.773],[.46,.289,.655],[.6,.39,.462]]),.012)
 for(let i=0;i<3;i++){
 let a=box(head,i===1?bronze:plate,s*(.626+i*.027),-.154-i*.139,-.202,.185,.235,.712,.036);a.rotation.z=s*.24
 box(head,gold,s*(.73+i*.026),-.24-i*.139,-.194,.027,.024,.705,.005)
 }
 orb(head,gold,.806*s,-.128,.17,.062,.082,.062)
 for(let j=0;j<7;j++)tube(head,j%3?accent:bronze,sym([[.806,-.154,.17],[.817+j*.004,-.33,.19],[.86+.013*j,-.694-j*.007,.22]]),.009)
 for(let j=0;j<3;j++){
 let a=box(body,plate,s*(1.19+.071*j),.66-j*.139,.018,.771,.172,1.055,.069);a.rotation.z=-s*.34
 let b=box(body,gold,s*(1.19+.071*j),.62-j*.139,.536,.692,.023,.031,.011);b.rotation.z=-s*.34
 }
}
box(head,gold,0,.772,.753,.2,.2,.062,.017).rotation.z=.785
box(head,lit,0,.772,.793,.134,.134,.036,.008).rotation.z=.785
const projector=ctx?new Projector():null
function paint(){
 if(renderer){renderer.render(scene,camera);return}
 let w=canvas.width/2,h=canvas.height/2;ctx.clearRect(0,0,2*w,2*h)
 let elements=projector.projectScene(scene,camera,false,true).elements
 for(let f of elements){
 if(!f.v3)continue
 let n=f.normalModel,m=f.material,c=m.color.clone()
 if(!m.isMeshBasicMaterial){
 let t=.36+Math.max(0,n.y*.68+n.z*.52+n.x*.45)*.83
 c.multiplyScalar(t)
 let rim=Math.pow(1-Math.abs(n.z),3);c.r+=rim*.09;c.g+=rim*.22;c.b+=rim*.24
 }
 ctx.fillStyle=ctx.strokeStyle=c.getStyle();ctx.lineWidth=.61
 let a=f.v1.positionScreen,b=f.v2.positionScreen,q=f.v3.positionScreen
 ctx.beginPath();ctx.moveTo(w*(1+a.x),h*(1-a.y));ctx.lineTo(w*(1+b.x),h*(1-b.y));ctx.lineTo(w*(1+q.x),h*(1-q.y));ctx.closePath();ctx.fill();ctx.stroke()
 }
}

let disposed=false, angle=.29, zoom=false, frame=0, texture
if(photo){
 if(!renderer)onError()
 else{
 body.visible=head.visible=crest.visible=false
 const coin=new T.Group();coin.position.y=1.16;rig.add(coin)
 put(coin,new T.CylinderGeometry(1.47,1.47,.22,72),bronze).rotation.x=Math.PI/2
 texture=new T.TextureLoader().load(photo,t=>{
 if(disposed){t.dispose();return}
 t.colorSpace=T.SRGBColorSpace
 const ratio=t.image.width/t.image.height
 t.repeat.set(Math.min(1,1/ratio),Math.min(1,ratio));t.offset.set((1-t.repeat.x)/2,(1-t.repeat.y)/2)
 render()
 },undefined,onError)
 for(const side of [-1,1]){
 put(coin,new T.TorusGeometry(1.42,.064,12,80),gold,0,0,side*.11)
 put(coin,new T.TorusGeometry(1.33,.014,12,80),lit,0,0,side*.145)
 put(coin,new T.CircleGeometry(1.32,80),new T.MeshBasicMaterial({map:texture}),0,0,side*.124).rotation.y=side===1?0:Math.PI
 }
 }
}
function render(){
 if(disposed||!el.clientHeight||!el.clientWidth)return
 rig.rotation.y=angle
 camera.aspect=el.clientWidth/el.clientHeight
 camera.position.set(0,zoom&&!photo?1.8:1.1,(zoom?4.9:7.35)*Math.max(1,.84/camera.aspect))
 camera.updateProjectionMatrix();paint()
}
function resize(){
 if(renderer)renderer.setSize(el.clientWidth,el.clientHeight,false)
 else{canvas.width=el.clientWidth;canvas.height=el.clientHeight}
 render()
}
let start
canvas.onpointerdown=e=>{start=[e.clientX,e.clientY,angle];canvas.setPointerCapture(e.pointerId)}
canvas.onpointermove=e=>{if(start){angle=start[2]+(e.clientX-start[0])*.013;cancelAnimationFrame(frame);frame=requestAnimationFrame(render)}}
canvas.onpointercancel=()=>{start=null}
canvas.onpointerup=e=>{if(start&&Math.hypot(start[0]-e.clientX,start[1]-e.clientY)<6)zoom=!zoom;start=null;render()}
const obs=new ResizeObserver(resize);obs.observe(el);resize()
return {
 turn(delta){angle+=delta;render()},
 zoom(){zoom=!zoom;render()},
 dispose(){
 disposed=true;cancelAnimationFrame(frame);obs.disconnect()
 const resources=new Set()
 scene.traverse(o=>{if(o.isMesh){resources.add(o.geometry);resources.add(o.material)}})
 resources.forEach(r=>r.dispose())
 texture?.dispose();target?.dispose();renderer?.dispose();canvas.remove()
 }
}
}
