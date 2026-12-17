#!/usr/bin/env python3
"""Export the Raptor CAD from bisg_isaac to site/model/raptor.glb, one glTF node per part.

    python3 -m venv .venv && .venv/bin/pip install usd-core trimesh numpy cascadio fast_simplification
    .venv/bin/python tools/export_site_model.py --bisg ~/path/to/bisg_isaac --vendor site/model/components <LW20 dir>

Reads docker/sim/assets/vehicles/raptor/raptor_visual.usd (the raw CAD as USD, assembly "Setup") and skips the parts
hidden in Onshape (cad/onshape_hidden.json), except those in SHOW. Rotates it into the body frame (rotate_z_deg 90 in
raptor.yaml) and then into glTF axes (x right, y up, z back, so the front, with the ZED Mini, is -z). The model is
centred on its bounding box. The part groups and explode offsets live in site/viewer.js and match parts by node name,
so check them after a re-export.

--vendor names folders holding the makers' STEP models (cascadio reads them; a GLB of the same name works too). Each
part in SWAP is replaced by the maker's model, fitted to where the assembly has it; each part in ADD, which the
Onshape assembly does not have, is placed on the frame. Either way it comes in one node per body, in the maker's
colours. Bodies denser than DENSE triangles are thinned with fast_simplification, if it is installed.
    ZED_M.usdc              Stereolabs' ZED Mini, MIT licensed (site/model/ZED_M.LICENSE.txt): 14 MB, so not kept here.
                            exts/sl.sensor.camera/data/usd in https://github.com/stereolabs/zed-isaac-sim
    site/model/components   SIYI Camera (the Camera Main Mount v3 with the A8 Mini), Pixracer Pro, Herelink
    LW20_housing.step       LightWare LW20/C housing assembly, "3D CAD files: LW20/C housing assembly" on
                            https://irlock.com/products/lw20-c-100-m-serial-i2c (LW20_housing.zip)
"""
import argparse
import itertools
import json
import os

import numpy as np
import trimesh
from pxr import Usd, UsdGeom, UsdShade

ap = argparse.ArgumentParser()
ap.add_argument("--bisg", required=True, help="path to a bisg_isaac checkout")
ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "site", "model", "raptor.glb"))
ap.add_argument("--vendor", nargs="*", default=[], help="folders with the makers' STEP models in SWAP and ADD")
args = ap.parse_args()

SWAP = {                                   # part name substring -> the maker's model of that part
    "LightwareLW20": "LW20_housing.step",
    "ZEDMSTEP": "ZED_M.usdc",
    "CameraMainMountv3": "SIYI Camera.step",
}
# Parts the Onshape assembly lacks: node name, file, rotation from the file's axes to glTF, centre (x, z) in mm, the
# part they mount to (node name substring) and the gap in mm: positive sits on its top face, negative hangs under it.
ZUP = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)          # file z up -> glTF y up
ADD = [
    ("PixracerPro", "M10064D-PixracerPRO_pub (1).step", ZUP, (0, 0),               # flight controller, under the
     "Component2", -4),                                                           # top plate, mid-frame
    ("HerelinkAirUnit", "Herelink Airunit 1.1 Case.STEP",                          # between the plates on the
     np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]], float), (0, -60), "bottomframe", 2),   # bottom frame, fore and aft
]
# Bodies to leave out, by file: cascadio names unnamed sub-assemblies "=>[...]"; in LW20_housing.step that is the
# circuit board sealed inside the housing, which nobody can see.
INSIDE = {"LW20_housing": "=>"}
# USD meshes to leave out: the board inside the ZED Mini, and its see-through glass, which the viewer would draw solid
# over the lenses.
USD_SKIP = ["interior_board", "glass", "Lens_Glass"]
# Triangles to keep in USD meshes that need more than DENSE. The ZED Mini's body is a thin shell that tears with less.
USD_DENSE = {"case": 60000}
# Component shells are drawn silver, so they stand apart from the black frame: by body name, and only where the body's
# own colour is neutral, so blue lens windows and trim keep theirs. The LW20/C housing really is silver aluminium
# (LightWare's model has it black); the others are a choice for the drawing.
SILVER = (0.78, 0.79, 0.8)
SHELLS = ["SF22 Body", "LW20 Lid", "SIYI A8 - Part-1", "Camera v2", "Herelink Airunit 1.1 Case"]
DENSE = 12000
# Files kept at full detail, in the converter's colours as they are (already linear). Thinning tears the Pixracer's
# board, one body with its pads and holes, into shards.
AS_IS = ["PixracerPRO"]
asset = os.path.join(args.bisg, "docker/sim/assets/vehicles/raptor")
hidden = json.load(open(os.path.join(asset, "cad/onshape_hidden.json")))["exclude"]
SHOW = ["CameraMainMountv3"]  # hidden in Onshape, drawn anyway: the SIYI A8 Mini gimbal camera on its mount
stage = Usd.Stage.Open(os.path.join(asset, "raptor_visual.usd"))
xc = UsdGeom.XformCache()


