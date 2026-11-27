import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {board,chests,ground,houses,platforms,trees} from './map';

export function scenery(scene:T.Scene){
  const shapes={box:new RoundedBoxGeometry(1,1,1,1,.07),ball:new T.IcosahedronGeometry(.5,1),post:new T.CylinderGeometry(.5,.55,1,9),cone:new T.ConeGeometry(.5,1,7)};
  type Shape=keyof typeof shapes;
  const batches=new Map<Shape,{matrix:T.Matrix4,color:number}[]>(),temp=new T.Object3D();
  function put(shape:Shape,x:number,y:number,z:number,w:number,h:number,d:number,color:number,rx=0,ry=0,rz=0){
    temp.position.set(x,y,z);temp.scale.set(w,h,d);temp.rotation.set(rx,ry,rz);temp.updateMatrix();
    const batch=batches.get(shape)??[];batch.push({matrix:temp.matrix.clone(),color});batches.set(shape,batch);
  }
  const wood=0x93674d, cream=0xffe1aa;
  houses.forEach(({x,z,w,d,color},i)=>{const y=ground(x,z);
    put('box',x,y+1.45,z,w,2.9,d,cream);put('box',x,y+3,z,w+.55,.6,d+.6,color);
    if(i){put('cone',x,y+3.8,z,w*1.45,1.8,d*1.5,color,0,Math.PI/4);}else{
      for(let k=0;k<8;k++)put('box',x-w/2+(k+.5)*w/8,y+2.4,z+d/2+.4,w/8,.18,1.3,k%2?cream:color,.15);
    }
    put('box',x,y+.95,z+d/2+.05,1.15,1.9,.16,wood);
    for(const side of [-1,1])put('box',x+side*1.75,y+1.55,z+d/2+.05,.9,1,.16,0x78b9bf);
    put('box',x-1.6,y+3.55,z-.8,.65,1.05,.6,wood);
  });
  const by=ground(board.x,board.z);put('box',board.x,by+1.55,board.z,2.1,1.25,.25,wood);
  for(const s of [-1,1]){put('post',board.x+s*.78,by+.65,board.z,.18,1.3,.18,wood);put('box',board.x+s*.4,by+1.55,board.z+.15,.57,.76,.06,cream,0,0,s*.08);}
  put('post',0,ground(0,-6)+.03,-6,12,.13,12,0xe1c998);
  for(let i=-6;i<=6;i++){const x=2+i*.53, z=7, y=ground(2,7)+2.6-.025*i*i;put('box',x,y,z,.51,.18,1.8,wood);if(i%3===0)for(const side of [-1,1])put('post',x,y+.38,z+side*.83,.12,.88,.12,wood);}
  for(const x of [-1,5])for(const z of [6.2,7.8])put('post',x,ground(x,z)+.85,z,.25,1.85,.25,wood);
  for(const [i,p] of platforms.entries())if(i!==2)put('box',p.x,ground(p.x,p.z)+p.h-.22,p.z,p.w,.44,p.d,wood);
  trees.forEach(([x,z],i)=>{const y=ground(x,z),s=1+i%3*.12;
    put('post',x,y+1.55,z,.85,3.1,.85,wood);for(let j=0;j<3;j++)put('ball',x+Math.sin(j*2)*1.1,y+3.8+j*.5,z+Math.cos(j*2),3.4*s,2.9*s,3.6*s,[0x809b57,0x6d9859,0x96b763][j]);
  });
  // Boulder banks connect the two closed trailheads, so the boundary is visible from either side.
  for(let z=-28;z<=60;z+=3)for(const side of [-1,1]){if(Math.abs(z)<4)continue;const x=side*45;put('ball',x,ground(x,z)+1,z,4.1,3+(z%5)*.12,4.3,0xa1a58b);}
  for(const z of [-29,61])for(let x=-44;x<=44;x+=3)put('ball',x,ground(x,z)+1,z,4.6,3.7,3.8,0x9ca68f);
  put('post',-44,ground(-44,0)+1,0,1.8,9,1.8,wood,Math.PI/2);
  for(const x of [43,44,45,48,49,50])put('box',x,ground(x,0)+.14,0,.8,.3,4,wood);
  for(const x of [42,-41]){put('post',x,ground(x,1)+.8,1,.14,1.6,.14,wood);put('box',x,ground(x,1)+1.4,1,1.6,.55,.2,0xde9f58);}
  for(let i=0;i<36;i++){const a=i*2.4;put('ball',Math.cos(a)*100,-2,24+Math.sin(a)*112,29+i%6,19+i%9*3,27,[0x809f91,0x8dac99,0x829d9e][i%3]);}
  for(let i=0;i<130;i++){const a=i*2.39996;if(Math.cos(a*3)<-.1)continue;const x=26.8*Math.cos(a),z=30+17.8*Math.sin(a);for(let j=0;j<3;j++)put('cone',x+j*.16,.4,z+j*.11,.16,.85+j*.09,.18,0x82964e,0,0,j*.12);}
  const mat=new T.MeshLambertMaterial();for(const [key,items] of batches){const m=new T.InstancedMesh(shapes[key],mat,items.length);items.forEach((item,i)=>{m.setMatrixAt(i,item.matrix);m.setColorAt(i,new T.Color(item.color));});scene.add(m);}
  const waterMat=new T.MeshBasicMaterial({color:0xffffff});const time={value:0};
  waterMat.onBeforeCompile=s=>{s.uniforms.waveTime=time;s.vertexShader='varying vec2 uvLake;uniform float waveTime;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nuvLake=position.xy;transformed.z+=.028*sin(position.x*.9+waveTime)*cos(position.y*.8+waveTime*.6);');
    s.fragmentShader='varying vec2 uvLake;uniform float waveTime;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      float d=length(uvLake/vec2(27.,18.));float wave=sin(uvLake.x*.9+waveTime+sin(uvLake.y))+cos(uvLake.y*3.+waveTime);
      diffuseColor.rgb=mix(vec3(.065,.39,.47),vec3(.32,.72,.62),smoothstep(.48,1.,d));diffuseColor.rgb+=.10*smoothstep(1.68,1.95,wave);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.83,.92,.78),smoothstep(.96,.986,d+.007*wave));`);};
  const water=new T.Mesh(new T.PlaneGeometry(56,38,48,36),waterMat);water.rotation.x=-Math.PI/2;water.position.set(0,.025,30);scene.add(water);
  const chestMeshes=new Map<string,T.Group>();chests.forEach((c,i)=>{const group=new T.Group();const add=(y:number,w:number,h:number,d:number,color:number)=>{const m=new T.Mesh(shapes.box,new T.MeshLambertMaterial({color}));m.scale.set(w,h,d);m.position.y=y;group.add(m);return m;};
    add(.32,.97,.63,.68,i>=22?0xbf932a:i>=14?0x70838a:wood);add(.66,1,.19,.72,0x62463c);add(.47,.19,.24,.1,0xffcb64).position.z=.36;group.position.set(c.x,c.y,c.z);scene.add(group);chestMeshes.set(c.id,group);
  });
  return {chestMeshes,time};
}
