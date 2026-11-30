import * as T from 'three';
import { avatar,type Action,type Species } from './avatar';
import { castTarget,clamp,floorAt,ground,houses,inside,LIMIT,nearbyAt,passable,shore,SPAWN,zoneAt } from './map';
import { itemModel } from './items';
import { scenery } from './scenery';
import { terrain } from './terrain';
export type { Action, Species };
export { chests, CHUNK, MAP_VERSION, zoneAt } from './map';
export type World=ReturnType<typeof createWorld>;
export type Nearby=ReturnType<typeof nearbyAt>;
export interface DropView{id:number;x:number;y:number;z:number;kind:string;sourceId:string;label:string}
export function createWorld(canvas:HTMLCanvasElement,options:{onBoundary?:()=>void,onError?:(err:Error)=>void}={}){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'}),scene=new T.Scene(),camera=new T.PerspectiveCamera(53,1,.08,520);
  scene.background=new T.Color(0xcdeaea);scene.fog=new T.FogExp2(0xcfe8e4,.0085);
  scene.add(new T.HemisphereLight(0xfff4dc,0x9fc3a6,1.9));const sun=new T.DirectionalLight(0xfff0d2,2.1);sun.position.set(-31,56,-17);scene.add(sun);
  const level=scenery(scene),player=avatar(),stopWorker=terrain(scene,options.onError),p=player.root.position;
  p.set(SPAWN.x,ground(SPAWN.x,SPAWN.z),SPAWN.z);scene.add(player.root);
  const bobber=new T.Mesh(new T.SphereGeometry(.12,10,8),new T.MeshLambertMaterial({color:0xff5f4e}));scene.add(bobber);bobber.visible=false;
  const rodTip=new T.Vector3(),launch=new T.Vector3(),water=new T.Vector3();
  const ends=new T.Float32BufferAttribute(6,3),line=new T.Line(new T.BufferGeometry().setAttribute('position',ends),new T.LineBasicMaterial({color:0xe7e2cb}));
  line.frustumCulled=false;line.visible=false;scene.add(line);
  let flightStart=-1;
  const opened=new Set<string>(),eye=new T.Vector3(),aim=new T.Vector3();let castAim={x:0,z:30};
  let yaw=0,pitch=.39,zoom=6.2,arm=zoom,v=0,air=false,right=0,forward=0,run=false,action:Action='idle',clock=0,actionStart=0,last=0,lastWall=-10,frame=0,disposed=false;
  const events=new AbortController(),signal=events.signal;
  let power=0,falseTug=false,holding:'rod'|'item'|null=null,heldKey='';
  const dropGroup=new T.Group(),dropMeshes=new Map<number,{obj:T.Object3D;d:DropView;start:number;from?:T.Vector3}>(),landing=new T.Vector3();scene.add(dropGroup);
  const marker=document.createElement('div');marker.textContent='!';marker.style.cssText='position:absolute;pointer-events:none;color:#fff147;text-shadow:0 2px 3px #312c27;font:bold 38px system-ui;transform:translate(-50%,-100%)';marker.hidden=true;canvas.parentElement!.append(marker);
  const projected=new T.Vector3();
  const resize=()=>{const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  window.addEventListener('blur',()=>{right=forward=0;},{signal});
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
    if(action==='wait'&&flightStart<0)flightStart=clock;
    player.animate(action,action==='wait'?clock-flightStart:clock-actionStart,speed,air,holding);level.time.value=clock;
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
    renderer.render(scene,camera);if(!marker.hidden){projected.copy(p).y+=2.5;projected.project(camera);marker.style.left=`${50+50*projected.x}%`;marker.style.top=`${50-50*projected.y}%`}
  }
  frame=requestAnimationFrame(tick);
  return {setHeld(item:{kind:string;sourceId:string}|null){const key=item?`${item.kind}:${item.sourceId}`:'';if(key===heldKey)return;heldKey=key;player.hand.clear();holding=!item?null:item.kind==='rod'?'rod':'item';if(item&&holding==='item')player.hand.add(itemModel(item.kind,item.sourceId));},
    /** 角色正前方的落点；前方是水、墙或高台时逐步拉近，最后落在脚下。 */
    dropSpot(){const r=player.root.rotation.y,fix=(n:number)=>Math.round(n*100)/100;for(const n of [1.7,1.2,.8,.4]){const x=p.x+Math.sin(r)*n,z=p.z+Math.cos(r)*n;
      if(shore(x,z)>=.3&&passable(x,z,p.y+.4)&&Math.abs(x)<=LIMIT.x&&z>=LIMIT.north&&z<=LIMIT.south&&floorAt(x,z)<=p.y+.4&&!houses.some(h=>inside(x,z,h,.1)))return {x:fix(x),y:fix(floorAt(x,z)),z:fix(z)};}
      return {x:fix(p.x),y:fix(floorAt(p.x,p.z)),z:fix(p.z)};},
    setDrops(list:DropView[],thrown?:number){const keep=new Map(list.map(d=>[d.id,d]));for(const [id,e] of dropMeshes){const d=keep.get(id);if(!d||d.kind!==e.d.kind||d.sourceId!==e.d.sourceId){dropGroup.remove(e.obj);dropMeshes.delete(id);}}
      for(const d of list){const old=dropMeshes.get(d.id);if(old){old.d=d;continue;}const obj=itemModel(d.kind,d.sourceId);obj.scale.setScalar(1.8);const e:{obj:T.Object3D;d:DropView;start:number;from?:T.Vector3}={obj,d,start:clock};
        if(d.id===thrown){e.from=new T.Vector3();player.hand.getWorldPosition(e.from);}dropGroup.add(obj);dropMeshes.set(d.id,e);}},look(dx:number,dy:number){yaw+=dx*.006;pitch=clamp(pitch+dy*.004,.08,1.15)},zoomBy(d:number){zoom=clamp(zoom+d,2.3,11)},setFishingCue(p:number,bite:boolean,tug:boolean,cm:number){power=p;marker.hidden=!bite;falseTug=tug;player.catchFish.scale.setScalar(clamp(cm/38,.4,2.2))},setMove(r:number,f:number,running=false){right=clamp(r,-1,1);forward=clamp(f,-1,1);run=running;},jump(){if(!air&&action==='idle'){v=7.9;air=true;}},
    setAction(next:Action){if(action===next)return;action=next;actionStart=clock;flightStart=-1;if(next==='cast'||(next==='wait'&&action!=='cast'))castAim=castTarget(p.x,p.z,power);if(['cast','wait','reel'].includes(next))player.root.rotation.y=Math.atan2(castAim.x-p.x,castAim.z-p.z);},setAppearance:player.appearance,
    nearby(){const n=nearbyAt(p.x,p.y,p.z,opened),near=[...dropMeshes.values()].map(({d})=>({id:`drop:${d.id}`,label:`捡起${d.label}`,distance:Math.hypot(d.x-p.x,d.y-p.y,d.z-p.z)})).filter(t=>t.distance<=3).sort((a,b)=>a.distance-b.distance).slice(0,4);return {fish:n.fish,targets:[...n.targets,...near]};},position:()=>({x:p.x,y:p.y,z:p.z}),setOpened(ids:Iterable<string>){opened.clear();for(const id of ids)opened.add(id);for(const [id,m] of level.chestMeshes)m.visible=!opened.has(id);},
    dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer.disconnect();events.abort();marker.remove();stopWorker();
      const gs=new Set<T.BufferGeometry>(),ms=new Set<T.Material>();scene.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Line){gs.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])ms.add(m);if(o instanceof T.InstancedMesh)o.dispose();}});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());renderer.dispose();}
  };
}
