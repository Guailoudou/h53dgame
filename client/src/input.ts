export type Action = 'previous'|'next'|'jump'|'sit'|'wave'|'interact'|'bag'|'journal'|'map'|'help'|'back';
export interface InputHooks { enabled():boolean; fishing():boolean; hold(value:boolean):void; action(a:Action):void; look(dx:number,dy:number):void; zoom(delta:number):void; cancel():void; selectSlot?(index:number):void; cycleSlot?(step:-1|1):void }
const shortcuts:Record<string,Action>={ArrowUp:'previous',ArrowDown:'next',KeyF:'interact',Space:'jump',KeyC:'sit',KeyV:'wave',KeyB:'bag',KeyL:'journal',KeyM:'map',KeyH:'help',Escape:'back'};
/** Camera-relative movement: +x right, +y forward. Look uses CSS pixels; positive zoom pulls back. */
export function bindInput(view:HTMLElement,stick:HTMLElement,cast:HTMLElement,h:InputHooks){
 const controller=new AbortController(), opts={signal:controller.signal};
 const keys=new Set<string>(), held=new Set<string>(), touches=new Map<number,{x:number;y:number}>();
 let joy:number|undefined, mx=0,my=0, mouse:number|undefined;
 function hold(id:string,on:boolean){const prev=held.size>0; if(on)held.add(id);else held.delete(id); if(prev!==(held.size>0))h.hold(!prev)}
 function axis(x:number,y:number){const n=Math.max(1,Math.hypot(x,y));mx=x/n;my=y/n;stick.style.setProperty('--x',`${mx*29}px`);stick.style.setProperty('--y',`${-my*29}px`)}
 const locked=()=>document.pointerLockElement===view;
 let wantLock=false,lockFailed=!view.requestPointerLock,wasLocked=false,everLocked=false;
 function unlock(){wantLock=false;if(locked())document.exitPointerLock()}
 document.addEventListener('pointerlockchange',()=>{if(locked()&&(!wantLock||!h.enabled()))unlock();if(wasLocked&&!locked())reset();wasLocked=locked();everLocked||=wasLocked},opts);
 function rejected(){if(wantLock)lockFailed=!everLocked;wantLock=false}
 document.addEventListener('pointerlockerror',rejected,opts);
 // The orbit faces +Z at zero yaw: turning to screen-right decreases yaw.
 function mouseLook(e:MouseEvent){h.look(-e.movementX,e.movementY)}
 document.addEventListener('mousemove',e=>{if(locked()&&h.enabled())mouseLook(e)},opts);
 function reset(){unlock();const active=held.size;held.clear();keys.clear();touches.clear();mouse=joy=undefined;axis(0,0);if(active)h.cancel()}
 window.addEventListener('blur',reset,opts);document.addEventListener('visibilitychange',()=>{if(document.hidden)reset()},opts);
 window.addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing|| (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable]')))return;
   if(e.code==='Escape')unlock();
   if(!h.enabled()&&e.code!=='Escape')return;
   if(e.code==='Space'&&!locked()&&e.target instanceof HTMLElement&&e.target.closest('button'))return;
   if(/^Digit[1-9]$/.test(e.code)){e.preventDefault();if(!e.repeat)h.selectSlot?.(Number(e.code.slice(-1))-1);return}
   if(shortcuts[e.code]||['KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight'].includes(e.code)){e.preventDefault();if(e.repeat)return;keys.add(e.code);if(shortcuts[e.code])h.action(shortcuts[e.code])}},opts);
 window.addEventListener('keyup',e=>keys.delete(e.code),opts);
 function joystick(e:PointerEvent){const r=stick.getBoundingClientRect();axis((e.clientX-r.left-r.width/2)/(r.width*.37),(r.top+r.height/2-e.clientY)/(r.height*.37))}
 stick.addEventListener('pointerdown',e=>{if(!h.enabled()||joy!==undefined)return;e.preventDefault();joy=e.pointerId;stick.setPointerCapture(joy);joystick(e)},opts);
 stick.addEventListener('pointermove',e=>{if(e.pointerId===joy)joystick(e)},opts);
 stick.addEventListener('lostpointercapture',e=>{if(e.pointerId===joy){joy=undefined;axis(0,0)}},opts);
 function span(){const [a,b]=touches.values();return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0}
 view.addEventListener('contextmenu',e=>e.preventDefault(),opts);
 view.addEventListener('wheel',e=>{if(!h.enabled()||!e.deltaY||e.metaKey||e.altKey)return;e.preventDefault();if(e.ctrlKey)h.zoom(e.deltaY*.01);else h.cycleSlot?.(e.deltaY>0?1:-1)},{...opts,passive:false});
 function press(e:PointerEvent){if(!h.enabled())return; const el=e.currentTarget as HTMLElement;
   if(el===view&&e.pointerType==='mouse'&&e.button===0&&!locked()&&!lockFailed){e.preventDefault();if(!wantLock){wantLock=true;try{view.requestPointerLock()?.catch(rejected)}catch{rejected()}}return}
   if(el===view&&locked()&&e.button===2)return;
   if(el===cast || (e.button===0&&(e.pointerType==='mouse'||h.fishing()))){if(e.button!==0)return;e.preventDefault();if(!locked())el.setPointerCapture(e.pointerId);hold(`p${e.pointerId}`,true);return}
   if(el===view&&(e.pointerType!=='mouse'||e.button===2)){e.preventDefault();el.setPointerCapture(e.pointerId);if(e.pointerType==='mouse')mouse=e.pointerId;else touches.set(e.pointerId,{x:e.clientX,y:e.clientY})}}
 function release(e:PointerEvent){touches.delete(e.pointerId);if(e.pointerId===mouse)mouse=undefined;if(e.type==='pointercancel'&&held.has(`p${e.pointerId}`)){reset();return} hold(`p${e.pointerId}`,false)}
 for(const el of [view,cast]){el.addEventListener('pointerdown',press,opts);for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)el.addEventListener(type,release,opts)}
 view.addEventListener('pointermove',e=>{if(mouse===e.pointerId){if(!locked()&&h.enabled())mouseLook(e);return}const p=touches.get(e.pointerId);if(!p)return;const old=span();touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(touches.size===1)h.look(e.clientX-p.x,e.clientY-p.y);else if(old)h.zoom((old-span())*.035)},opts);
 return {sample(){const x=mx+Number(keys.has('KeyD'))-Number(keys.has('KeyA')),y=my+Number(keys.has('KeyW'))-Number(keys.has('KeyS')),n=Math.max(1,Math.hypot(x,y));return {x:x/n,y:y/n,run:keys.has('ShiftLeft')||keys.has('ShiftRight')||Math.hypot(mx,my)>.94}},reset,dispose(){controller.abort();reset()}};
}
