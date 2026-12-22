"""
Hero engine parts for ApexCAD, modelled procedurally in Blender and exported to public/models/parts.json
(embedded glTF: plain JSON, because the artifact host serves .json but not .glb).

Run (headless, never touches an open .blend):
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools/blender/build_parts.py

Units: 1.0 = one cylinder bore (the app scales by the engine's bore). Each part is modelled about +Z (shaft axis),
then turned so it lands on three.js +Z after glTF's Z-up → Y-up conversion. Material names (Turbine, Compressor,
Steel, Rubber, Alloy, Filter) are keys the app uses to swap in its own materials, so X-ray / wireframe still work.
"""
import math
import os
import bmesh
import bpy
from mathutils import Matrix, Vector

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'models', 'parts.glb')
TAU = math.tau

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, rgb, metal, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    return m


MAT = {
    'Turbine': material('Turbine', (0.33, 0.2, 0.13), 0.7, 0.55),
    'Compressor': material('Compressor', (0.72, 0.72, 0.7), 0.85, 0.35),
    'Steel': material('Steel', (0.78, 0.78, 0.78), 0.95, 0.25),
    'Rubber': material('Rubber', (0.03, 0.03, 0.03), 0.0, 0.7),
    'Alloy': material('Alloy', (0.7, 0.71, 0.69), 0.85, 0.4),
    'Filter': material('Filter', (0.6, 0.08, 0.08), 0.0, 0.8),
}


def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    for m in mats:
        o.data.materials.append(MAT[m])
    return o


def ring_strip(bm, rings, closed_u=True, mat=0):
    """Skin a list of vertex rings (each the same length) into quads."""
    vs = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(rings[0])
    for a, b in zip(vs, vs[1:]):
        for i in range(n if closed_u else n - 1):
            j = (i + 1) % n
            f = bm.faces.new((a[i], a[j], b[j], b[i]))
            f.material_index = mat
    return vs


def cap(bm, ring_verts, mat=0):
    f = bm.faces.new(ring_verts)
    f.material_index = mat
    return f


def lathe(bm, profile, seg=48, mat=0, cap_ends=False):
    """Revolve [(r, z)] about Z."""
    rings = [[Vector((r * math.cos(TAU * i / seg), r * math.sin(TAU * i / seg), z)) for i in range(seg)] for r, z in profile]
    vs = ring_strip(bm, rings, mat=mat)
    if cap_ends:
        cap(bm, list(reversed(vs[0])), mat)
        cap(bm, vs[-1], mat)
    return vs


def volute(bm, z, r0, r1, t0, t1, sweep=0.93, seg=72, tube=16, mat=0, outlet=None, start=0.0):
    """Snail scroll about Z: centreline radius grows r0→r1 and tube radius t0→t1 over `sweep` of a turn.
    `outlet` = (length, mat): a tangential exit pipe continuing from the large end."""
    rings = []
    for k in range(seg + 1):
        u = k / seg
        a = start + TAU * sweep * u
        rc, rt = r0 + (r1 - r0) * u, t0 + (t1 - t0) * u
        c = Vector((rc * math.cos(a), rc * math.sin(a), z))
        radial, up = Vector((math.cos(a), math.sin(a), 0)), Vector((0, 0, 1))
        rings.append([c + radial * (rt * math.cos(TAU * j / tube)) + up * (rt * math.sin(TAU * j / tube)) for j in range(tube)])
    if outlet:
        length, _ = outlet
        a = start + TAU * sweep
        tangent = Vector((-math.sin(a), math.cos(a), 0))
        last = rings[-1]
        rings.append([p + tangent * length for p in last])
    vs = ring_strip(bm, rings, mat=mat)
    cap(bm, list(reversed(vs[0])), mat)
    return vs


def smooth(o, angle=0.55, bevel=0.0):
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width, b.segments, b.limit_method = bevel, 2, 'ANGLE'
    o.data.shade_smooth()
    w = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
    w.keep_sharp = True
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=angle)
    except Exception:
        pass
    o.select_set(False)


