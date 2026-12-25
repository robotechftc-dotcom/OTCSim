import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
const W=innerWidth,H=innerHeight;
const r=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true}); r.setSize(W,H); document.body.append(r.domElement);
r.shadowMap.enabled=true; r.shadowMap.type=THREE.PCFSoftShadowMap; r.toneMapping=THREE.ACESFilmicToneMapping; r.toneMappingExposure=1.15;
const s=new THREE.Scene(); s.background=new THREE.Color('#070a14'); s.fog=new THREE.Fog('#070a14',150,420);
s.environment=new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(),0.04).texture; s.environmentIntensity=0.16;
const l=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const f=(await l.loadAsync('/models/biobuzz/field.glb')).scene, e=(await l.loadAsync('/models/biobuzz/elements.glb')).scene;
const bb=new THREE.Box3().setFromObject(f); const info:string[]=[JSON.stringify(bb)];
f.traverse(o=>{const m=o as THREE.Mesh; if(m.isMesh){m.castShadow=m.receiveShadow=true; info.push((m.parent?.name)+'|'+m.name+'|'+(m.material as any).name+'|'+(m.material as any).color?.getHexString()+JSON.stringify(new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()).toArray().map(x=>+x.toFixed(1))));}});
e.traverse(o=>{const m=o as THREE.Mesh; if(m.isMesh)info.push('EL '+m.name+(m.material as any).color?.getHexString()+JSON.stringify(new THREE.Box3().setFromObject(m)))});

s.add(f);
const mat=(o:any)=>{const m=o.material=o.material.clone(); m.envMapIntensity=1; return m;};
f.traverse(o=>{const m=o as THREE.Mesh; if(!m.isMesh)return; const n=(m.material as any).name as string; const k=mat(m);
 if(n.startsWith('decal'))m.visible=false;
 if(n.startsWith('tile')){k.color.set('#2b303c');k.roughness=.72;k.metalness=0;}
 if(n.startsWith('tape')){const red=n.includes('ff0000');k.color.set(red?'#b8121c':'#1f4fd0');k.emissive=new THREE.Color(red?'#ff1522':'#2a62ff');k.emissiveIntensity=.35;}
 if(n==='plastic#ff0000'){k.color.set('#d80b14');k.roughness=.35;k.emissive=new THREE.Color('#be0000');k.emissiveIntensity=.25;}
 if(n==='plastic#0000ff'){k.color.set('#1746d8');k.roughness=.35;k.emissive=new THREE.Color('#0a3cc8');k.emissiveIntensity=.35;}
 if(n.startsWith('metal')){k.metalness=.85;k.roughness=.38;}
 if(n==='plastic#5fa73d'){k.color.set('#2c5a22');k.roughness=.6;}
 if(n==='plastic#e6e6e6'){k.color.set('#8f98ad');k.roughness=.55;}
 if(n.startsWith('glass')){k.transparent=true;k.opacity=.13;k.metalness=0;k.roughness=.08;m.castShadow=false;}
});
// floor tile seams
for(let i=-3;i<=3;i++){for(const v of [0,1]){const g=new THREE.Mesh(new THREE.PlaneGeometry(v?.35:141,v?141:.35),new THREE.MeshBasicMaterial({color:'#11141c'}));g.position.set(v?i*23.5:0,v?0:i*23.5,.03);s.add(g);}}
// ground beyond the field
const gr=new THREE.Mesh(new THREE.PlaneGeometry(1600,1600),new THREE.MeshLambertMaterial({color:'#0a0d17'}));gr.position.z=-1;gr.receiveShadow=true;s.add(gr);
// honeycomb wall
{const R=17,hex=new THREE.Shape();for(let i=0;i<6;i++){const a=Math.PI/3*i+Math.PI/6;hex[i?'lineTo':'moveTo'](Math.cos(a)*(R-1),Math.sin(a)*(R-1));}hex.closePath();
 const h=new THREE.Path();for(let i=0;i<6;i++){const a=-Math.PI/3*i+Math.PI/6;h[i?'lineTo':'moveTo'](Math.cos(a)*(R-1.7),Math.sin(a)*(R-1.7));}h.closePath();hex.holes.push(h);
 const g=new THREE.ShapeGeometry(hex);const dx=R*Math.sqrt(3),dy=R*1.5;
 for(let j=0;j<9;j++)for(let i=-14;i<=14;i++){const x=(i+(j%2)/2)*dx,z=j*dy+4;const t=(x+240)/480;const c=new THREE.Color('#2456e6').lerp(new THREE.Color('#c01020'),Math.min(1,Math.max(0,t)));
  const seed=Math.abs(Math.sin(i*12.98+j*78.2)*43758.5)%1;const fall=Math.max(0,1-j/9);
  const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:c.multiplyScalar((.07+.26*seed*seed*seed)*fall),fog:false}));m.position.set(x,190,z);m.rotation.x=Math.PI/2;s.add(m);}}