def find(fname):
    for d in args.vendor:
        for f in (fname, os.path.splitext(fname)[0] + ".glb"):
            if os.path.exists(os.path.join(d, f)):
                return os.path.join(d, f)
    return None


def usd_bodies(path):
    """A USD model as maker_bodies gives one, with each colour followed by the material's metalness and roughness."""
    stage, cache, bodies = Usd.Stage.Open(path), UsdGeom.XformCache(), []
    for q in Usd.PrimRange(stage.GetPseudoRoot(), Usd.TraverseInstanceProxies()):
        if not q.IsA(UsdGeom.Mesh) or q.GetName() in USD_SKIP:
            continue
        m = UsdGeom.Mesh(q)
        w = np.array(cache.GetLocalToWorldTransform(q)).T
        pts = np.array(m.GetPointsAttr().Get(), float) @ w[:3, :3].T + w[:3, 3]
        idx, i, tris = np.array(m.GetFaceVertexIndicesAttr().Get()), 0, []
        for c in m.GetFaceVertexCountsAttr().Get():
            tris += [(idx[i], idx[i + k], idx[i + k + 1]) for k in range(1, c - 1)]
            i += c
        b = trimesh.Trimesh(pts * UsdGeom.GetStageMetersPerUnit(stage), tris)    # merges vertices, so it thins cleanly
        keep = USD_DENSE.get(q.GetName(), DENSE)
        if len(b.faces) > keep:
            b.merge_vertices(digits_vertex=4)                   # weld the seams to 0.1 mm, or thinning opens them
            b.update_faces(b.nondegenerate_faces() & b.unique_faces())
            b = b.simplify_quadric_decimation(face_count=keep, aggression=2)
        mat = UsdShade.MaterialBindingAPI(q).ComputeBoundMaterial()[0]
        sh = next(s for s in map(UsdShade.Shader, Usd.PrimRange(mat.GetPrim())) if s and s.GetInput("diffuse_color_constant"))
        bodies.append((b, np.array([*sh.GetInput("diffuse_color_constant").Get(),                  # already linear
                                    sh.GetInput("metallic_constant").Get(),
                                    sh.GetInput("reflection_roughness_constant").Get()])))
    return bodies


def maker_bodies(path):
    """A maker's model as a list of (mesh in metres, linear colour), one per visible body."""
    if path.endswith((".usd", ".usdc", ".usda")):
        return usd_bodies(path)
    inside = next((v for k, v in INSIDE.items() if k in os.path.basename(path)), None)
    glb = path
    if not path.endswith(".glb"):
        import tempfile
        import cascadio
        glb = os.path.join(tempfile.mkdtemp(), "vendor.glb")
        cascadio.step_to_glb(path, glb, 0.5, 0.8)       # 0.5 mm chord: plenty at this size
    src, bodies = trimesh.load(glb), []
    as_is = any(k in os.path.basename(path) for k in AS_IS)
    for node in src.graph.nodes_geometry:
        T, g = src.graph[node]
        b = src.geometry[g].copy()
        b.apply_transform(T)
        if b.extents.max() > 0.25 or (inside and node.startswith(inside)):   # loose wire harnesses, hidden parts
            continue
        if len(b.faces) > DENSE and not as_is:
            try:
                b = b.simplify_quadric_decimation(face_count=DENSE)
            except Exception:                           # fast_simplification not installed: keep it whole
                pass
        mat = getattr(b.visual, "material", None)
        c = np.array(mat.baseColorFactor[:3]) / 255 if getattr(mat, "baseColorFactor", None) is not None else np.full(3, 0.75)
        if any(k in node for k in SHELLS) and np.ptp(c) < 0.15:
            c = np.array(SILVER)
        bodies.append((b, c if as_is else np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)))   # sRGB -> linear
    return bodies


def fit(name, bodies, ref):
    """Turn and move the maker's model onto ref, the part as the assembly has it."""
    whole = trimesh.util.concatenate([b for b, _ in bodies])

    def nearest(a, b):                                  # for each point of a, the nearest point of b
        idx = np.concatenate([((c[:, None] - b[None]) ** 2).sum(-1).argmin(1) for c in np.array_split(a, 10)])
        return b[idx]

    def place(R, n):                                    # slide the turned model onto the part; mean gap both ways
        p, target = whole.sample(n) @ R.T, ref.sample(n)
        t = ref.bounds.mean(0) - (p.min(0) + p.max(0)) / 2
        for _ in range(15):
            t = t + np.median(nearest(p + t, target) - (p + t), axis=0)
        gap = np.linalg.norm(nearest(p + t, target) - (p + t), axis=1).mean()
        gap += np.linalg.norm(nearest(target, p + t) - target, axis=1).mean()
        return gap, t, R

    turns = [np.diag(s) @ np.eye(3)[list(q)] for q in itertools.permutations(range(3))
             for s in itertools.product((1, -1), repeat=3)]
    turns = [R for R in turns if np.linalg.det(R) > 0]  # the 24 quarter-turn orientations
    rough = sorted((place(R, 500) for R in turns), key=lambda r: r[0])[:3]   # rank them coarsely, refine the best
    gap, t, R = min((place(R, 3000) for _, _, R in rough), key=lambda r: r[0])
    print(f"{name}: maker's model fitted, mean gap {gap * 500:.2f} mm")
    return [(f"{name}_{k}", b.vertices @ R.T + t, b.faces, tuple(c)) for k, (b, c) in enumerate(bodies)]


