import { CHUNK, MAP_VERSION, clamp, heightByte, shore } from './map';

export function buildChunk(cx:number,cz:number){
  const n=CHUNK+1, height=new Uint8Array(n*n), surface=new Uint8Array(CHUNK*CHUNK), wet=new Uint8Array(CHUNK*CHUNK);
  const position=new Float32Array(n*n*3), normal=new Float32Array(n*n*3), blend=new Float32Array(n*n*4), index=new Uint16Array(CHUNK*CHUNK*6);
  for(let j=0;j<n;j++) for(let i=0;i<n;i++){
    const k=j*n+i,x=cx*CHUNK+i,z=cz*CHUNK+j,d=shore(x,z),h=heightByte(x,z);
    height[k]=h; position.set([x,(h-32)/8,z],k*3);
    const dx=(heightByte(x-1,z)-heightByte(x+1,z))/16,dz=(heightByte(x,z-1)-heightByte(x,z+1))/16,len=Math.hypot(dx,1,dz);
    normal.set([dx/len,1/len,dz/len],k*3);
    const sand=clamp((3.5-d)/2,0,1), path=(1-sand)*clamp(2.7-Math.min(Math.abs(x),Math.abs(z+2)),0,1), dirt=(1-path-sand)*clamp(.3+.3*Math.sin(x*.32+Math.cos(z*.39)),0,1);
    const weights=[1-sand-path-dirt,dirt,sand,path]; blend.set(weights,k*4);
    if(i<CHUNK&&j<CHUNK){const c=j*CHUNK+i;index.set([k,k+n,k+1,k+1,k+n,k+n+1],6*c);surface[c]=weights.indexOf(Math.max(...weights));wet[c]=d<0?1:0;}
  }
  return {version:MAP_VERSION,cx,cz,height,surface,wet,position,normal,blend,index};
}
export type ChunkData=ReturnType<typeof buildChunk>;