const spot=(c:string,i:number,p:number[],t:number[],a=.6,sh=false)=>{const L=new THREE.SpotLight(c,i,0,a,.7,1.2);L.position.set(p[0],p[1],p[2]);L.target.position.set(t[0],t[1],t[2]);if(sh){L.castShadow=true;L.shadow.mapSize.set(2048,2048);L.shadow.bias=-.0006;L.shadow.radius=5;L.shadow.camera.near=20;L.shadow.camera.far=500;}s.add(L,L.target);};
spot('#dfe8ff',1150,[-40,-110,170],[0,0,20],.55,true);
spot('#2f62ff',1150,[-150,110,90],[0,0,25],.7);
spot('#ff2a30',620,[160,100,70],[10,0,25],.7);
spot('#ffffff',260,[30,-160,40],[5,0,35],.4);
// elements
let P:any,N:any;e.traverse((o:any)=>{if(o.isMesh){if(/pollen/i.test(o.name))P=o;if(/nectar/i.test(o.name))N=o;}});
const ball=(x:number,y:number,z:number,k='p',q=0)=>{const src=k==='p'?P:N;const m=new THREE.Mesh(src.geometry,new THREE.MeshStandardMaterial({color:k==='p'?'#f2bb14':k==='r'?'#e01822':'#2458ee',roughness:.45,emissive:k==='p'?'#6b4a00':'#000000',emissiveIntensity:.4,side:THREE.DoubleSide}));m.castShadow=true;m.position.set(x,y,z);m.rotation.set(q,q*2,q*3);s.add(m);return m;};
([[-30,-44,'p'],[-25,-49,'p'],[-34,-50,'b'],[-6,-46,'p'],[14,-52,'p'],[-44,-10,'p'],[-40,22,'r'],[-20,38,'p'],[24,-50,'p'],[31,-46,'r'],[27,-41,'p'],[-54,-20,'p'],[52,-30,'p'],[46,-58,'p'],[-14,-60,'p'],[-9,-57,'p'],[8,-40,'r'],[-24,-33,'p'],[58,-8,'p']] as any[]).forEach(([x,y,k],i)=>ball(x,y,1.5,k,i));
// the shot: one parabola from the lower left into the hive
{const a=[-60,-26,9],b=[-13,-8,52];const pts:THREE.Vector3[]=[];for(let i=0;i<=60;i++){const t=i/60;pts.push(new THREE.Vector3(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t+4*17*t*(1-t)));}
 const cv=new THREE.CatmullRomCurve3(pts);[.3,.5,.68,.84].forEach((t,i)=>{const p=cv.getPoint(t);ball(p.x,p.y,p.z,'p',i+.4);});
 const tb=new THREE.TubeGeometry(cv,90,.16,8);const m=new THREE.Mesh(tb,new THREE.MeshBasicMaterial({color:'#f2bb14',transparent:true,opacity:.38}));s.add(m);}
const q=new URLSearchParams(location.search);const v=(k:string,d:string)=>q.get(k)?.split(',').map(Number)??d.split(',').map(Number);
const cam=new THREE.PerspectiveCamera(v('fov','34')[0],W/H,1,2000);cam.up.set(0,0,1);const c=v('c','-46,-165,26'),t=v('t','-26,0,34');cam.position.set(c[0],c[1],c[2]);cam.lookAt(t[0],t[1],t[2]);
r.setPixelRatio(q.has('hi')?2:1);r.render(s,cam);(window as any).ready=1;
