import * as T from 'three';
import { avatar,type Action,type Species } from './avatar';
import { clamp,floorAt,ground,houses,inside,LIMIT,nearbyAt,passable,SPAWN } from './map';
import { scenery } from './scenery';
import { terrain } from './terrain';
export type { Action, Species };
export { chests, CHUNK, MAP_VERSION } from './map';
export type World=ReturnType<typeof createWorld>;
export type Nearby=ReturnType<typeof nearbyAt>;
export function createWorld(canvas:HTMLCanvasElement,options:{onBoundary?:()=>void,onError?:(err:Error)=>void}={}){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'}),scene=new T.Scene(),camera=new T.PerspectiveCamera(53,1,.08,210);
  scene.background=new T.Color(0xb9dfde);scene.fog=new T.FogExp2(0xc4dfda,.009);
  scene.add(new T.HemisphereLight(0xfff6d9,0xb6c8a8,1.95));const sun=new T.DirectionalLight(0xffe3bb,2);sun.position.set(-31,56,-17);scene.add(sun);
  const level=scenery(scene),player=avatar(),stopWorker=terrain(scene,options.onError),p=player.root.position;
  p.set(SPAWN.x,ground(SPAWN.x,SPAWN.z),SPAWN.z);scene.add(player.root);
  const bobber=new T.Mesh(new T.SphereGeometry(.12,10,8),new T.MeshLambertMaterial({color:0xff5f4e}));scene.add(bobber);bobber.visible=false;
  const opened=new Set<string>(),eye=new T.Vector3(),aim=new T.Vector3();
  let yaw=0,pitch=.39,zoom=6.2,arm=zoom,v=0,air=false,right=0,forward=0,run=false,action:Action='idle',clock=0,actionStart=0,last=0,lastWall=-10,frame=0,disposed=false;
  const events=new AbortController(),signal=events.signal;
  const points=new Map<number,{x:number,y:number}>();const span=()=>{const [a,b]=points.values();return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0;};
  const oldTouchAction=canvas.style.touchAction;canvas.style.touchAction='none';
  canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
  canvas.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==2)return;points.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);},{signal});
  canvas.addEventListener('pointermove',e=>{const prev=points.get(e.pointerId);if(!prev)return;const dx=e.clientX-prev.x,dy=e.clientY-prev.y,before=span();prev.x=e.clientX;prev.y=e.clientY;if(points.size===1){yaw+=dx*.006;pitch=clamp(pitch+dy*.004,.08,1.15);}else if(before>4&&span()>4)zoom=clamp(zoom*before/span(),2.3,11);},{signal});
  for(const name of ['pointerup','pointercancel','lostpointercapture'] as const)canvas.addEventListener(name,e=>points.delete(e.pointerId),{signal});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=clamp(zoom+e.deltaY*.008,2.3,11);},{passive:false,signal});
  const resize=()=>{const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  window.addEventListener('blur',()=>{right=forward=0;points.clear();},{signal});
  let lost=false;canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;},{signal});canvas.addEventListener('webglcontextrestored',()=>{lost=false;last=0;resize();},{signal});
  function tick(stamp:number){if(disposed)return;frame=requestAnimationFrame(tick);if(lost||document.hidden||stamp-last<1000/30-1)return;
    const dt=Math.min(.075,(stamp-last)/1000);last=stamp;clock+=dt;
    const input=Math.hypot(right,forward),speed=action==='idle'?Math.min(1,input)*(run?6.2:3.7):0;
    if(air){v-=18*dt;p.y+=v*dt;}
    if(speed){const dx=(forward*Math.sin(yaw)-right*Math.cos(yaw))/input,dz=(forward*Math.cos(yaw)+right*Math.sin(yaw))/input;
      const x=p.x+dx*speed*dt,z=p.z+dz*speed*dt;
      if(passable(x,p.z,p.y))p.x=x;if(passable(p.x,z,p.y))p.z=z;
      player.root.rotation.y=Math.atan2(dx,dz);
      if((Math.abs(x)>LIMIT.x||z<LIMIT.north||z>LIMIT.south)&&clock-lastWall>3){lastWall=clock;options.onBoundary?.();}
    }
    const floor=floorAt(p.x,p.z);if(p.y<=floor){p.y=floor;air=false;v=0;}else if(!air){air=true;v=0;}
    player.animate(action,clock-actionStart,speed,air);level.time.value=clock;
    bobber.visible=action==='wait'||action==='reel';if(bobber.visible)bobber.position.set(p.x+(0-p.x)*.22,.11+.045*Math.sin(clock*4),p.z+(30-p.z)*.22);
    aim.set(p.x,p.y+1.34,p.z);const ySin=Math.sin(pitch),hCos=Math.cos(pitch);let safe=zoom;
    for(let n=.32;n<=zoom;n+=.2){const x=aim.x-Math.sin(yaw)*hCos*n,y=aim.y+ySin*n,z=aim.z-Math.cos(yaw)*hCos*n;
      if(y<ground(x,z)+.2||houses.some(h=>inside(x,z,h,.25)&&y<ground(h.x,h.z)+4.2)){safe=Math.max(.25,n-.28);break;}}
    arm=safe<arm?safe:arm+(safe-arm)*(1-Math.exp(-8*dt));eye.set(aim.x-Math.sin(yaw)*hCos*arm,aim.y+ySin*arm,aim.z-Math.cos(yaw)*hCos*arm);camera.position.copy(eye);camera.lookAt(aim);
    renderer.render(scene,camera);
  }
  frame=requestAnimationFrame(tick);
  return {setMove(r:number,f:number,running=false){right=clamp(r,-1,1);forward=clamp(f,-1,1);run=running;},jump(){if(!air&&action==='idle'){v=7.9;air=true;}},
    setAction(next:Action){if(action===next)return;action=next;actionStart=clock;if(['cast','wait','reel'].includes(next))player.root.rotation.y=Math.atan2(-p.x,30-p.z);},setAppearance:player.appearance,
    nearby:()=>nearbyAt(p.x,p.y,p.z,opened),position:()=>({x:p.x,y:p.y,z:p.z}),setOpened(ids:Iterable<string>){opened.clear();for(const id of ids)opened.add(id);for(const [id,m] of level.chestMeshes)m.visible=!opened.has(id);},
    dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer.disconnect();events.abort();canvas.style.touchAction=oldTouchAction;stopWorker();
      const gs=new Set<T.BufferGeometry>(),ms=new Set<T.Material>();scene.traverse(o=>{if(o instanceof T.Mesh){gs.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])ms.add(m);if(o instanceof T.InstancedMesh)o.dispose();}});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());renderer.dispose();}
  };
}