# ---------------- turbocharger body (turbine scroll at z=0, compressor +z) ----------------
bm = bmesh.new()
# turbine volute (cast iron), exit tube at its centre pointing −z (downpipe flange)
volute(bm, 0.0, 0.26, 0.34, 0.09, 0.19, mat=0)
lathe(bm, [(0.2, -0.24), (0.21, -0.22), (0.21, -0.05), (0.17, 0.0)], mat=0)
lathe(bm, [(0.25, -0.26), (0.25, -0.22), (0.2, -0.22)], mat=0)           # downpipe flange
# centre housing (bearing section) with cooling fins
lathe(bm, [(0.2, 0.06), (0.14, 0.08), (0.13, 0.12), (0.15, 0.14), (0.13, 0.16), (0.15, 0.18), (0.13, 0.2), (0.14, 0.24), (0.22, 0.27)], mat=2)
# compressor volute (cast aluminium) with tangential outlet heading +y, inlet bell heading +z
# start angle chosen so the outlet pipe ends near (0, 0.36, 0.36), where the app's charge pipe begins
volute(bm, 0.36, 0.25, 0.33, 0.08, 0.16, mat=1, outlet=(0.24, 1), start=math.radians(54) - TAU * 0.93)
lathe(bm, [(0.3, 0.28), (0.34, 0.33), (0.3, 0.44), (0.22, 0.48), (0.2, 0.56), (0.215, 0.64), (0.235, 0.66), (0.235, 0.69), (0.2, 0.69)], mat=1)
t = new_obj('turbo', bm, ['Turbine', 'Compressor', 'Steel'])
smooth(t)
# actuator as its own child-less part joined in: a short can beside the compressor
bm = bmesh.new()
can = lathe(bm, [(0.0, -0.08), (0.09, -0.08), (0.1, -0.06), (0.1, 0.06), (0.09, 0.08), (0.0, 0.08)], seg=32, mat=0)
bmesh.ops.translate(bm, verts=bm.verts[:], vec=Vector((0.36, -0.32, 0.36)))
act = new_obj('turbo_actuator', bm, ['Compressor'])
smooth(act)
for o in (t, act):
    o.select_set(True)
bpy.context.view_layer.objects.active = t
bpy.ops.object.join()
t.select_set(False)

# ---------------- compressor wheel (spins; origin on the shaft at the wheel's nose plane) ----------------
bm = bmesh.new()
lathe(bm, [(0.0, 0.08), (0.035, 0.08), (0.05, 0.04), (0.08, -0.04), (0.155, -0.1), (0.16, -0.12), (0.0, -0.12)], seg=40, mat=0)
BL, ST = 11, 14
for b in range(BL):
    a0 = TAU * b / BL
    rings = []
    for k in range(ST + 1):
        u = k / ST                               # 0 = inducer (nose), 1 = exducer (back)
        z = 0.07 - 0.17 * u
        r_hub = 0.035 + 0.12 * u * u
        r_tip = 0.12 + 0.05 * u
        sw = 0.85 * (1 - u) ** 1.6               # blade wrap: curls at the inducer, radial at the exducer
        rings.append([Vector((r * math.cos(a0 + sw), r * math.sin(a0 + sw), z)) for r in (r_hub, r_tip)])
    vs = [[bm.verts.new(p) for p in ring] for ring in rings]
    for a, c in zip(vs, vs[1:]):
        bm.faces.new((a[0], a[1], c[1], c[0]))
w = new_obj('turbo_wheel', bm, ['Steel'])
sol = w.modifiers.new('thick', 'SOLIDIFY')
sol.thickness = 0.012
sol.offset = 0
smooth(w, 0.9)

# ---------------- alternator (axis +z, pulley at z = 0 facing −z) ----------------
bm = bmesh.new()
lathe(bm, [(0.0, -0.06), (0.11, -0.06), (0.12, -0.04), (0.1, -0.02), (0.12, 0.0), (0.1, 0.02), (0.12, 0.04), (0.11, 0.06), (0.06, 0.07), (0.06, 0.1)], seg=36, mat=1)
lathe(bm, [(0.06, 0.1), (0.36, 0.1), (0.4, 0.14), (0.4, 0.42), (0.38, 0.46), (0.36, 0.62), (0.3, 0.66), (0.0, 0.66)], seg=56, mat=0)
fins = 22
for i in range(fins):                              # cooling ribs around the rear case
    a = TAU * i / fins
    d = Vector((math.cos(a), math.sin(a), 0))
    s = bmesh.ops.create_cube(bm, size=1)['verts']
    bmesh.ops.scale(bm, vec=Vector((0.05, 0.022, 0.24)), verts=s)
    bmesh.ops.rotate(bm, verts=s, cent=Vector(), matrix=Matrix.Rotation(a, 3, 'Z'))
    bmesh.ops.translate(bm, verts=s, vec=d * 0.405 + Vector((0, 0, 0.3)))
