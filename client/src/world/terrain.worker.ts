import { buildChunk } from './chunk';
self.onmessage=({data}:{data:[number,number]})=>{
  const chunk=buildChunk(...data);
  postMessage(chunk,{transfer:[chunk.position.buffer,chunk.normal.buffer,chunk.color.buffer,chunk.index.buffer,chunk.height.buffer,chunk.surface.buffer,chunk.wet.buffer]});
};
