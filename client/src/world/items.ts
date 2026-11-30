import * as T from 'three';
import { fishColor } from '../inventory/ItemIcon';
// 原创低模：手持和地上掉落共用；几何体与材质全局共享，移除模型时不释放。
const g={ball:new T.SphereGeometry(.5,10,7),cone:new T.ConeGeometry(.5,1,5),box:new T.BoxGeometry(1,1,1),rock:new T.DodecahedronGeometry(.5,0),gem:new T.OctahedronGeometry(.5,0),log:new T.CylinderGeometry(.5,.5,1,8),hook:new T.TorusGeometry(.5,.14,5,12,Math.PI*1.5)};
const mats=new Map<string,T.MeshLambertMaterial>();
const mat=(c:string|number)=>{const k=String(c);let m=mats.get(k);if(!m)mats.set(k,m=new T.MeshLambertMaterial({color:c}));return m;};
type V3=[number,number,number];
function add(o:T.Group,geo:T.BufferGeometry,c:string|number,s:V3,at:V3=[0,0,0],rz=0){const m=new T.Mesh(geo,mat(c));m.scale.set(...s);m.position.set(...at);m.rotation.z=rz;o.add(m);return m;}
export function itemModel(kind:string,id:string){
  const o=new T.Group();
  if(kind==='fish'){const c=fishColor(id);add(o,g.ball,c,[.42,.17,.1]);add(o,g.cone,c,[.17,.16,.05],[-.25,0,0],-Math.PI/2);add(o,g.ball,0x253b42,[.035,.035,.035],[.15,.03,.045]);}
  else if(kind==='rod'){add(o,g.log,({bamboo:0xd3ac63,fiberglass:0x68b4af,iridium:0xb594d6} as Record<string,number>)[id]??0x92674a,[.035,1.1,.035],[0,0,0],1.25);add(o,g.ball,0xd6bf88,[.08,.08,.08],[.17,-.05,0]);}
  else if(id==='worm'||id==='grub'){const c=id==='worm'?0xd48c85:0xe1cb8f;for(let i=0;i<3;i++)add(o,g.ball,c,[.08,.08,.08],[(i-1)*.07,Math.abs(i-1)*.03,0]);}
  else if(id==='fly'){add(o,g.ball,0x916646,[.06,.06,.12]);add(o,g.box,0xc7e7dd,[.14,.01,.07],[.07,.03,0],.3);add(o,g.box,0xc7e7dd,[.14,.01,.07],[-.07,.03,0],-.3);}
  else if(id==='cork'){add(o,g.ball,0xd8ae74,[.11,.15,.11]);add(o,g.log,0x374942,[.015,.3,.015]);}
  else if(id==='barbed')add(o,g.hook,0x8a979b,[.1,.1,.1]);
  else if(id==='trap'){add(o,g.box,0x9abdbc,[.16,.16,.16]);add(o,g.box,0x374942,[.17,.02,.17]);}
  else if(id==='hunter'){add(o,g.ball,0xd4b575,[.16,.16,.06]);add(o,g.cone,0xcc7051,[.04,.12,.02],[0,0,.04],.6);}
  else if(id==='wood')add(o,g.log,0xbd8d5a,[.1,.34,.1],[0,0,0],Math.PI/2);
  else if(id==='stone'||id==='ironOre'){add(o,g.rock,id==='stone'?0xa3b4af:0xaa9083,[.22,.18,.22]);if(id==='ironOre')add(o,g.gem,0xe5bd95,[.07,.07,.07],[.06,.07,.06]);}
  else if(id==='ruby')add(o,g.gem,0xdf7286,[.14,.18,.14]);
  else if(id==='shell-ornament')add(o,g.cone,0xe9bfa6,[.22,.08,.18]);
  else add(o,g.box,0xccb68c,[.18,.18,.18]);
  return o;
}
