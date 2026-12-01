import * as T from 'three';
import { TABLES, tableStatus, type TableSummary } from '@lake/shared/tables';
import { MOVE_HZ, type Pose, type RemotePlayer } from '@lake/shared/online';
import { avatar,type Action,type Species } from './avatar';
import { advanceMotion,castTarget,clamp,createMotion,dropSpotAt,floorAt,ground,houses,inside,LIMIT,nearbyAt,passable,RUN_SPEED,WALK_SPEED,type MoveInput } from './map';
import { itemModel } from './items';
import { createPeers,yawDelta } from './peers';
import { scenery } from './scenery';
import { terrain } from './terrain';
export type { Action, Species };
export { chests, CHUNK, MAP_VERSION, zoneAt } from './map';
export type World=ReturnType<typeof createWorld>;
export type Nearby=ReturnType<typeof nearbyAt>;
export interface DropView{id:number;x:number;y:number;z:number;kind:string;sourceId:string;label:string}
export function createWorld(canvas:HTMLCanvasElement,options:{localId?:string,onBoundary?:()=>void,onError?:(err:Error)=>void}={}){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'}),scene=new T.Scene(),camera=new T.PerspectiveCamera(53,1,.08,520);
  scene.background=new T.Color(0xcdeaea);scene.fog=new T.FogExp2(0xcfe8e4,.0085);
  scene.add(new T.HemisphereLight(0xfff4dc,0x9fc3a6,1.9));const sun=new T.DirectionalLight(0xfff0d2,2.1);sun.position.set(-31,56,-17);scene.add(sun);
  const level=scenery(scene),player=avatar(),stopWorker=terrain(scene,options.onError),p=player.root.position;
  const motion=createMotion(),correction=new T.Vector3(),peers=createPeers(scene,canvas.parentElement!);
  const placePlayer=()=>{p.set(motion.x,motion.y,motion.z);player.root.rotation.y=motion.yaw;};
  placePlayer();scene.add(player.root);
  const bobber=new T.Mesh(new T.SphereGeometry(.12,10,8),new T.MeshLambertMaterial({color:0xff5f4e}));scene.add(bobber);bobber.visible=false;
  const rodTip=new T.Vector3(),launch=new T.Vector3(),water=new T.Vector3();
  const ends=new T.Float32BufferAttribute(6,3),line=new T.Line(new T.BufferGeometry().setAttribute('position',ends),new T.LineBasicMaterial({color:0xe7e2cb}));
  line.frustumCulled=false;line.visible=false;scene.add(line);
  let flightStart=-1;
  const opened=new Set<string>(),eye=new T.Vector3(),aim=new T.Vector3();let castAim={x:0,z:30};
  let yaw=0,pitch=.39,zoom=6.2,arm=zoom,right=0,forward=0,run=false,action:Action='idle',clock=0,actionStart=0,last=0,lastWall=-10,frame=0,disposed=false;
  let jumpQueued=false,jumpCorrectionUntil=0,turnCorrection=0,blockedCorrection=0,width=1,height=1;
  let authoritative:Pose|undefined;
  const events=new AbortController(),signal=events.signal;
  let power=0,falseTug=false,holding:'rod'|'item'|null=null,heldKey='';
  const dropGroup=new T.Group(),dropMeshes=new Map<number,{obj:T.Object3D;d:DropView;start:number;from?:T.Vector3}>(),landing=new T.Vector3();scene.add(dropGroup);
  const marker=document.createElement('div');marker.textContent='!';marker.style.cssText='position:absolute;pointer-events:none;color:#fff147;text-shadow:0 2px 3px #312c27;font:bold 38px system-ui;transform:translate(-50%,-100%)';marker.hidden=true;canvas.parentElement!.append(marker);
  const projected=new T.Vector3();
  const tableOverlay = document.createElement('div');
  tableOverlay.setAttribute('aria-hidden', 'true');
  tableOverlay.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  canvas.parentElement!.append(tableOverlay);
  const tableLabels = TABLES.map(spot => {
    const label = document.createElement('div');
    label.className = 'table-label';
    label.textContent = `${spot.name} · ${options.localId ? '同步中…' : spot.game === 'uno' ? '联机玩法' : '本地双人'}`;
    label.hidden = true;
    tableOverlay.append(label);
    return { spot, label, height: floorAt(spot.x, spot.z) + 2.45 };
  });
  const resize=()=>{width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  const stopInput=()=>{right=forward=0;jumpQueued=false;};
  window.addEventListener('blur',stopInput,{signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopInput();},{signal});
  let lost=false;canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;},{signal});canvas.addEventListener('webglcontextrestored',()=>{lost=false;last=0;resize();},{signal});

  function motionInput(r:number,f:number,running:boolean,jump:boolean):MoveInput{
    r=clamp(r,-1,1);f=clamp(f,-1,1);
    const scale=Math.max(1,Math.hypot(r,f)),s=Math.sin(yaw),c=Math.cos(yaw);
    return {x:(f*s-r*c)/scale,z:(f*c+r*s)/scale,run:running,jump};
  }
  function snapTo(pose:Pose){
    Object.assign(motion,createMotion(pose));
    correction.set(0,0,0);turnCorrection=blockedCorrection=jumpCorrectionUntil=0;jumpQueued=false;
    placePlayer();
  }
  function reconcile(pose:Pose,snap=false){
    if(![pose.x,pose.y,pose.z,pose.yaw].every(Number.isFinite))return;
    authoritative={...pose};
    const dx=pose.x-motion.x,dz=pose.z-motion.z,dy=pose.y-motion.y;
    if(snap||Math.hypot(dx,dy,dz)>2.5){snapTo(pose);return;}
    // 移动时容许约一个服务端 tick 的输入延迟；停下后回到权威位置。
    const moving=action==='idle'&&(right!==0||forward!==0),distance=Math.hypot(dx,dz);
    const allowance=moving?(run?RUN_SPEED:WALK_SPEED)*Math.min(1,Math.hypot(right,forward))/MOVE_HZ:.015;
    const ratio=distance>allowance?(distance-allowance)/distance:0;
    correction.x=dx*ratio;correction.z=dz*ratio;
    const yAllowance=motion.air?.4:.015;
    correction.y=performance.now()>=jumpCorrectionUntil&&Math.abs(dy)>yAllowance?dy-Math.sign(dy)*yAllowance:0;
    turnCorrection=moving?0:yawDelta(motion.yaw,pose.yaw);
  }
  function applyCorrection(dt:number,moving:boolean){
    const strength=1-Math.exp(-12*dt);
    if(correction.x||correction.y||correction.z){
      const dy=correction.y*strength;
      motion.y=Math.max(floorAt(motion.x,motion.z),motion.y+dy);correction.y-=dy;
      const x=motion.x+correction.x*strength,z=motion.z+correction.z*strength;
      const canX=!correction.x||passable(x,motion.z,motion.y);
      if(canX){correction.x-=x-motion.x;motion.x=x;}
      const canZ=!correction.z||passable(motion.x,z,motion.y);
      if(canZ){correction.z-=z-motion.z;motion.z=z;}
      correction.x=Math.abs(correction.x)<.001?0:correction.x;
      correction.y=Math.abs(correction.y)<.001?0:correction.y;
      correction.z=Math.abs(correction.z)<.001?0:correction.z;
      if((!canX||!canZ)&&Math.hypot(correction.x,correction.z)>.05)blockedCorrection+=dt;else blockedCorrection=0;
      if(authoritative&&blockedCorrection>.3){snapTo(authoritative);return;}
      const floor=floorAt(motion.x,motion.z);
      if(motion.y<=floor){motion.y=floor;motion.verticalSpeed=0;motion.air=false;}
      else if(!motion.air){motion.air=true;motion.verticalSpeed=0;}
    }else blockedCorrection=0;
    if(!moving){
      motion.yaw+=turnCorrection*strength;
      turnCorrection*=1-strength;if(Math.abs(turnCorrection)<.001)turnCorrection=0;
    }else turnCorrection=0;
  }
  function tick(stamp:number){if(disposed)return;frame=requestAnimationFrame(tick);if(lost||document.hidden||stamp-last<1000/30-1)return;
    const dt=Math.min(.075,(stamp-last)/1000);last=stamp;clock+=dt;
    const input=action==='idle'?motionInput(right,forward,run,jumpQueued):motionInput(0,0,false,jumpQueued);
    jumpQueued=false;
    const speed=Math.min(1,Math.hypot(input.x,input.z))*(input.run?RUN_SPEED:WALK_SPEED);
    if(input.jump&&!motion.air){jumpCorrectionUntil=performance.now()+220;correction.y=0;}
    if(speed){const x=motion.x+input.x*(run?RUN_SPEED:WALK_SPEED)*dt,z=motion.z+input.z*(run?RUN_SPEED:WALK_SPEED)*dt;
      if((Math.abs(x)>LIMIT.x||z<LIMIT.north||z>LIMIT.south)&&clock-lastWall>3){lastWall=clock;options.onBoundary?.();}
    }
    advanceMotion(motion,input,dt);applyCorrection(dt,speed>0);placePlayer();
    if(action==='wait'&&flightStart<0)flightStart=clock;
    player.animate(action,action==='wait'?clock-flightStart:clock-actionStart,speed,motion.air,holding);level.time.value=clock;
    for(const e of dropMeshes.values()){const {obj,d}=e,u=e.from?Math.min(1,(clock-e.start)/.5):1;
      if(u<1){obj.position.lerpVectors(e.from!,landing.set(d.x,d.y+.14,d.z),u);obj.position.y+=2.4*u*(1-u);obj.rotation.x=u*7;}
      else{e.from=undefined;obj.position.set(d.x,d.y+.14+.04*Math.sin(clock*2.4+d.id),d.z);obj.rotation.x=0;obj.rotation.y+=dt*.9;}}
    bobber.visible=action==='cast'||action==='wait'||action==='reel';line.visible=action==='wait'||action==='reel';
    if(bobber.visible){
      player.rodEnd.getWorldPosition(rodTip);
      if(action==='cast')bobber.position.copy(rodTip);
      else{
        if(clock===flightStart)launch.copy(rodTip);
        const reach=.12+.52*power,u=action==='wait'?Math.min(1,(clock-flightStart)/(.45+.25*power)):1;
        water.set(castAim.x,.11+(falseTug?.18:.045)*Math.sin(clock*(falseTug?22:4)),castAim.z);void reach;
        const b=bobber.position.lerpVectors(launch,water,u);b.y+=4*u*(1-u)*(1+power);
        ends.setXYZ(0,rodTip.x,rodTip.y,rodTip.z);ends.setXYZ(1,b.x,b.y,b.z);ends.needsUpdate=true;
      }
    }
    aim.set(p.x,p.y+1.34,p.z);const ySin=Math.sin(pitch),hCos=Math.cos(pitch);let safe=zoom;
    for(let n=.32;n<=zoom;n+=.2){const x=aim.x-Math.sin(yaw)*hCos*n,y=aim.y+ySin*n,z=aim.z-Math.cos(yaw)*hCos*n;
      if(y<ground(x,z)+.2||houses.some(h=>inside(x,z,h,.25)&&y<ground(h.x,h.z)+4.2)){safe=Math.max(.25,n-.28);break;}}
    arm=safe<arm?safe:arm+(safe-arm)*(1-Math.exp(-8*dt));eye.set(aim.x-Math.sin(yaw)*hCos*arm,aim.y+ySin*arm,aim.z-Math.cos(yaw)*hCos*arm);camera.position.copy(eye);camera.lookAt(aim);
    camera.updateMatrixWorld();
    for (const { spot, label, height: y } of tableLabels) {
      const near = (spot.x - motion.x) ** 2 + (spot.z - motion.z) ** 2 <= 16 ** 2;
      if (near) projected.set(spot.x, y, spot.z).project(camera);
      label.hidden = !near || projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
      if (!label.hidden) label.style.transform = `translate(${(1 + projected.x) * width / 2}px,${(1 - projected.y) * height / 2}px) translate(-50%,-100%)`;
    }
    peers.draw(stamp,camera,width,height,motion,options.localId);
    renderer.render(scene,camera);if(!marker.hidden){projected.copy(p).y+=2.5;projected.project(camera);marker.style.left=`${50+50*projected.x}%`;marker.style.top=`${50-50*projected.y}%`}
  }
  frame=requestAnimationFrame(tick);
  return {motionInput,reconcile,setPeers(list:readonly RemotePlayer[]){if(!disposed)peers.set(list,motion);},
    bubble:peers.bubble,clearBubbles:peers.clearBubbles,
    setTableSummary(summary: TableSummary) {
      const entry = tableLabels.find(({ spot }) => spot.id === summary.id);
      if (entry) entry.label.textContent = `${entry.spot.name} · ${tableStatus(entry.spot, summary)}`;
    },
    setHeld(item:{kind:string;sourceId:string}|null){const key=item?`${item.kind}:${item.sourceId}`:'';if(key===heldKey)return;heldKey=key;player.hand.clear();holding=!item?null:item.kind==='rod'?'rod':'item';if(item&&holding==='item')player.hand.add(itemModel(item.kind,item.sourceId));},
    dropSpot:()=>dropSpotAt(motion),
    setDrops(list:DropView[],thrown?:number){const keep=new Map(list.map(d=>[d.id,d]));for(const [id,e] of dropMeshes){const d=keep.get(id);if(!d||d.kind!==e.d.kind||d.sourceId!==e.d.sourceId){dropGroup.remove(e.obj);dropMeshes.delete(id);}}
      for(const d of list){const old=dropMeshes.get(d.id);if(old){old.d=d;continue;}const obj=itemModel(d.kind,d.sourceId);obj.scale.setScalar(1.8);const e:{obj:T.Object3D;d:DropView;start:number;from?:T.Vector3}={obj,d,start:clock};
        if(d.id===thrown){e.from=new T.Vector3();player.hand.getWorldPosition(e.from);}dropGroup.add(obj);dropMeshes.set(d.id,e);}},look(dx:number,dy:number){yaw+=dx*.006;pitch=clamp(pitch+dy*.004,.08,1.15)},zoomBy(d:number){zoom=clamp(zoom+d,2.3,11)},setFishingCue(p:number,bite:boolean,tug:boolean,cm:number){power=p;marker.hidden=!bite;falseTug=tug;player.catchFish.scale.setScalar(clamp(cm/38,.4,2.2))},setMove(r:number,f:number,running=false){right=clamp(r,-1,1);forward=clamp(f,-1,1);run=running;},jump(){if(!motion.air&&action==='idle')jumpQueued=true;},
    setAction(next:Action){
      if(action===next)return;
      action=next;actionStart=clock;flightStart=-1;
      if(next==='cast'||next==='wait')castAim=castTarget(p.x,p.z,power);
      if(next==='cast'||next==='wait'||next==='reel'){
        motion.yaw=Math.atan2(castAim.x-p.x,castAim.z-p.z);turnCorrection=0;player.root.rotation.y=motion.yaw;
      }
    },setAppearance:player.appearance,
    nearby(){const n=nearbyAt(p.x,p.y,p.z,opened),near=[...dropMeshes.values()].map(({d})=>({id:`drop:${d.id}`,label:`捡起${d.label}`,distance:Math.hypot(d.x-p.x,d.y-p.y,d.z-p.z)})).filter(t=>t.distance<=3).sort((a,b)=>a.distance-b.distance).slice(0,4);return {fish:n.fish,targets:[...n.targets,...near]};},position:():Pose=>({x:motion.x,y:motion.y,z:motion.z,yaw:motion.yaw}),setOpened(ids:Iterable<string>){opened.clear();for(const id of ids)opened.add(id);for(const [id,m] of level.chestMeshes)m.visible=!opened.has(id);},
    dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer.disconnect();events.abort();marker.remove();tableOverlay.remove();stopWorker();peers.dispose();
      const gs=new Set<T.BufferGeometry>(),ms=new Set<T.Material>(),textures=new Set<T.Texture>();
      scene.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Line){gs.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])ms.add(m);if(o instanceof T.InstancedMesh)o.dispose();}});
      for(const material of ms){for(const value of Object.values(material))if(value instanceof T.Texture)textures.add(value);material.dispose();}
      textures.forEach(t=>t.dispose());gs.forEach(g=>g.dispose());dropMeshes.clear();scene.clear();renderer.dispose();}
  };
}
