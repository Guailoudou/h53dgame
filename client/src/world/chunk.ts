import { CHUNK, LIMIT, MAP_VERSION, clamp, heightByte, pathDist, shore } from './map';

const mix = (a: number[], b: number[], t: number) => a.map((v,i) => v+(b[i]-v)*t);
const GRASS_LO = [.42,.66,.29], GRASS_HI = [.62,.80,.36], MEADOW = [.72,.82,.42], FOREST = [.30,.52,.30], SAND = [.95,.85,.60], WETSAND = [.80,.70,.50], BED = [.46,.60,.52], PATH = [.86,.74,.54], ROCK = [.62,.64,.62], FAR = [.56,.70,.58];
/** 每个顶点直接算出风格化颜色（草地按高度和噪声渐变、岸边沙带、小路、陡坡岩面），不用贴图。 */
export function buildChunk(cx: number, cz: number) {
  const n = CHUNK+1, height = new Uint8Array(n*n), surface = new Uint8Array(CHUNK*CHUNK), wet = new Uint8Array(CHUNK*CHUNK);
  const position = new Float32Array(n*n*3), normal = new Float32Array(n*n*3), color = new Float32Array(n*n*3), index = new Uint16Array(CHUNK*CHUNK*6);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j*n+i, x = cx*CHUNK+i, z = cz*CHUNK+j, d = shore(x,z), h = heightByte(x,z);
    height[k] = h; position.set([x,(h-32)/8,z],k*3);
    const dx = (heightByte(x-1,z)-heightByte(x+1,z))/16, dz = (heightByte(x,z-1)-heightByte(x,z+1))/16, len = Math.hypot(dx,1,dz);
    normal.set([dx/len,1/len,dz/len],k*3);
    const noise = .5+.25*Math.sin(x*.21+Math.cos(z*.17)*2)+.25*Math.sin(z*.13-x*.07), y = (h-32)/8;
    let c = mix(GRASS_LO, GRASS_HI, clamp(noise*.7+y*.08,0,1));
    c = mix(c, MEADOW, clamp((noise-.72)*3,0,.6));
    c = mix(c, FOREST, clamp((Math.hypot(x+48,z+20)<30||Math.hypot(x+56,z-70)<22||z<-36 ? .55 : 0)*(1-noise*.4),0,1));
    const slope = 1-1/len; c = mix(c, ROCK, clamp((slope-.18)*4,0,.85));
    const path = clamp(2.4-pathDist(x,z),0,1)*clamp(d-.4,0,1); c = mix(c, PATH, path*.92);
    const sand = clamp((3.4-d)/2.2,0,1); c = mix(c, d < .6 ? WETSAND : SAND, sand);
    if (d < -1) c = mix(c, BED, clamp((-d-1)/3,0,1));
    const outside = Math.max(Math.abs(x)-LIMIT.x, LIMIT.north-z, z-LIMIT.south); if (outside > 0) c = mix(c, FAR, clamp(outside/24,0,.7));
    color.set(c, k*3);
    if (i < CHUNK && j < CHUNK) { const s = j*CHUNK+i; index.set([k,k+n,k+1,k+1,k+n,k+n+1],6*s); surface[s] = sand > .5 ? 2 : path > .5 ? 3 : 0; wet[s] = d < 0 ? 1 : 0; }
  }
  return {version:MAP_VERSION,cx,cz,height,surface,wet,position,normal,color,index};
}
export type ChunkData = ReturnType<typeof buildChunk>;
