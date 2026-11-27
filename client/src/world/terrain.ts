import * as T from 'three';
import type { ChunkData } from './chunk';

// Four repeatable, independently patterned grayscale tiles packed into RGBA.
export function landMaterial(){
  const size=64,texels=new Uint8Array(size*size*4);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const noise=Math.sin((i+1)*12.9898+(j+1)*78.233)*43758.5453,grain=noise-Math.floor(noise);
    texels.set([170+grain*50+(i%7===j%6?34:0),176+grain*69,209+19*Math.sin(2*Math.PI*(i+j)/16)+grain*17,(j%16<2||(i+(j<32?0:8))%16<2?140:215)+grain*29],(j*size+i)*4);
  }
  const tiles=new T.DataTexture(texels,size,size);tiles.wrapS=tiles.wrapT=T.RepeatWrapping;tiles.magFilter=T.LinearFilter;tiles.minFilter=T.LinearMipmapLinearFilter;tiles.generateMipmaps=true;tiles.needsUpdate=true;
  const mat=new T.MeshLambertMaterial();
  mat.onBeforeCompile=(shader)=>{
    shader.uniforms.landTiles={value:tiles};
    shader.vertexShader='attribute vec4 blend; varying vec4 vBlend; varying vec2 vWorld;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvBlend=blend;vWorld=position.xz;');
    shader.fragmentShader='uniform sampler2D landTiles; varying vec4 vBlend; varying vec2 vWorld;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      vec4 t = texture2D(landTiles,vWorld*.27)*vBlend;
      diffuseColor.rgb = vec3(.35,.57,.23)*t.r + vec3(.45,.29,.16)*t.g + vec3(.92,.72,.40)*t.b + vec3(.70,.57,.42)*t.a;`);
  };
  mat.addEventListener('dispose',()=>tiles.dispose());return mat;
}
export function terrain(scene:T.Scene,onError?:(e:Error)=>void){
  const material=landMaterial(),worker=new Worker(new URL('./terrain.worker.ts',import.meta.url),{type:'module'});
  worker.onerror=e=>onError?.(new Error(e.message||'地形生成失败'));
  worker.onmessage=({data}:MessageEvent<ChunkData>)=>{
    const g=new T.BufferGeometry();for(const [key,a,n] of [['position',data.position,3],['normal',data.normal,3],['blend',data.blend,4]] as const)g.setAttribute(key,new T.BufferAttribute(a,n));
    g.setIndex(new T.BufferAttribute(data.index,1));scene.add(new T.Mesh(g,material));
  };
  for(const cz of [0,-1,1,2,-2])for(const cx of [0,-1,1,-2])worker.postMessage([cx,cz]);
  return ()=>{worker.terminate();material.dispose();};
}
