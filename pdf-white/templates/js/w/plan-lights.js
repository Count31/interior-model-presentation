// An explicit lamp must belong to a documented room and this storey.
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const inside = (p, loop) => loop.reduce((hit, [x, z], i) => {
  const [a, b] = loop[(i + 1) % loop.length];
  return (z > p[1]) !== (b > p[1]) && p[0] < x + (a - x) * (p[1] - z) / (b - z) ? !hit : hit;
}, false);
const inLoops = (p, loops) => (loops ?? []).reduce((hit, loop) => inside(p, loop) ? !hit : hit, false);
const nearSegment = ([x, z], [ax, az, bx, bz]) => {
  const dx = bx - ax, dz = bz - az, length2 = dx*dx + dz*dz;
  if (!length2) return false;
  const t = Math.max(0, Math.min(1, ((x-ax)*dx + (z-az)*dz)/length2));
  return Math.hypot(x-ax-t*dx, z-az-t*dz) < 0.02;
};

export function planLights(floor, level, id) {
  const lights = floor.lights ?? [];
  if (!Array.isArray(lights)) throw new Error(`${id}: lights 必须是数组`);
  for (const [i, lamp] of lights.entries()) {
    const { position, room, source, evidence, range, intensity, channel = 'pool' } = lamp ?? {};
    const label = `${id}: lights[${i}]`;
    if (!['plan', 'inferred'].includes(source) || typeof evidence !== 'string' || !evidence.trim()) {
      throw new Error(`${label} 须注明来源和具体平面图依据`);
    }
    if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite) || position[1] < level.floor || position[1] > level.ceil ||
        !Number.isFinite(range) || range <= 0.15 || !Number.isFinite(intensity) || intensity <= 0 || intensity > 4 || !['fill', 'pool', 'wash'].includes(channel)) {
      throw new Error(`${label} 的坐标、楼层标高或光照参数无效`);
    }
    const p = [position[0], position[2]];
    const glazing = [...(floor.glass ?? []), ...(floor.glassPartitions ?? []), ...(floor.windows ?? []).map(w => [...w.a, ...w.b])];
    if (!Array.isArray(room) || room.length < 3 || !room.every(point) || !inside(p, room) ||
        !inLoops(p,floor.slab) || !inLoops(p, floor.inner) || inLoops(p, floor.walls) || glazing.some(line => nearSegment(p, line))) {
      throw new Error(`${label} 须落在对应房间内，避开墙体和开洞`);
    }
  }
  return lights;
}

export function lightRoomContains(room, x, z) {
  return inside([x, z], room);
}
