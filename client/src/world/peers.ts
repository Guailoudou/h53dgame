import * as T from 'three';
import type { Appearance, Pose, RemotePlayer } from '@lake/shared/online';
import { CHAT_RADIUS } from '@lake/shared/town';
import { avatar } from './avatar';
import { clamp, floorAt, WALK_SPEED } from './map';

const INTERPOLATION_MS = 100, MODEL_LIMIT = 10;
export const yawDelta = (from: number, to: number) => Math.atan2(Math.sin(to-from),Math.cos(to-from));
type Model = ReturnType<typeof avatar>;
interface Bubble { el: HTMLDivElement; expires: number }
interface Entry {
  player: RemotePlayer;
  label: HTMLDivElement;
  from: Pose;
  to: Pose;
  started: number;
  actionStart: number;
  model?: Model;
}

function sample(entry: Entry, now: number, into: Pose): void {
  const {from,to,started} = entry, t = clamp((now-started)/INTERPOLATION_MS,0,1);
  into.x = from.x+(to.x-from.x)*t;
  into.y = from.y+(to.y-from.y)*t;
  into.z = from.z+(to.z-from.z)*t;
  into.yaw = from.yaw+yawDelta(from.yaw,to.yaw)*t;
}

function dress(model: Model, { species, fur }: Appearance, fishCm = 30) {
  model.appearance(species,fur);
  model.catchFish.scale.setScalar(clamp(fishCm/38,.4,2.2));
}

