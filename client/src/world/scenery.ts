import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {BOARD_SIZE} from '@lake/shared/gomoku';
import {TABLES} from '@lake/shared/tables';
import {CHESTS} from '@lake/shared/progress';
import {board,chests,floorAt,fountain,ground,houses,LIMIT,PATHS,pathDist,platforms,RIVER,rocks,shore,trees} from './map';

// 原创风格化低多边形：同类物体合批成 InstancedMesh，三档卡通光照 + 按实例颜色加深的描边（背面外扩）。
const hash=(i:number)=>{const s=Math.sin(i*91.7+12.3)*43758.5453;return s-Math.floor(s);};
function toonRamp(){const t=new T.DataTexture(new Uint8Array([120,120,120,255,196,196,196,255,255,255,255,255]),3,1);t.minFilter=t.magFilter=T.NearestFilter;t.needsUpdate=true;return t;}
function outlineMaterial(fog:T.FogExp2){
  return new T.ShaderMaterial({side:T.BackSide,uniforms:{thick:{value:.0035},fogColor:{value:fog.color},fogDensity:{value:fog.density}},
    vertexShader:`uniform float thick;varying vec3 vCol;varying float vDepth;
      void main(){mat4 m=modelMatrix;
        #ifdef USE_INSTANCING
        m=m*instanceMatrix;
        #endif
        vCol=vec3(.18,.2,.16);
        #ifdef USE_INSTANCING_COLOR
        vCol=instanceColor*.42;
        #endif
        vec4 clip=projectionMatrix*viewMatrix*m*vec4(position,1.);vec2 n=(projectionMatrix*viewMatrix*vec4(normalize(mat3(m)*normal),0.)).xy;
        float l=length(n);if(l>1e-5)clip.xy+=n/l*thick*clip.w*clamp(14./clip.w,.25,1.);gl_Position=clip;vDepth=clip.w;}`,
    fragmentShader:`uniform vec3 fogColor;uniform float fogDensity;varying vec3 vCol;varying float vDepth;
      void main(){float f=1.-exp(-fogDensity*fogDensity*vDepth*vDepth);gl_FragColor=vec4(mix(vCol,fogColor,f),1.);}`});
}
export function scenery(scene:T.Scene){
  const fog=scene.fog as T.FogExp2;
  const shapes={box:new RoundedBoxGeometry(1,1,1,2,.09),blob:new T.IcosahedronGeometry(.5,1),cyl:new T.CylinderGeometry(.5,.5,1,10),trunk:new T.CylinderGeometry(.33,.5,1,7),
    cone:new T.ConeGeometry(.5,1,8),roof:new T.ConeGeometry(.5,1,4,1),rock:new T.DodecahedronGeometry(.5,0),tuft:new T.ConeGeometry(.5,1,4),petal:new T.OctahedronGeometry(.5,0),pad:new T.CylinderGeometry(.5,.5,1,9)};
  type Shape=keyof typeof shapes;
  const batches=new Map<string,{shape:Shape;outline:boolean;items:{m:T.Matrix4;c:T.Color}[]}>(),temp=new T.Object3D();
  function put(shape:Shape,x:number,y:number,z:number,w:number,h:number,d:number,color:number,rx=0,ry=0,rz=0,outline=true){
    temp.position.set(x,y,z);temp.scale.set(w,h,d);temp.rotation.set(rx,ry,rz);temp.updateMatrix();const key=shape+(outline?'+':'');
    const b=batches.get(key)??{shape,outline,items:[]};b.items.push({m:temp.matrix.clone(),c:new T.Color(color)});batches.set(key,b);
  }
  const shadows:[number,number,number,number][]=[];const shade=(x:number,z:number,r:number,a=.32)=>shadows.push([x,z,r,a]);
  const wood=0x9a6b4c,darkWood=0x6f4a37,cream=0xfff0cf,stoneC=0xc9c6bd;

  // —— 树：阔叶三团叶冠 + 针叶三层锥；颜色按位置渐变，叶冠上亮下暗。
  const leaf=[[0x6fbf5a,0x8fd46a,0xb5e47a],[0x4fa35a,0x72bf62,0x9bd86f],[0x7fbf4a,0xa6d65c,0xd9e57a]],pine=[0x3f8a5e,0x51a06a,0x6cb77a];
  trees.forEach(([x,z,s,kind],i)=>{const y=ground(x,z),ry=hash(i)*6.28;
    if(kind){const h=5.2*s;put('trunk',x,y+.7*s,z,.55*s,1.4*s,.55*s,darkWood,0,ry);
      for(let k=0;k<3;k++)put('cone',x,y+h*(.38+k*.2),z,(3.6-k*.85)*s,(2.6-k*.4)*s,(3.6-k*.85)*s,pine[k],0,ry+k);shade(x,z,1.9*s);}
    else{const pal=leaf[(i*7)%3];put('trunk',x,y+1.2*s,z,.6*s,2.4*s,.6*s,wood,0,ry);
      put('blob',x,y+3.1*s,z,3.6*s,2.9*s,3.6*s,pal[0],0,ry);
      put('blob',x+Math.sin(ry)*.9*s,y+3.9*s,z+Math.cos(ry)*.9*s,2.6*s,2.3*s,2.6*s,pal[1],0,ry);
      put('blob',x-Math.sin(ry+1)*.6*s,y+4.6*s,z-Math.cos(ry+1)*.6*s,1.9*s,1.7*s,1.9*s,pal[2],0,ry);shade(x,z,2.2*s);}
    if(hash(i+40)<.45)for(let k=0;k<2;k++){const a=ry+k*2.6,bx=x+Math.sin(a)*2.1*s,bz=z+Math.cos(a)*2.1*s;put('blob',bx,ground(bx,bz)+.35,bz,1.5,1,1.4,leaf[(i+k)%3][1],0,a);}
  });
  // —— 西北老树：宝箱在树冠平台上，粗干 + 横枝。
  {const x=-46,z=-46,y=ground(x,z);put('trunk',x,y+2.4,z,2.4,4.8,2.4,darkWood);put('blob',x-1.5,y+6.2,z+.2,7.5,4.2,7,0x5fae58);put('blob',x+1.4,y+7,z-1,5,3.4,5,0x7cc565);put('blob',x-2.8,y+7.6,z-1.6,3.6,2.6,3.6,0x9ad672);shade(x,z,4);}
  // —— 岩石：灰蓝主色，顶上一抹苔绿。
  rocks.forEach(([x,z,r,h],i)=>{if(i===6)return;const y=ground(x,z);put('rock',x,y+h*.42,z,r*2.1,h*1.05,r*1.9,[0xa7b0b4,0x9aa5a6,0xb4b6ae][i%3],0,hash(i)*6,hash(i+3)*.3);put('rock',x+.2,y+h*.86,z-.1,r*1.3,h*.25,r*1.2,0x86b765,0,hash(i)*6);shade(x,z,r*1.4);});
  for(const p of platforms){const base=ground(p.x,p.z);
    if(p.kind==='rock'){const h=p.top-base+.6;put('rock',p.x,base+h/2-.3,p.z,p.w*1.25,h,p.d*1.25,0xa9aeb0,0,p.x*1.7);put('rock',p.x,p.top-.05,p.z,p.w*1.05,.2,p.d*1.05,0x8ec26a,0,p.x);}
    else if(p.kind==='branch'){put('box',p.x,p.top-.15,p.z,p.w,.3,p.d,wood,0,.3);put('cyl',(p.x-46*-1)*0+p.x,(p.top+base)/2-.2,p.z,.25,p.top-base,.25,darkWood,0,0,.15);}
    else if(p.kind==='stone')put('pad',p.x,p.top-.25,p.z,p.w,.5,p.d,0xb7b4a8);
    else{const along=p.d>p.w,len=along?p.d:p.w,n=Math.round(len/.55);
      for(let k=0;k<n;k++){const o=-len/2+(k+.5)*len/n;put('box',p.x+(along?0:o),p.top-.09,p.z+(along?o:0),along?p.w:len/n*.92,.16,along?len/n*.92:p.d,k%3?wood:0xae7d57);}
      for(let k=0;k<=2;k++)for(const s of [-1,1]){const o=-len/2+k*len/2,px=p.x+(along?s*p.w/2:o),pz=p.z+(along?o:s*p.d/2);put('cyl',px,p.top-.6,pz,.22,1.6,.22,darkWood);}
      if(p.kind==='bridge')for(const s of [-1,1]){put('box',p.x+s*p.w/2,p.top+.75,p.z,.14,.12,p.d,wood);for(let k=0;k<5;k++)put('cyl',p.x+s*p.w/2,p.top+.4,p.z-p.d/2+k*p.d/4,.14,.75,.14,wood);}}
  }
  // —— 房屋与商店：奶油墙、木腰线、四坡屋顶、门窗烟囱、窗台花箱。
  houses.forEach(({x,z,w,d,color},i)=>{const y=ground(x,z)-.1,shop=i===0;shade(x,z,Math.max(w,d)*.75,.25);
    put('box',x,y+.25,z,w+.4,.5,d+.4,stoneC);put('box',x,y+1.65,z,w,2.5,d,cream);
    for(const sx of [-1,1])for(const sz of [-1,1])put('box',x+sx*w/2,y+1.65,z+sz*d/2,.32,2.6,.32,wood);
    put('box',x,y+2.95,z,w+.2,.18,d+.2,wood);
    put('roof',x,y+3.05+w*.32,z,(w+1.3)*1.42,w*.64,(d+1.3)*1.42,color,0,Math.PI/4);
    put('box',x+w*.22,y+3.6+w*.15,z-d*.2,.55,1.3,.55,0xb98a6c);
    put('box',x,y+1.15,z+d/2+.04,1.05,1.85,.14,darkWood);put('blob',x+.35,y+1.15,z+d/2+.13,.1,.1,.1,0xffd36b,0,0,0,false);
    for(const s of [-1,1]){put('box',x+s*w*.3,y+1.85,z+d/2+.05,.85,.8,.12,0x9fd6e0);put('box',x+s*w*.3,y+1.4,z+d/2+.22,1,.2,.34,wood);for(let k=0;k<3;k++)put('blob',x+s*w*.3+(k-1)*.3,y+1.58,z+d/2+.24,.26,.22,.26,[0xff8fa3,0xffd166,0xf6f0ff][k],0,0,0,false);}
    if(shop){for(let k=0;k<8;k++)put('box',x-w/2+(k+.5)*w/8,y+2.62,z+d/2+.55,w/8+.02,.12,1.3,k%2?0xfff6e4:0xe0775a,.32,0,0,false);
      put('box',x,y+3.35,z+d/2+.2,2.6,.6,.14,0xfff0cf);put('box',x,y+3.35,z+d/2+.28,2.2,.36,.06,0x4f9fb0);
      for(const s of [-1,1])put('box',x+s*2.4,y+.5,z+d/2+1,.8,.8,.8,0xc19a6b);}
  });
  // —— 小镇广场：铺石圆台、喷泉、路灯、公告板、花坛。
  {const py=ground(0,-6);put('cyl',0,py-.02,-6,24,.12,24,0xe9d6ad,0,0,0,false);put('cyl',0,py+.03,-6,17,.1,17,0xf2e2bf,0,0,0,false);
    for(let k=0;k<28;k++){const a=k/28*Math.PI*2;put('box',Math.cos(a)*12,py+.08,-6+Math.sin(a)*12,1.2,.14,.5,0xd8c193,0,-a,0,false);}
    put('cyl',fountain.x,py+.3,fountain.z,fountain.r*2,.6,fountain.r*2,stoneC);put('cyl',fountain.x,py+.6,fountain.z,fountain.r*1.7,.08,fountain.r*1.7,0x7fd3dc,0,0,0,false);
    put('cyl',fountain.x,py+1.1,fountain.z,.4,1.2,.4,stoneC);put('cyl',fountain.x,py+1.75,fountain.z,1.4,.2,1.4,stoneC);put('blob',fountain.x,py+2.05,fountain.z,.5,.6,.5,0x9de3ea,0,0,0,false);
    for(const [lx,lz] of [[9,-12],[-9,-12],[9,2],[-6,3],[13,-3],[-14,-1]]){const ly=ground(lx,lz);put('cyl',lx,ly+1.3,lz,.16,2.6,.16,0x3e5a5c);put('blob',lx,ly+2.75,lz,.5,.55,.5,0xffe9a8,0,0,0,false);put('cone',lx,ly+3.1,lz,.7,.35,.7,0x3e5a5c);}
    for(const [fx,fz] of [[5,-14],[-5,-14],[14,-8],[-15,-9]]){const fy=ground(fx,fz);put('cyl',fx,fy+.25,fz,2.6,.5,2.6,0xb9a07a);for(let k=0;k<7;k++)put('blob',fx+Math.cos(k)*.8,fy+.62,fz+Math.sin(k)*.8,.45,.4,.45,[0xff8fa3,0xffd166,0xc9a7ff,0xffffff][k%4],0,0,0,false);}}
  {const by=ground(board.x,board.z);put('box',board.x,by+1.6,board.z,2.1,1.3,.22,wood);put('roof',board.x,by+2.5,board.z,3.2,.6,.9,0xe0775a,0,Math.PI/4);
    for(const s of [-1,1]){put('cyl',board.x+s*.85,by+.9,board.z,.16,1.8,.16,darkWood);put('box',board.x+s*.42,by+1.6,board.z+.13,.6,.8,.04,0xfff6e4,0,0,s*.06,false);}}
  // —— 棋牌角：木桌与木凳共享实例批次，UNO 用绿毡和彩色牌面区别于棋盘。
  for (const {x,z,w,d,game,seats} of TABLES) {
    const y=floorAt(x,z);
    put('box',x,y+1.01,z,w,.17,d,wood);
    for(const dx of [-w/2+.225,w/2-.225])for(const dz of [-d/2+.245,d/2-.245])put('box',x+dx,y+.46,z+dz,.18,.93,.18,darkWood);
    if(game==='gomoku'){
      put('box',x,y+1.12,z,1.24,.055,1.24,0xf3ca83);
      for(let i=0;i<BOARD_SIZE;i++){const n=i/(BOARD_SIZE-1)-.5;
        put('box',x+n,y+1.152,z,.008,.008,1,darkWood,0,0,0,false);
        put('box',x,y+1.152,z+n,1,.008,.008,darkWood,0,0,0,false);}
    }else{
      put('box',x,y+1.112,z,w-.2,.045,d-.2,0x438575);
      put('box',x-.45,y+1.19,z,.34,.115,.53,cream,0,-.12);
      put('box',x-.45,y+1.256,z,.31,.019,.49,0x3b574c,0,-.12,0,false);
      [0xe37162,0xffd167,0x8fc988,0x72afd8].forEach((color,i)=>
        put('box',x+.12+i*.18,y+1.15+i*.011,z+.06,.28,.022,.46,color,0,(i-1.5)*.22,0,false));
    }
    for(const [dx,dz] of seats){const sx=x+dx,sz=z+dz,sy=floorAt(sx,sz),yaw=Math.atan2(-dx,-dz);
      put('box',sx,sy+.1,sz,.66,.2,.48,darkWood,0,yaw);put('box',sx,sy+.23,sz,.82,.1,.59,wood,0,yaw);}
    shade(x,z,w/2+.425);
  }
  // —— 路边栅栏和指路牌。
  PATHS.forEach((path,pi)=>{for(let i=1;i<path.length;i++){const [ax,az]=path[i-1],[bx,bz]=path[i],len=Math.hypot(bx-ax,bz-az),ang=Math.atan2(bx-ax,bz-az);
    for(let t=4;t<len-2;t+=5){if(hash(pi*50+i*9+t)<.55)continue;const s=hash(t+i)<.5?-1:1,fx=ax+(bx-ax)*t/len+Math.cos(ang)*2.6*s,fz=az+(bz-az)*t/len-Math.sin(ang)*2.6*s;
      if(shore(fx,fz)<1.5||Math.hypot(fx,fz+6)<14)continue;const fy=ground(fx,fz);for(const o of [-1,0,1])put('box',fx+Math.sin(ang)*o*.9,fy+.45,fz+Math.cos(ang)*o*.9,.16,.9,.16,wood,0,ang);
      put('box',fx,fy+.7,fz,.1,.12,2,0xb68862,0,ang);}}});
  // —— 未开放方向：倒树 + 施工牌；边界外是密林和远山。
  for(const [x,z,ry] of [[-12,-58.5,1.2],[83,-18,0],[-83,40,0],[30,107,1.5]] as const){const y=ground(x,z);put('cyl',x,y+.6,z,1.1,9,1.1,darkWood,Math.PI/2,ry);put('blob',x+Math.sin(ry)*4,y+1.2,z+Math.cos(ry)*4,2.6,2,2.6,0x5f9f55,0,ry);
    put('cyl',x+1.6,y+.8,z+1.6,.14,1.6,.14,wood);put('box',x+1.6,y+1.5,z+1.6,1.6,.6,.16,0xf0b45c,0,ry);}
  for(let i=0;i<220;i++){const side=i%4,t=hash(i)*2-1,o=4+hash(i+9)*14;
    const x=side===0?t*(LIMIT.x+16):side===1?t*(LIMIT.x+16):side===2?-(LIMIT.x+o):LIMIT.x+o,z=side===0?LIMIT.north-o:side===1?LIMIT.south+o:(LIMIT.north+LIMIT.south)/2+t*92;
    const s=1.1+hash(i+3)*.7,y=ground(x,z);put('trunk',x,y+.8*s,z,.6*s,1.6*s,.6*s,darkWood);for(let k=0;k<3;k++)put('cone',x,y+s*(2+k*1.15),z,(4-k)*s,(2.8-k*.4)*s,(4-k)*s,pine[k]);}
  for(let i=0;i<40;i++){const a=i/40*Math.PI*2,r=150+hash(i)*25,x=Math.cos(a)*r,z=24+Math.sin(a)*r;put('cone',x,-4,z,60+hash(i+1)*40,26+hash(i+2)*26,60,[0x8fb9b3,0x9cc4c0,0x86aeb3][i%3],0,a,0,false);}
  // —— 草丛、小花、芦苇、睡莲：不描边，细碎点缀。
  for(let i=0;i<2600;i++){const x=(hash(i)*2-1)*LIMIT.x,z=LIMIT.north+hash(i+7e3)*(LIMIT.south-LIMIT.north),d=shore(x,z);
    if(d<1.2||pathDist(x,z)<2||Math.hypot(x,z+6)<12.5)continue;const y=ground(x,z),flower=hash(i+3e3)<.16;
    if(flower)put('petal',x,y+.32,z,.24,.2,.24,[0xffffff,0xffd166,0xff9fb2,0xb9a4ff,0x8fd3ff][i%5],0,i,0,false);
    else for(let k=0;k<3;k++)put('tuft',x+(k-1)*.18,y+.22,z+(k%2)*.14,.14,.48+k*.08,.14,[0x7cc65a,0x93d466,0x6db552][k],0,i,(k-1)*.25,false);}
  for(let i=0;i<900;i++){const x=(hash(i+11)*2-1)*LIMIT.x,z=LIMIT.north+hash(i+19)*(LIMIT.south-LIMIT.north),d=shore(x,z);if(d>.6||d<-1.4||pathDist(x,z)<3)continue;
    for(let k=0;k<3;k++)put('tuft',x+k*.16,.5,z+k*.1,.1,1+k*.15,.1,[0x8aa65a,0x9cb866,0x7f9b4e][k],0,0,(k-1)*.12,false);if(hash(i)<.3)put('blob',x,1.3,z,.12,.3,.12,0x9b6a4a,0,0,0,false);}
  for(let i=0;i<120;i++){const x=(hash(i+77)*2-1)*LIMIT.x,z=LIMIT.north+hash(i+99)*(LIMIT.south-LIMIT.north),d=shore(x,z);if(d>-2||d<-7)continue;put('pad',x,.05,z,.9+hash(i)*.5,.03,.9+hash(i)*.5,0x6fb85a,0,i,0,false);if(hash(i+1)<.3)put('petal',x+.2,.14,z,.22,.16,.22,0xffb3c6,0,0,0,false);}

  const ramp=toonRamp(),mat=new T.MeshToonMaterial({gradientMap:ramp}),outline=outlineMaterial(fog);
  for(const {shape,outline:o,items} of batches.values()){
    const m=new T.InstancedMesh(shapes[shape],mat,items.length);items.forEach((it,i)=>{m.setMatrixAt(i,it.m);m.setColorAt(i,it.c);});m.computeBoundingSphere();scene.add(m);
    if(o){const e=new T.InstancedMesh(shapes[shape],outline,items.length);e.instanceMatrix=m.instanceMatrix;e.instanceColor=m.instanceColor;e.boundingSphere=m.boundingSphere;scene.add(e);}
  }
  // —— 软阴影：径向渐变圆片贴地。
  {const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d')!,r=g.createRadialGradient(32,32,2,32,32,32);r.addColorStop(0,'rgba(30,60,40,1)');r.addColorStop(1,'rgba(30,60,40,0)');g.fillStyle=r;g.fillRect(0,0,64,64);
    const tex=new T.CanvasTexture(c),blob=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),new T.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,opacity:.5,color:0x2c4a35}),shadows.length);
    shadows.forEach(([x,z,r],i)=>{temp.position.set(x,ground(x,z)+.06,z);temp.scale.set(r*2.4,1,r*2.4);temp.rotation.set(0,0,0);temp.updateMatrix();blob.setMatrixAt(i,temp.matrix);});blob.renderOrder=1;scene.add(blob);}
  // —— 天空：渐变穹顶 + 几朵云。
  {const sky=new T.Mesh(new T.SphereGeometry(400,24,12),new T.ShaderMaterial({side:T.BackSide,depthWrite:false,fog:false,
    vertexShader:'varying float h;void main(){h=normalize(position).y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying float h;void main(){vec3 lo=vec3(.84,.94,.93),hi=vec3(.42,.70,.92);gl_FragColor=vec4(mix(lo,hi,smoothstep(-.02,.45,h)),1.);}'}));sky.renderOrder=-1;scene.add(sky);
    const cloud=new T.MeshToonMaterial({color:0xffffff,gradientMap:ramp,fog:false}),cg=shapes.blob;
    for(let i=0;i<14;i++){const g=new T.Group(),a=i*2.2,r=170+hash(i)*60;g.position.set(Math.cos(a)*r,55+hash(i+2)*30,24+Math.sin(a)*r);g.lookAt(0,g.position.y,24);
      for(let k=0;k<4;k++){const m=new T.Mesh(cg,cloud);m.scale.set(16-k*2.5,8-k,10);m.position.set((k-1.5)*8,(k%2)*3,0);g.add(m);}scene.add(g);}}
  // —— 水面：覆盖整张图的网格，按每个顶点到岸距离着色和裁掉陆地；岸边白沫。
  const time={value:0};
  {const g=new T.PlaneGeometry(200,200,150,150).rotateX(-Math.PI/2);g.translate(0,0,24);const pos=g.attributes.position,depth=new Float32Array(pos.count);
    for(let i=0;i<pos.count;i++)depth[i]=shore(pos.getX(i),pos.getZ(i));g.setAttribute('depth',new T.BufferAttribute(depth,1));
    const wm=new T.ShaderMaterial({transparent:true,uniforms:{t:time,fogColor:{value:fog.color},fogDensity:{value:fog.density}},
      vertexShader:`attribute float depth;uniform float t;varying float d;varying vec2 w;varying float vDepth;
        void main(){d=depth;w=position.xz;vec3 p=position;p.y=.03+.035*sin(p.x*.8+t)*cos(p.z*.7+t*.7);vec4 mv=modelViewMatrix*vec4(p,1.);vDepth=-mv.z;gl_Position=projectionMatrix*mv;}`,
      fragmentShader:`uniform float t;uniform vec3 fogColor;uniform float fogDensity;varying float d;varying vec2 w;varying float vDepth;
        void main(){if(d>.35)discard;float deep=smoothstep(0.,7.,-d);vec3 c=mix(vec3(.45,.86,.80),vec3(.11,.47,.64),deep);
          float wave=sin(w.x*.55+t*1.2+sin(w.y*.4))+cos(w.y*.9-t+sin(w.x*.3));c+=.09*smoothstep(1.55,1.95,wave);
          float foam=smoothstep(-.9,-.15,d+.12*sin(w.x*2.+t*2.)*cos(w.y*1.7));c=mix(c,vec3(.97,.99,.95),foam*.85);
          float f=1.-exp(-fogDensity*fogDensity*vDepth*vDepth);gl_FragColor=vec4(mix(c,fogColor,f),.9-deep*.05);}`});
    const water=new T.Mesh(g,wm);water.renderOrder=2;scene.add(water);}
  void RIVER;
  // —— 宝箱：木 / 铁 / 金三档，开过的在自己画面里隐藏。
  const tierOf=new Map<string,string>(CHESTS.map(c=>[c.id,c.tier])),body={wood:0xa8744a,iron:0x7e8f98,gold:0xd9a33a},band={wood:0x6b4a35,iron:0x4d5a62,gold:0xfff1a8};
  const chestMeshes=new Map<string,T.Group>();chests.forEach(c=>{const tier=(tierOf.get(c.id)??'wood') as keyof typeof body,group=new T.Group();
    const add=(geo:T.BufferGeometry,y:number,w:number,h:number,d:number,color:number,rx=0)=>{const m=new T.Mesh(geo,new T.MeshToonMaterial({color,gradientMap:ramp}));m.scale.set(w,h,d);m.position.y=y;m.rotation.x=rx;group.add(m);
      const o=new T.Mesh(geo,outline);o.scale.copy(m.scale);o.position.copy(m.position);o.rotation.copy(m.rotation);group.add(o);return m;};
    add(shapes.box,.3,.9,.58,.62,body[tier]);add(shapes.cyl,.62,.9,.3,.62,body[tier],0).rotation.z=Math.PI/2;
    for(const s of [-1,1])add(shapes.box,.42,.1,.82,.66,band[tier]).position.x=s*.3;add(shapes.box,.5,.16,.2,.08,0xffd86b).position.z=.33;
    group.rotation.y=hash(c.x)*6.28;group.position.set(c.x,floorAt(c.x,c.z),c.z);scene.add(group);chestMeshes.set(c.id,group);});
  return {chestMeshes,time};
}
