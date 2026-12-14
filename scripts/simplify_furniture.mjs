import { Box3, BoxGeometry, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

export const SIMPLIFY_THRESHOLD = 1500;
export const MAX_FURNITURE_TRIANGLES = 100;
export const structureHint = /门|窗|玻璃|幕墙|洞口|过梁|楼梯|栏杆|墙体|楼板|door|window|glaz|glass|frame|mullion|transom|jamb|sash|sill|lintel|opening|stair|railing|wall|slab|curtain.?wall/i;

export async function prepareFurnitureSimplifier() {
  if (!MeshoptSimplifier.supported) throw new Error('Furniture simplification requires Node.js with WebAssembly');
  await MeshoptSimplifier.ready;
}

export function simplifyFurniture(source, transform, name) {
  if ((source.index?.count ?? source.attributes.position.count)/3 <= SIMPLIFY_THRESHOLD || structureHint.test(name)) return null;
  // Weld positions without material/UV seams so rounded profiles remain connected.
  const working = new BufferGeometry();
  working.setAttribute('position', source.getAttribute('position').clone());
  if (source.index) working.setIndex(source.index.clone());
  working.applyMatrix4(transform);
  const welded = mergeVertices(working, 1e-6);
  const positions = welded.getAttribute('position').array;
  const indices = Uint32Array.from(welded.index.array);
  const target = MAX_FURNITURE_TRIANGLES * 3;
  const locks = new Uint8Array(positions.length / 3);
  for (let axis = 0; axis < 3; axis++) {
    let min = axis, max = axis;
    for (let i = axis + 3; i < positions.length; i += 3) {
      if (positions[i] < positions[min]) min = i;
      if (positions[i] > positions[max]) max = i;
    }
    locks[(min - axis) / 3] = locks[(max - axis) / 3] = 1;
  }
  const original = new Box3().setFromBufferAttribute(welded.getAttribute('position'));
  const point = new Vector3();
  function usable(mesh) {
    if (!mesh.length || mesh.length > target) return false;
    const bounds = new Box3();
    for (const i of mesh) bounds.expandByPoint(point.fromArray(positions, i * 3));
    return ['x', 'y', 'z'].every(axis => Math.abs(bounds.min[axis] - original.min[axis]) <= .025 &&
      Math.abs(bounds.max[axis] - original.max[axis]) <= .025);
  }
  const collapse = flags => MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, new Float32Array(0), 0, [], locks, target, 1, flags)[0];
  let reduced = collapse(['Permissive', 'PreserveFolds']);
  if (!usable(reduced)) {
    const bordered = collapse(['Permissive', 'PreserveFolds', 'LockBorder']);
    if (usable(bordered)) reduced = bordered;
  }
  // Never trade the footprint or a locked boundary for a face budget.
  if (!usable(reduced)) return null;
  const [remap, count] = MeshoptSimplifier.compactMesh(reduced);
  const output = new Float32Array(count * 3);
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] < count) output.set(positions.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  }
  const result = new BufferGeometry();
  result.setAttribute('position', new Float32BufferAttribute(output, 3));
  result.setIndex(Array.from(reduced));
  result.computeVertexNormals();
  return result;
}

export function measureFurnitureBounds(geometry, transform) {
  const local = new Box3(), world = new Box3();
  const point = new Vector3(), position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    local.expandByPoint(point);
    world.expandByPoint(point.applyMatrix4(transform));
  }
  if (![...world.min.toArray(), ...world.max.toArray()].every(Number.isFinite)) {
    throw new Error('Box proxy needs finite source bounds');
  }
  return { local, world };
}

export function makeFurnitureBox({ local, world }, transform) {
  const localSize = local.getSize(new Vector3());
  const fitted = local.clone().applyMatrix4(transform);
  // Retain original orientation if the local box fits the measured footprint.
  const useLocal = localSize.toArray().every(n => n > 0) &&
    fitted.min.distanceTo(world.min) <= .02 && fitted.max.distanceTo(world.max) <= .02;
  const bounds = useLocal ? local : world;
  const size = useLocal ? localSize.toArray() : world.getSize(new Vector3()).toArray().map(n => Math.max(n, .002));
  const box = new BoxGeometry(...size).translate(...bounds.getCenter(new Vector3()).toArray());
  if (useLocal) {
    box.applyMatrix4(transform);
    if (transform.determinant() < 0) {
      const indices = box.index.array;
      for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
  }
  return box;
}