export function createPeers(scene: T.Scene, parent: HTMLElement) {
  const entries = new Map<string,Entry>(), models: Model[] = [], free: Model[] = [];
  const bubbles = new Map<string, Bubble[]>();
  const group = new T.Group(), projected = new T.Vector3(), rendered: Pose = {x:0,y:0,z:0,yaw:0};
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
  parent.append(overlay);
  scene.add(group);

  function release(entry: Entry) {
    if (!entry.model) return;
    entry.model.root.removeFromParent();
    free.push(entry.model);
    entry.model = undefined;
  }

  function set(list: readonly RemotePlayer[], local: Pose) {
    const keep = new Set(list.map(peer => peer.id)), now = performance.now();
    for (const [id,entry] of entries) {
      if (keep.has(id)) continue;
      release(entry);
      entry.label.remove();
      entries.delete(id);
    }
    for (const peer of list) {
      let entry = entries.get(peer.id);
      const prev = entry?.player;
      if (prev===peer) continue;
      const { pose } = peer;
      if (!entry) {
        const label = document.createElement('div');
        label.style.cssText = 'position:absolute;left:0;top:0;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 6px;border-radius:5px;background:#243e33e6;color:#fff6da;font:600 12px system-ui';
        label.hidden = true;
        overlay.append(label);
        entry = { player:peer, label, from:{...pose}, to:pose, started:now, actionStart:now };
        entries.set(peer.id,entry);
      } else {
        const to = entry.to;
        if (pose.x!==to.x || pose.y!==to.y || pose.z!==to.z || pose.yaw!==to.yaw) {
          sample(entry,now,entry.from);
          if (Math.hypot(pose.x-entry.from.x,pose.y-entry.from.y,pose.z-entry.from.z)>4) Object.assign(entry.from,pose);
          entry.to = pose;
          entry.started = now;
        }
        if (peer.action!==entry.player.action) entry.actionStart = now;
        const { appearance, fishCm } = entry.player;
        if (entry.model && (peer.appearance.species!==appearance.species || peer.appearance.fur!==appearance.fur || peer.fishCm!==fishCm)) {
          dress(entry.model,peer.appearance,peer.fishCm);
        }
        entry.player = peer;
      }
      if (peer.nickname!==prev?.nickname || peer.away!==prev?.away) {
        entry.label.textContent = peer.away ? `${peer.nickname} · 走开了` : peer.nickname;
        entry.label.style.opacity = peer.away ? '.65' : '1';
      }
    }

    const distance = ({to}: Entry) => (to.x-local.x)**2+(to.z-local.z)**2;
    const nearest = new Set([...entries.values()].sort((a,b) => distance(a)-distance(b)).slice(0,MODEL_LIMIT));
    for (const entry of entries.values()) if (!nearest.has(entry)) release(entry);
    for (const entry of nearest) {
      if (entry.model) continue;
      let model = free.pop();
      if (!model) { model = avatar(); models.push(model); }
      dress(model,entry.player.appearance,entry.player.fishCm);
      entry.model = model;
      group.add(model.root);
    }
  }

  function bubble(id: string, text: string, durationMs: number) {
    const row = bubbles.get(id) ?? [];
    const el = document.createElement('div'), chars = [...text];
    el.className = 'town-bubble';
    el.textContent = chars.length > 40 ? `${chars.slice(0, 39).join('')}…` : text;
    el.hidden = true;
    overlay.append(el);
    row.push({ el, expires: performance.now() + durationMs });
    if (row.length > 3) row.shift()?.el.remove();
    bubbles.set(id, row);
  }

  function clearBubbles() {
    for (const row of bubbles.values()) for (const { el } of row) el.remove();
    bubbles.clear();
  }

  function draw(stamp: number, camera: T.Camera, width: number, height: number, local: Pose, localId?: string) {
    if (!entries.size && !bubbles.size) return;
    camera.updateMatrixWorld();
    const candidateBubbles: { row: Bubble[]; x: number; y: number; d2: number }[] = [];
    for (const [id, row] of bubbles) {
      const live = row.filter(({ el, expires }) => {
        el.hidden = true;
        if (expires > stamp) return true;
        el.remove();
        return false;
      });
      if (live.length) bubbles.set(id, live); else bubbles.delete(id);
    }
    for (const entry of entries.values()) {
      const {player,label,model} = entry;
      sample(entry,stamp,rendered);
      const {x,y,z,yaw} = rendered;
      if (model) {
        model.root.position.set(x,y,z);
        model.root.rotation.y = yaw;
        model.animate(player.action,Math.max(0,stamp-entry.actionStart)/1000,player.moving?WALK_SPEED:0,y>floorAt(x,z)+.1,null);
      }
      const heightAboveFeet = player.action==='sit' ? 2 : player.action==='show' || player.appearance.species==='rabbit' ? 2.6 : 2.3;
      projected.set(x,y+heightAboveFeet,z).project(camera);
      label.hidden = projected.z < -1 || projected.z > 1 || Math.abs(projected.x)>1 || Math.abs(projected.y)>1;
      if (!label.hidden) {
        const px = (projected.x+1)*width/2, py = (1-projected.y)*height/2;
        label.style.transform = `translate(${px}px,${py}px) translate(-50%,-100%)`;
        const row = bubbles.get(player.id), d2 = (local.x-x)**2+(local.z-z)**2;
        if (row && d2 <= CHAT_RADIUS**2) candidateBubbles.push({ row, x: px, y: py-24, d2 });
      }
    }
    const own = localId && bubbles.get(localId);
    if (own) {
      projected.set(local.x,local.y+2.65,local.z).project(camera);
      if (projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1)
        candidateBubbles.push({ row: own, x: (projected.x+1)*width/2, y: (1-projected.y)*height/2, d2: 0 });
    }
    let remaining = 10;
    for (const { row, x, y, d2 } of candidateBubbles.sort((a,b) => a.d2-b.d2)) {
      let py = y;
      for (let i=row.length-1; i>=0 && remaining>0; i--, remaining--) {
        const { el, expires } = row[i];
        el.hidden = false;
        el.style.opacity = String(clamp((expires-stamp)/350,0,1));
        el.style.transform = `translate(${x}px,${py}px) translate(-50%,-100%)`;
        py -= el.offsetHeight+4;
      }
      if (!remaining) break;
    }
  }

  function dispose() {
    clearBubbles();
    overlay.remove();
    group.removeFromParent();
    const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>();
    for (const model of models) model.root.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      geometries.add(o.geometry);
      for (const material of Array.isArray(o.material)?o.material:[o.material]) materials.add(material);
    });
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    entries.clear();
    group.clear();
    models.length = free.length = 0;
  }
  return { set, draw, bubble, clearBubbles, dispose };
}