M = np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], float) @ np.array([[0, -1, 0], [1, 0, 0], [0, 0, 1]], float)

parts = []
with np.errstate(all="ignore"):  # numpy 2 on Apple Accelerate prints spurious matmul warnings
    for ch in stage.GetPrimAtPath("/raptor/Setup").GetChildren():
        name = ch.GetName()
        show = any(s in name for s in SHOW)
        if ch.GetTypeName() != "Xform" or (any(h in name for h in hidden) and not show):
            continue
        swap = next((f for k, f in SWAP.items() if k in name), None)
        split = show and not (swap and find(swap))     # a SHOW part is drawn per mesh, unless it is swapped whole
        V, T, off, col = [], [], 0, (0.75, 0.75, 0.75)
        for q in Usd.PrimRange(ch):
            if q.GetTypeName() != "Mesh":
                continue
            m = UsdGeom.Mesh(q)
            w = np.array(xc.GetLocalToWorldTransform(q)).T
            pts = (w[:3, :3] @ np.array(m.GetPointsAttr().Get(), float).T).T + w[:3, 3]
            idx, i, tris = np.array(m.GetFaceVertexIndicesAttr().Get()), 0, []
            for c in m.GetFaceVertexCountsAttr().Get():
                tris += [(idx[i], idx[i + k], idx[i + k + 1]) for k in range(1, c - 1)]
                i += c
            mat = UsdShade.MaterialBindingAPI(q).ComputeBoundMaterial()[0]
            if mat:
                sh = UsdShade.Shader(mat.GetPrim().GetChild("PreviewSurface"))
                if sh and sh.GetInput("diffuseColor"):
                    col = tuple(sh.GetInput("diffuseColor").Get())
            if split:
                parts.append((f"{name}_{len([p for p in parts if p[0].startswith(name)])}",
                              (M @ pts.T).T, np.array(tris), col))
                continue
            V.append(pts)
            T.append(np.array(tris) + off)
            off += len(pts)
        if V:
            parts.append((name, (M @ np.vstack(V).T).T, np.vstack(T), col))
    allp = np.vstack([p[1] for p in parts])
    centre = (allp.min(0) + allp.max(0)) / 2
    out = []
    for name, v, t, col in parts:
        swap = next((f for k, f in SWAP.items() if k in name), None)
        path = swap and find(swap)
        if path:
            out += fit(name, maker_bodies(path), trimesh.Trimesh(v - centre, t, process=False))
        else:
            if swap and args.vendor:
                print(f"{name}: {swap} not found, keeping the assembly's part")
            out.append((name, v - centre, t, col))
    for name, fname, R, (x, z), base, lift in ADD:
        path = find(fname)
        if not path:
            print(f"{name}: {fname} not found, left out") if args.vendor else None
            continue
        bodies = [(b.vertices @ R.T, b.faces, c) for b, c in maker_bodies(path)]
        allv = np.vstack([v for v, _, _ in bodies])
        mid = (allv.min(0) + allv.max(0)) / 2
        ys = np.concatenate([v[:, 1] for n, v, _, _ in out if base in n])
        y = ys.max() + lift / 1000 - allv[:, 1].min() if lift > 0 else ys.min() + lift / 1000 - allv[:, 1].max()
        t = np.array([x / 1000 - mid[0], y, z / 1000 - mid[2]])
        out += [(f"{name}_{k}", v + t, f, tuple(c)) for k, (v, f, c) in enumerate(bodies)]
        print(f"{name}: added, {np.round((allv.max(0) - allv.min(0)) * 1000, 1)} mm")
    scene = trimesh.Scene()
    for name, v, t, col in out:
        mesh = trimesh.Trimesh(v, t, process=False)
        metal, rough = col[3:] or (0.1, 0.55)
        mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            name="m_%02x%02x%02x" % tuple(int(c * 255) for c in col[:3]), baseColorFactor=[*col[:3], 1],
            metallicFactor=metal, roughnessFactor=rough, doubleSided=True))
        scene.add_geometry(mesh, node_name=name, geom_name=name)
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
scene.export(args.out)
print(f"{len(out)} parts -> {args.out} ({os.path.getsize(args.out) / 1e6:.1f} MB)")
