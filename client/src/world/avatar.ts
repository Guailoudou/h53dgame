import * as T from 'three';
export type Species='cat'|'rabbit'|'bear';
export type Action='idle'|'sit'|'cast'|'wait'|'reel'|'show'|'wave';
export function avatar(){
  const root=new T.Group(),body=new T.Bone(),ellipsoid=new T.SphereGeometry(.5,12,9),triangle=new T.ConeGeometry(.5,1,3),rodGeo=new T.CylinderGeometry(.012,.032,1,7);
  const fur=new T.MeshLambertMaterial({color:0xe6ac77}),cream=0xffe8bf;
  const joint=(parent:T.Object3D,x:number,y:number,z:number)=>{const b=new T.Bone();b.position.set(x,y,z);parent.add(b);return b;};
  function piece(parent:T.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,color:number|typeof fur,geo:T.BufferGeometry=ellipsoid){const m=new T.Mesh(geo,typeof color==='number'?new T.MeshLambertMaterial({color}):color);m.scale.set(w,h,d);m.position.set(x,y,z);parent.add(m);return m;}
  root.add(body);piece(body,0,.86,0,.68,.87,.53,0x388687);piece(body,0,1.15,.035,.63,.21,.53,0xf4bd63);
  const head=joint(body,0,1.46,0);piece(head,0,0,0,.86,.78,.74,fur);piece(head,0,-.07,.31,.41,.24,.18,cream);piece(head,0,0,.413,.12,.085,.06,0x453a39);
  const ears=[-1,1].map(s=>{piece(head,s*.19,.06,.32,.07,.095,.06,0x302f32);const ear=joint(head,s*.27,.35,-.02);return {ear,round:piece(ear,0,.08,0,.23,.26,.18,fur),point:piece(ear,0,.1,0,.32,.38,.25,fur,triangle)};});
  const tail=piece(body,0,.68,-.31,.24,.52,.22,fur);tail.rotation.x=-.65;
  const arms=[-1,1].map(s=>{const b=joint(body,s*.33,1.05,0);piece(b,0,-.17,0,.22,.46,.21,fur);return b;});
  const hand=joint(arms[1],0,-.42,.12);
  const legs=[-1,1].map(s=>{const b=joint(body,s*.19,.54,0);piece(b,0,-.24,.045,.25,.51,.31,fur);return b;});
  const rod=joint(arms[1],0,-.35,0);piece(rod,0,-.5,0,1,1,1,0x92674a,rodGeo);const tip=joint(rod,0,-1,0);piece(tip,0,-.42,0,.65,.84,.65,0xd9b572,rodGeo);
  const catchFish=joint(body,0,2.03,.17);piece(catchFish,0,0,0,.93,.38,.23,0x75cbbc);piece(catchFish,-.48,0,0,.33,.36,.13,0xeb9a63,triangle).rotation.z=Math.PI/2;piece(catchFish,.29,.07,.095,.07,.07,.04,0x253b42);
  function appearance(species:Species,color:string){fur.color.set(color);for(const e of ears){e.point.visible=species==='cat';e.round.visible=!e.point.visible;e.ear.scale.set(1,species==='rabbit'?2.65:1,1);}tail.scale.set(species==='cat'?.19:.27,species==='cat'?.55:.25,.24);}
  appearance('cat','#e6ac77');
  const rodEnd=joint(tip,0,-.84,0);
  let castAngle=-1.1;
  function animate(action:Action,t:number,speed:number,air:boolean,holding:'rod'|'item'|null){const moving=speed>.05&&action==='idle',swing=moving?Math.sin(t*(speed>4?12:8))*.72:0;
    const sit=action==='sit';body.position.y=sit?-.32:Math.sin(t*(moving?16:2))*(moving?.035:.014);head.rotation.z=action==='wave'?.12:0;
    for(let i=0;i<2;i++){const sign=i?1:-1;legs[i].rotation.x=sit?-1.25:air?-.5:sign*swing;arms[i].rotation.set(air?-.8:-sign*swing,0,sign*.13);}
    hand.visible=holding==='item'&&!['cast','wait','reel','show'].includes(action);if(hand.visible)arms[1].rotation.x=-.7-swing*.15;
    rod.visible=(holding==='rod'&&action!=='show')||['cast','wait','reel'].includes(action);catchFish.visible=action==='show';tip.rotation.x=action==='reel'?.36+.14*Math.sin(t*17):.07;
    if(action==='cast')castAngle=-2+.9*Math.cos(Math.min(t/.65,1)*Math.PI);
    if(rod.visible){arms[1].rotation.x=action==='cast'?castAngle:action==='reel'?-1.85+.18*Math.sin(t*12):T.MathUtils.lerp(castAngle,-1.65,Math.min(1,t/.22));rod.rotation.x=-.40;}
    if(action==='show')arms.forEach((a,i)=>a.rotation.set(-2.78,0,i?-.24:.24));if(action==='wave')arms[1].rotation.set(-2.65,0,.4*Math.sin(t*9));
  }
  return {root,appearance,animate,catchFish,rodEnd,hand};
}
