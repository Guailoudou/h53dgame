import * as T from 'three';
import type { ChunkData } from './chunk';

/** 地形用顶点色 + 软光照；按区块距离由近到远生成。 */
export function landMaterial(){
  const mat=new T.MeshLambertMaterial({vertexColors:true});
  mat.onBeforeCompile=(shader)=>{
    // 卡通分层：把漫反射压成柔和的两三档，阴面偏青。
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`outgoingLight=mix(outgoingLight,outgoingLight*vec3(.86,.94,1.02),.35);
      #include <opaque_fragment>`);
  };
  return mat;
}
export function terrain(scene:T.Scene,onError?:(e:Error)=>void){
  const material=landMaterial(),worker=new Worker(new URL('./terrain.worker.ts',import.meta.url),{type:'module'});
  worker.onerror=e=>onError?.(new Error(e.message||'地形生成失败'));
  worker.onmessage=({data}:MessageEvent<ChunkData>)=>{
    const g=new T.BufferGeometry();for(const [key,a,n] of [['position',data.position,3],['normal',data.normal,3],['color',data.color,3]] as const)g.setAttribute(key,new T.BufferAttribute(a,n));
    g.setIndex(new T.BufferAttribute(data.index,1));g.computeBoundingSphere();scene.add(new T.Mesh(g,material));
  };
  const list:[number,number][]=[];for(let cz=-3;cz<=3;cz++)for(let cx=-4;cx<=3;cx++)list.push([cx,cz]);
  list.sort((a,b)=>Math.hypot(a[0]+.5,a[1]-.3)-Math.hypot(b[0]+.5,b[1]-.3));for(const c of list)worker.postMessage(c);
  return ()=>{worker.terminate();material.dispose();};
}