for i in range(12):                                # front fan blades behind the pulley
    a = TAU * i / 12
    s = bmesh.ops.create_cube(bm, size=1)['verts']
    bmesh.ops.scale(bm, vec=Vector((0.2, 0.012, 0.05)), verts=s)
    bmesh.ops.rotate(bm, verts=s, cent=Vector(), matrix=Matrix.Rotation(0.5, 3, 'X') @ Matrix.Identity(3))
    bmesh.ops.rotate(bm, verts=s, cent=Vector(), matrix=Matrix.Rotation(a, 3, 'Z'))
    bmesh.ops.translate(bm, verts=s, vec=Vector((math.cos(a), math.sin(a), 0)) * 0.22 + Vector((0, 0, 0.085)))
alt = new_obj('alternator', bm, ['Alloy', 'Steel'])
smooth(alt, 0.6)

# ---------------- crank damper / multi-rib pulley (axis +z, centred) ----------------
bm = bmesh.new()
prof = [(0.0, -0.13), (0.15, -0.13), (0.17, -0.12), (0.2, -0.1)]
grooves = 6
for g in range(grooves * 2 + 1):                    # poly-V ribs across the belt face
    z = -0.1 + 0.15 * g / (grooves * 2)
    prof.append((0.5 if g % 2 == 0 else 0.475, z))
prof += [(0.5, 0.07), (0.46, 0.09), (0.44, 0.1), (0.42, 0.13), (0.12, 0.13), (0.1, 0.1), (0.0, 0.1)]
lathe(bm, [(r, z) for r, z in prof], seg=72, mat=0)
d = new_obj('damper', bm, ['Steel'])
smooth(d, 0.4)

# ---------------- pleated cone air filter (flange at z = 0, dome toward +z, length 0.55) ----------------
bm = bmesh.new()
PL, SEG, RINGS = 30, 180, 12
rings = []
for k in range(RINGS + 1):
    u = k / RINGS
    z = 0.06 + 0.42 * u
    base = 0.2 + 0.15 * u
    rings.append([Vector(((base * (1 + 0.07 * abs(math.sin(PL * TAU * i / SEG / 2)))) * math.cos(TAU * i / SEG),
                          (base * (1 + 0.07 * abs(math.sin(PL * TAU * i / SEG / 2)))) * math.sin(TAU * i / SEG), z)) for i in range(SEG)])
ring_strip(bm, rings, mat=0)
lathe(bm, [(0.19, 0.0), (0.21, 0.0), (0.21, 0.06), (0.19, 0.06)], seg=48, mat=1)                    # rubber flange
lathe(bm, [(0.0, 0.55), (0.3, 0.55), (0.37, 0.52), (0.38, 0.48), (0.36, 0.47), (0.0, 0.47)], seg=64, mat=1)  # end cap
f = new_obj('filter', bm, ['Filter', 'Rubber'])
smooth(f, 0.5)

# ---------------- orient for glTF (+Z design axis → three.js +Z) and export ----------------
parts = [o for o in scene.objects if o.type == 'MESH']
for o in parts:
    o.matrix_world = Matrix.Rotation(math.pi / 2, 4, 'X') @ o.matrix_world
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', use_selection=True, export_apply=True,
                          export_yup=True, export_normals=True, export_texcoords=False, export_materials='EXPORT')
stats = {o.name: len(o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.polygons) for o in parts}
# GLB → embedded glTF JSON (Blender 5 no longer exports the embedded variant): JSON chunk + base64 data URI
import base64, json, struct
with open(os.path.abspath(OUT), 'rb') as fh:
    data = fh.read()
jlen = struct.unpack_from('<I', data, 12)[0]
doc = json.loads(data[20:20 + jlen])
blen = struct.unpack_from('<I', data, 20 + jlen)[0]
doc['buffers'][0]['uri'] = 'data:application/octet-stream;base64,' + base64.b64encode(data[28 + jlen:28 + jlen + blen]).decode()
final = os.path.abspath(OUT)[:-len('.glb')] + '.json'
with open(final, 'w') as fh:
    json.dump(doc, fh, separators=(',', ':'))
os.remove(os.path.abspath(OUT))
print('PARTS', stats, os.path.getsize(final))
