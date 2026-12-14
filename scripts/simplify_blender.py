import bpy
import json
import math
import re
import sys
from itertools import product
from pathlib import Path
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
if len(args) not in (3, 4):
    raise SystemExit('Usage: blender -b --python simplify_blender.py -- source.fbx output.fbx report.json [config.json]')
source, output, report = map(Path, args[:3])
if len({p.resolve() for p in (source, output, report)}) != 3:
    raise ValueError('Source, output, and report must be different files')
config = json.loads(Path(args[3]).read_text(encoding='utf-8-sig')) if len(args) == 4 else {}

def names_for(key):
    names = config.get(key, [])
    if not isinstance(names, list) or not all(isinstance(n, str) and n for n in names):
        raise ValueError(f'{key} must list mesh names')
    return set(names)

structure_hint = re.compile(r'门|窗|玻璃|幕墙|洞口|过梁|楼梯|栏杆|墙体|楼板|door|window|glaz|glass|frame|mullion|transom|jamb|sash|sill|lintel|opening|stair|railing|wall|slab|curtain.?wall', re.I)
threshold = 1500
classification = config.get('objects', {})
keep = names_for('keep') | {n for n, spec in classification.items() if spec.get('keepGeometry') is True}
boxes = names_for('boxProxies')
decorative = names_for('decimate')
if boxes & (keep | decorative):
    raise ValueError(f'Cannot box protected or decimate-only meshes: {sorted(boxes & (keep | decorative))}')
if decorative & names_for('keep') or any(classification.get(n, {}).get('kind') not in ('ceiling', 'furniture') for n in decorative):
    raise ValueError('decimate exceptions must be reviewed ceiling decorations or furniture, not protected architecture')

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
if 'FINISHED' not in bpy.ops.import_scene.fbx(filepath=str(source), use_custom_normals=True):
    raise RuntimeError(f'FBX import did not finish: {source}')
bpy.context.view_layer.update()
objects = [o for o in bpy.context.scene.objects if o.type == 'MESH']
missing = (boxes | decorative) - {o.name for o in objects}
if missing:
    raise ValueError(f'Meshes listed for explicit simplification not found: {sorted(missing)}')

def triangles(mesh):
    return sum(len(poly.vertices) - 2 for poly in mesh.polygons)


def bounds(mesh, matrix):
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    for vertex in mesh.vertices:
        for i, x in enumerate(matrix @ vertex.co):
            lo[i] = min(lo[i], x)
            hi[i] = max(hi[i], x)
    return [lo, hi]


def bounds_delta(a, b):
    return max(abs(x - y) for side, other in zip(a, b) for x, y in zip(side, other))


def box_mesh(obj, box):
    lo, hi = box
    if not all(math.isfinite(x) and math.isfinite(y) and x < y for x, y in zip(lo, hi)):
        raise ValueError(f'{obj.name}: box needs nonzero world extents on all axes')
    inverse = obj.matrix_world.inverted()
    vertices = [inverse @ Vector(p) for p in product(*zip(lo, hi))]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    if obj.matrix_world.to_3x3().determinant() < 0:
        faces = [f[::-1] for f in faces]
    mesh = bpy.data.meshes.new(obj.data.name + '-proxy')
    mesh.from_pydata(vertices, [], faces)
    for material in obj.data.materials:
        mesh.materials.append(material)
    mesh.update()
    return mesh


def simplify(obj, before, original_bounds, meters_per_unit):
    mod = obj.modifiers.new('Presentation Decimate', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.use_collapse_triangulate = True
    try:
        for target in (1000, 2500, 6000):
            if target >= before:
                break
            mod.ratio = target / before
            depsgraph = bpy.context.evaluated_depsgraph_get()
            mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph)
            if 0 < triangles(mesh) < before and bounds_delta(bounds(mesh, obj.matrix_world), original_bounds) * meters_per_unit <= .02:
                return mesh
            bpy.data.meshes.remove(mesh)
    finally:
        obj.modifiers.remove(mod)
    return None


meters_per_unit = bpy.context.scene.unit_settings.scale_length
records = []
for obj in objects:
    original = obj.data
    before = triangles(original)
    original_bounds = bounds(original, obj.matrix_world) if original.vertices else None
    action, mesh = 'preserved', None
    spec = classification.get(obj.name, {})
    labels = [obj.name, original.name, spec.get('label', '')] + [slot.name for slot in obj.material_slots]
    parent = obj.parent
    while parent:
        labels.append(parent.name)
        parent = parent.parent
    eligible = (before > threshold and config.get('boxProxyMinTriangles') is not False
                and obj.name not in keep and not any(structure_hint.search(str(s)) for s in labels)
                and (spec.get('kind') == 'furniture' or obj.name in decorative and spec.get('kind') == 'ceiling'))
    if eligible and obj.name in boxes:
        if obj.modifiers or original.shape_keys or not original_bounds:
            raise ValueError(f'{obj.name}: box proxy requires an ordinary static mesh')
        mesh, action = box_mesh(obj, original_bounds), 'box-proxy'
        if bounds_delta(bounds(mesh, obj.matrix_world), original_bounds) * meters_per_unit > .001:
            raise RuntimeError(f'{obj.name}: proxy changed world bounds by more than 1 mm')
    elif eligible and not obj.modifiers and not original.shape_keys:
        mesh = simplify(obj, before, original_bounds, meters_per_unit)
        action = 'decimate' if mesh else 'preserved-bounds'
    if mesh:
        obj.data = mesh
        if original.users == 0:
            bpy.data.meshes.remove(original)
    after = triangles(obj.data)
    delta = bounds_delta(original_bounds, bounds(obj.data, obj.matrix_world)) * meters_per_unit if mesh else 0
    records.append({'name': obj.name, 'beforeTriangles': before, 'afterTriangles': after,
                    'ratio': after / max(before, 1), 'action': action, 'boundsDeltaM': delta})

if 'FINISHED' not in bpy.ops.export_scene.fbx(filepath=str(output), use_selection=False, object_types={'MESH', 'EMPTY'}, add_leaf_bones=False, bake_anim=False, path_mode='AUTO', use_mesh_modifiers=True):
    raise RuntimeError(f'FBX export did not finish: {output}')
summary = {'source': source.name, 'output': output.name,
           'method': 'Only reviewed nonstructural meshes above 1500 triangles are eligible. Protected and unknown meshes remain unchanged.',
           'beforeTriangles': sum(r['beforeTriangles'] for r in records),
           'afterTriangles': sum(r['afterTriangles'] for r in records), 'objects': records}
report.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
print('SIMPLIFY_COMPLETE', summary['beforeTriangles'], summary['afterTriangles'])
