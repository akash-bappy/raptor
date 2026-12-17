#!/usr/bin/env python3
"""Export the Raptor CAD from bisg_isaac to site/model/raptor.glb, one glTF node per part.

    python3 -m venv .venv && .venv/bin/pip install usd-core trimesh numpy cascadio fast_simplification embreex pillow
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
    A8 mini 3D File 2022-11-3.stp
                            SIYI's A8 Mini: no stated licence, so not kept here. "A8 mini 3D Model" in SIYI's folder,
                            https://drive.google.com/drive/folders/1aSulEJW6OYt8UTtW0osgL20lkXcMuGxp
    site/model/components   Pixracer Pro, Herelink
    LW20_housing.step       LightWare LW20/C housing assembly, "3D CAD files: LW20/C housing assembly" on
                            https://irlock.com/products/lw20-c-100-m-serial-i2c (LW20_housing.zip)
"""
import argparse
import itertools
import json
import os
import re

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont
from pxr import Usd, UsdGeom, UsdShade

ap = argparse.ArgumentParser()
ap.add_argument("--bisg", required=True, help="path to a bisg_isaac checkout")
ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "site", "model", "raptor.glb"))
ap.add_argument("--vendor", nargs="*", default=[], help="folders with the makers' STEP models in SWAP and ADD")
args = ap.parse_args()

SWAP = {                                   # part name substring -> the maker's model of that part
    "LightwareLW20": "LW20_housing.step",
    "ZEDMSTEP": "ZED_M.usdc",
    "CameraMainMountv3": "A8 mini 3D File 2022-11-3.stp",
}
# Parts the Onshape assembly lacks: node name, file, rotation from the file's axes to glTF, centre (x, z) in mm, the
# part they mount to (node name substring) and the gap in mm: positive sits on its top face, negative hangs under it.
ZUP = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)          # file z up -> glTF y up
ADD = [
    ("PixracerPro", "M10064D-PixracerPRO_pub (1).step", ZUP, (0, 0),               # flight controller, standing on the
     "bottomframe", 0.01),                                                        # bottom plate, mid-frame
    ("HerelinkAirUnit", "Herelink Airunit 1.1 Case.STEP",                          # between the plates on the
     np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]], float), (0, -60), "bottomframe", 2),   # bottom frame, fore and aft
]
# Bodies to leave out, by file: cascadio names unnamed sub-assemblies "=>[...]"; in LW20_housing.step that is the
# circuit board sealed inside the housing, which nobody can see.
INSIDE = {"LW20_housing": "=>"}
# USD meshes to leave out: the ZED Mini's flat cover glass, which the viewer would draw solid over the lenses.
USD_SKIP = ["glass"]
# Triangles to keep in USD meshes that need more than DENSE. The ZED Mini's body is a thin shell that tears with less.
USD_DENSE = {"case": 60000}
# Component shells are drawn silver, so they stand apart from the black frame: by body name, and only where the body's
# own colour is neutral, so blue lens windows and trim keep theirs. The LW20/C housing really is silver aluminium
# (LightWare's model has it black); the others are a choice for the drawing.
SILVER = (0.78, 0.79, 0.8)
SHELLS = ["SF22 Body", "LW20 Lid", "Herelink Airunit 1.1 Case"]
DENSE = 12000
# Files kept at full detail, in the converter's colours as they are (already linear). Thinning tears the Pixracer's
# board, one body with its pads and holes, into shards. Both are then repainted, by paint_pixracer and paint_a8.
AS_IS = ["PixracerPRO", "A8 mini"]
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
    return visible_only(bodies)


def visible_only(bodies, views=96, step=0.0002):
    """Drop the faces nobody can see: the inside of a shell shows through when the part fades or turns to an x-ray.
    A face stays if a ray from outside reaches it first, from any of views directions all round, or it touches one that
    does (needs embreex)."""
    whole = trimesh.util.concatenate([b for b, _ in bodies])
    centre, radius = whole.bounds.mean(0), np.linalg.norm(whole.extents) / 2
    gu, gv = (g.ravel() for g in np.meshgrid(*[np.arange(-radius, radius, step)] * 2))
    seen = np.zeros(len(whole.faces), bool)
    for k in range(views):                                      # directions on a Fibonacci sphere
        z, a = 1 - 2 * (k + 0.5) / views, k * np.pi * (3 - 5 ** 0.5)
        d = np.array([np.sqrt(1 - z * z) * np.cos(a), np.sqrt(1 - z * z) * np.sin(a), z])
        u = np.cross(d, [0, 0, 1] if abs(z) < 0.9 else [1, 0, 0])
        u /= np.linalg.norm(u)
        origins = centre - 2 * radius * d + gu[:, None] * u + gv[:, None] * np.cross(d, u)
        hit = whole.ray.intersects_first(origins, np.broadcast_to(d, origins.shape))
        seen[hit[hit >= 0]] = True
    out, start = [], 0
    for b, c in bodies:
        mine = seen[start:start + len(b.faces)]
        start += len(b.faces)
        near = np.zeros(len(b.vertices), bool)
        near[b.faces[mine]] = True
        keep = near[b.faces].any(1)
        if keep.any():
            part = trimesh.Trimesh(b.vertices, b.faces[keep], process=False)
            part.remove_unreferenced_vertices()
            out.append((part, c))
    return out


# The A8 Mini's front glass in SIYI's CAD: a sphere (file axes, metres, the lens facing +y) out to a rim.
A8_DOME, A8_DOME_R, A8_RIM = np.array([0.0, 0.01113, -0.0434]), 0.0125, 0.0080


def a8_lens_texture(px=512):
    """The glass seen from the front, as in SIYI's photos: near black, a purple-red coating, a warmer edge to one side."""
    y, x = (np.mgrid[0:px, 0:px] + 0.5) / px * 2 - 1
    r = np.hypot(x, y)
    img = np.empty((px, px, 3))
    for k, stops in enumerate(zip((7, 4, 9), (16, 9, 20), (52, 17, 34), (26, 12, 24), (78, 62, 76), (20, 11, 19), (6, 6, 7))):
        img[..., k] = np.interp(r, (0.0, 0.22, 0.42, 0.56, 0.60, 0.66, 0.96), stops)
    warm = np.exp(-((r - 0.74) / 0.11) ** 2) * np.clip((x - y * 0.3) / np.maximum(r, 1e-6), 0, 1) ** 3
    img += warm[..., None] * (52, 12, 0)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")


def a8_lens(rings=20, sides=96):
    """A smooth cap over the dome, with a short skirt under its rim, and its texture coordinates."""
    theta = np.linspace(0, np.arcsin(A8_RIM / A8_DOME_R), rings + 1)[1:]
    phi = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    around = np.column_stack([np.cos(phi), np.zeros(sides), np.sin(phi)])
    loops = [A8_DOME_R * (np.sin(t) * around + np.cos(t) * np.array([0, 1, 0])) for t in theta]
    loops.append(loops[-1] - [0, 0.0016, 0])
    v = np.vstack([[[0, A8_DOME_R, 0]], *loops]) + A8_DOME
    j, k = np.arange(sides), (np.arange(sides) + 1) % sides
    faces = [np.column_stack([np.zeros(sides, int), 1 + k, 1 + j])]
    for i in range(len(loops) - 1):
        here, there = 1 + i * sides, 1 + (i + 1) * sides
        faces += [np.column_stack([here + j, here + k, there + k]), np.column_stack([here + j, there + k, there + j])]
    uv = np.column_stack([v[:, 0], v[:, 2] - A8_DOME[2]]) / (2 * A8_RIM) + 0.5
    return trimesh.Trimesh(v, np.vstack(faces), process=False), uv


def paint_a8(bodies):
    """SIYI's A8 Mini has no finishes (grey, with yellow dampers), so paint it as in their product photos: a black
    anodised body, rubber dampers, and a glass lens. The CAD's lens dome is only a few dozen facets, so it is replaced
    by a smooth one. Colours are followed by metalness and roughness, and for the lens its picture."""
    black, rubber = np.array([0.012, 0.012, 0.013, 0.5, 0.42]), np.array([0.02, 0.02, 0.02, 0.0, 0.75])
    out = []
    for b, c in bodies:
        v = b.vertices
        on_dome = (np.abs(np.linalg.norm(v - A8_DOME, axis=1) - A8_DOME_R) < 0.00012) & (v[:, 1] > A8_DOME[1])
        faces = b.faces[~on_dome[b.faces].all(1)]
        if len(faces):
            part = trimesh.Trimesh(v, faces, process=False)
            part.remove_unreferenced_vertices()
            out.append((part, rubber if c[2] < 0.4 else black))
    cap, uv = a8_lens()
    return out + [(cap, (1, 1, 1, 0.0, 0.03, (a8_lens_texture(), uv)))]


def linear(r, g, b, metal, rough):
    """A finish from an sRGB colour: linear colour, metalness, roughness."""
    c = np.array([r, g, b]) / 255
    return np.array([*np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4), metal, rough])


# The Pixracer Pro as in mRo's and 3DR's product photos; the CAD's colours are placeholders (white board, blue sockets).
PIX = {"ivory": linear(220, 204, 164, 0.0, 0.55), "silver": linear(196, 198, 202, 0.9, 0.3), "black": linear(28, 28, 31, 0.1, 0.5),
       "tan": linear(158, 116, 74, 0.1, 0.5), "gold": linear(216, 176, 92, 1.0, 0.3), "led": linear(90, 230, 120, 0.0, 0.3),
       "rubber": linear(24, 24, 26, 0.0, 0.8), "mask": linear(52, 20, 88, 0.05, 0.45)}
# Its printing, in mm from the lower left corner as each side is seen: text, x, y, turned. Read off 3DR's pinout drawings.
PIX_TOP = [("U5/RC", 5.7, 30.5, 0), ("U8/FSY", 14.4, 29.3, 90), ("U6/SP6", 19.5, 29.3, 90), ("M10064D", 11, 28, 0),
           ("JTAG", 16.9, 29.2, 0), ("U3/T2", 7.2, 8.5, 0), ("mRo", 14.5, 14.9, 0), ("USB", 17.8, 4.8, 0), ("U2/T1", 28.6, 6, 0),
           ("3V3_SENS", 29.2, 18, 0), ("POWER", 33, 6.2, 0), ("VDD_S1_8", 30.3, 28.6, 90)]
PIX_BOTTOM = [("PWR", 17.8, 33.8, 90), ("mRo", 20, 26.5, 0), ("+Y", 17, 19.4, 0), ("+Z  +X", 17.4, 18, 0), ("U4/GPS", 29, 20, 0),
              ("CAN1", 30.9, 6.4, 90), ("CAN2", 21.1, 4.9, 0), ("U1/U7", 18.7, 6.8, 90), ("M10064D", 3.6, 6.9, 0)] + [
             (str(i + 1), 5.2, 9 + 2.54 * i, 90) for i in range(8)]
PIX_PX = 28                                                  # texture pixels per mm


def label(img, text, at, size, fill, turn=0):
    """Text centred on a pixel of img."""
    font = ImageFont.load_default(size)
    box = font.getbbox(text)
    tile = Image.new("RGBA", (box[2] - box[0] + 4, box[3] - box[1] + 4))
    ImageDraw.Draw(tile).text((2 - box[0], 2 - box[1]), text, font=font, fill=fill, stroke_width=0)
    tile = tile.rotate(turn, expand=True)
    img.paste(tile, (int(at[0] - tile.width / 2), int(at[1] - tile.height / 2)), tile)


def corner(c):
    """Whether a hole is one of the board's four mounting holes."""
    return np.abs(c - 18).min() > 13


def pix_texture(holes, parts):
    """Both sides of the board, top left and bottom right: soldermask, traces, pads, gold rings and the printing."""
    s, side_px = PIX_PX, 36 * PIX_PX
    img = Image.new("RGB", (2 * side_px, side_px), (52, 20, 88))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(10064)
    for side, names in enumerate((PIX_TOP, PIX_BOTTOM)):
        def at(x, y):                                        # board mm (file axes) -> pixel on this side
            return ((36 - x if side else x) * s + side * side_px, (36 - y) * s)
        mine = [(lo, hi) for lo, hi, z in parts if (z < -0.75) == bool(side)]
        mids = np.array([(lo + hi) / 2 for lo, hi in mine])
        for i, a in enumerate(mids):                         # traces between near neighbours, with their vias
            for j in np.argsort(np.linalg.norm(mids - a, axis=1))[1:4]:
                b = mids[j]
                elbow = (b[0], a[1]) if rng.random() < 0.5 else (a[0], b[1])
                d.line([at(*a), at(*elbow), at(*b)], fill=(72, 34, 112), width=4, joint="curve")
        for x, y in rng.uniform(1.5, 34.5, (170, 2)):
            px, py = at(x, y)
            d.ellipse([px - 5, py - 5, px + 5, py + 5], fill=(96, 60, 136))
            d.ellipse([px - 2, py - 2, px + 2, py + 2], fill=(30, 10, 54))
        for lo, hi in mine:
            (x0, y0), (x1, y1) = at(*lo), at(*hi)
            x0, x1, y0, y1 = min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)
            w, h = hi - lo
            if max(w, h) < 2.2:                              # a chip passive: a pad at each end
                for k in (0, 1):
                    pad = ([x0 + k * (x1 - x0) - 6, y0, x0 + k * (x1 - x0) + 6, y1] if w > h
                           else [x0, y0 + k * (y1 - y0) - 6, x1, y0 + k * (y1 - y0) + 6])
                    d.rectangle(pad, fill=(204, 170, 96))
            else:                                            # sockets and chips: a printed outline
                d.rectangle([x0 - 7, y0 - 7, x1 + 7, y1 + 7], outline=(226, 222, 232), width=3)
        for c, r in holes:
            px, py = at(*c)
            ring = (r + (0.85 if corner(c) else 0.35)) * s
            d.ellipse([px - ring, py - ring, px + ring, py + ring], fill=(216, 176, 92))
            d.ellipse([px - r * s, py - r * s, px + r * s, py + r * s], fill=(120, 92, 44))
        for text, x, y, turn in names:
            label(img, text, (x * s + side * side_px, (36 - y) * s), int((2.2 if text == "mRo" else 1.15) * s),
                  (236, 234, 240), turn)
    return img


def paint_pixracer(bodies):
    """Give the CAD's Pixracer Pro its real finishes, printing and the silicone standoffs it sits on. File axes: z up,
    the board from z = -1.5 to 0 mm and 36 mm square from the origin. A textured part has (image, uv) after its finish."""
    flat, parts, out, board = {}, [], [], None
    def add(key, mesh, faces):
        flat.setdefault(key, []).append(mesh.submesh([faces], append=True, repair=False))
    for b, c in bodies:
        merged = trimesh.Trimesh(b.vertices, b.faces)
        merged.merge_vertices(digits_vertex=6)
        v = merged.vertices * 1000
        todo = [np.arange(len(b.faces))]
        if np.allclose(c, 0.525, atol=0.01) and np.ptp(v[:, 0]) > 35:          # the board, and what is fused with it
            outside = ((v[merged.faces][:, :, 2] > 0.02) | (v[merged.faces][:, :, 2] < -1.52)).any(1)
            board, todo = (b, merged, np.flatnonzero(~outside)), [np.flatnonzero(outside)]
        for faces in todo:
            pairs = merged.face_adjacency[np.isin(merged.face_adjacency, faces).all(1)]
            for solid in trimesh.graph.connected_components(pairs, nodes=faces, min_len=1):
                p = v[np.unique(merged.faces[solid])]
                lo, hi = p.min(0), p.max(0)
                w, h, tall = hi - lo
                if min(w, h) > 0.3:
                    parts.append((lo[:2], hi[:2], (lo[2] + hi[2]) / 2))
                if c[2] > 0.3 and c[0] < 0.05:                              # blue in the CAD: the JST-GH sockets
                    key = "ivory"
                elif np.allclose(c, 0.525, atol=0.01):                      # grey: chips and buzzer, or metal shells
                    low = tall <= 1.0 and (min(w, h) >= 1.9 or max(w, h) >= 3.5)
                    key = "black" if low or (4.8 < w < 5.2 and 4.8 < h < 5.2) else "silver"
                elif c[0] > 0.9 and c[1] > 0.9:                             # white: the USB shell, or small marks
                    key = "silver" if max(w, h) > 5 else "ivory"
                elif c[1] > 0.9 and c[0] < 0.1:
                    key = "led"
                elif c[0] > 0.9 and c[2] < 0.3:
                    key = "gold"
                elif 0.1 < c[0] < 0.2 and c[2] < 0.05:
                    key = "tan"
                elif c[0] > 0.7:
                    key = "silver"
                else:
                    key = "black"
                add(key, b, solid)
                if key == "black" and 9.5 < w < 10.5 and 9.5 < h < 10.5:    # the STM32's laser marking
                    mark = Image.new("RGB", (360, 360), (28, 28, 31))
                    for text, y, size in (("ARM", 80, 66), ("STM32H743", 160, 50), ("IIK6", 225, 46), ("ST", 295, 60)):
                        label(mark, text, (180, y), size, (150, 150, 156))
                    x0, y0, x1, y1, z = lo[0] + 0.5, lo[1] + 0.5, hi[0] - 0.5, hi[1] - 0.5, hi[2] + 0.02
                    quad = trimesh.Trimesh(np.array([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]) / 1000,
                                           [[0, 1, 2], [0, 2, 3]], process=False)
                    out.append((quad, (1, 1, 1, 0.1, 0.5, (mark, np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float)))))
    b, merged, faces = board
    v = merged.vertices * 1000
    z, nz = v[merged.faces[faces]][:, :, 2], merged.face_normals[faces][:, 2]
    top = faces[(np.abs(z) < 0.02).all(1) & (nz > 0.9)]
    bottom = faces[(np.abs(z + 1.5) < 0.02).all(1) & (nz < -0.9)]
    edges = merged.faces[top][:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    edges = np.sort(edges, axis=1)
    edges = edges[trimesh.grouping.group_rows(edges, require_count=1)]
    holes = []
    for loop in trimesh.graph.connected_components(edges):
        lo, hi = v[loop, :2].min(0), v[loop, :2].max(0)
        if max(hi - lo) < 8 and min(hi - lo) > 0.3 and abs(np.ptp(hi - lo)) < 0.15:
            holes.append(((lo + hi) / 2, (hi - lo).mean() / 2))
    sheet = pix_texture(holes, parts)
    for side, mine in enumerate((top, bottom)):
        part = b.submesh([mine], append=True, repair=False)
        x, y = part.vertices[:, 0] * 1000 / 36, part.vertices[:, 1] * 1000 / 36
        uv = np.column_stack([(1 - x if side else x) / 2 + side / 2, y])
        out.append((part, (1, 1, 1, 0.05, 0.42, (sheet, uv))))
    rest = np.setdiff1d(faces, np.concatenate([top, bottom]))
    mid = b.triangles[rest].mean(1) * 1000
    plated = np.zeros(len(rest), bool)
    mounts = [(c, r) for c, r in holes if corner(c)]
    for c, r in mounts:
        plated |= np.linalg.norm(mid[:, :2] - c, axis=1) < r + 0.1
    for key, mine in (("gold", rest[plated]), ("mask", rest[~plated])):
        if len(mine):
            add(key, b, mine)
    foot = min(m.bounds[0, 2] for m, _ in bodies) - 0.001                    # 1 mm under the lowest socket
    for c, r in mounts:
        flat.setdefault("rubber", []).append(trimesh.creation.cylinder(
            radius=(r + 0.6) / 1000, segment=[[*c / 1000, foot], [*c / 1000, -0.0015]], sections=32))
    return out + [(trimesh.util.concatenate(m), PIX[key]) for key, m in flat.items()]


# The Jetson. The assembly has Seeed's A603 carrier (Seeed's STEP has the same bodies, also without colours), the module
# as an envelope and the heat sink as a plain box. The colours, the board's print and the parts Seeed's model leaves out
# are placed from the two photos of the board in the A603 datasheet (Leetop_A603_Carrier_Board_V2.1, page 7). The heat
# sink follows the drawing of Seeed's 58 x 41 mm one (110991904): change it here if the drone carries another.
# Positions are pixels of those photos cropped to the board and doubled, X along the board and Y across it.
JET = {"silver": linear(196, 198, 202, 0.9, 0.32), "black": linear(22, 22, 24, 0.1, 0.5),
       "socket": linear(50, 53, 58, 0.1, 0.5), "ivory": linear(222, 212, 184, 0.0, 0.55),
       "amber": linear(122, 80, 20, 0.3, 0.3), "blue": linear(24, 84, 190, 0.1, 0.4),
       "yellow": linear(232, 170, 26, 0.0, 0.45), "gold": linear(216, 176, 92, 1.0, 0.3),
       "copper": linear(188, 102, 56, 1.0, 0.36), "choke": linear(94, 94, 98, 0.5, 0.55),
       "tan": linear(158, 118, 80, 0.1, 0.5), "mask": linear(22, 23, 27, 0.05, 0.5),
       "green": linear(90, 220, 120, 0.0, 0.3), "orange": linear(240, 170, 60, 0.0, 0.3),
       "anodised": linear(30, 30, 32, 0.5, 0.42), "fan": linear(62, 62, 68, 0.2, 0.34)}
# Its parts in the assembly, by node name (viewer.js groups them the same way).
JET_PARTS = re.compile(r"ORIN_NX|P3636|^HXB_|^WAIK_|MUB04HA0|HHF14A0002SAN|ADMI2E|^FIT_|^DZ$|^LED\d|^DY_|DIANYUAN|^M3X6|"
                       r"^MANIFOLD_SOLID")
JET_PX = {"top": 20.4, "bottom": 21.34}                  # photo pixels per mm
JET_SHEET = (1860, 2300, 1150)                           # the board's texture: width, height, where the bottom begins

# Small parts, "X Y" of each: c a capacitor (tan), r a resistor (black); upper case lies across the board.
JET_SMALL = {
    "top": """150,155c 150,180c 165,440c 165,462c 420,450r 420,470r 420,490r 160,520c 160,545c 160,568c 160,590c 160,612r
        160,635r 420,580c 415,638c 455,660r 480,660r 505,660r 560,618R 558,660c 600,686c 650,620c 650,640c 650,665r
        480,745R 500,745R 520,745R 545,745R 565,745R 590,745R 612,745R 480,797R 500,797R 520,797R 545,797R 570,797R
        590,797R 612,797R 655,757c 180,775c 180,800c 190,852c 235,852c 280,852c 310,795R 345,795R 390,738R 430,740c
        695,955R 700,995r 757,993c 720,890c 850,668R 915,668R 940,668R 918,486R 955,440R 975,440R 995,440R 975,410c
        1040,418c 1048,275c 1085,275c 1140,390c 1195,375R 1228,380R 1245,572c 1280,312R 1210,310R 1210,330c
        1150,604R 1135,650R 1135,695R 1030,530c 1022,562c 1020,620c 1140,570c 1505,458c 1525,525C 1590,495c 1610,520c
        1530,540C 1620,208c 1680,135c 1715,135c 1650,135c 1650,308c 1690,308c 1715,218R 1668,590r 1682,590r
        1120,945c 1120,970c 1120,992c 1085,20r 1130,20r 1190,20r 1255,20r 1385,20r 1420,20r""",
    "bottom": """390,268R 400,275R 440,268R 462,268R 482,268R 502,268R 522,268R 542,268R 562,268R 585,268R 608,268R
        628,268R 462,318c 395,325R 395,365R 450,410R 425,410R 465,445c 515,460R 525,505c 525,528c 275,525c 275,545c
        275,585c 275,608c 275,648c 275,672c 90,575c 90,625c 345,590R 370,590R 462,638c 440,685R 440,712R 445,765R
        465,765R 485,765R 505,765R 530,565c 530,588c 530,605r 530,625r 818,410c 815,432c 815,465c 815,525c 815,550c
        815,572c 815,697r 820,775c 820,797r 918,405R 942,405R 940,690c 940,712c 950,735R 950,750R 940,775c
        1055,462c 1055,495c 1090,410c 1090,432c 1105,490C 1140,528c 1190,528c 1232,468c 1395,640R 1420,640R
        1445,640R 1480,725c 1475,785C 1550,560C 1560,575C 1620,590C 1745,515R 1760,545R 1780,630c 1780,648c
        1790,268c 1790,295C 1695,345R 1720,345R 1755,345r 1800,855r 1800,890c 1800,925c 1095,820c 1150,715R
        180,120c 375,62c""",
}


def jet_text(img, text, at, size, fill, turn=0):
    for i, line in enumerate(text.split("\n")):
        label(img, line, (at[0], at[1] + i * size * 1.15), size, fill, turn)


def jet_sheet():
    """Both sides of the carrier as one picture: black solder mask, traces, rings, pads and the white printing."""
    w, h, half = JET_SHEET
    img = Image.new("RGB", (w, h), (23, 24, 28))
    d, rng, o = ImageDraw.Draw(img), np.random.default_rng(603), 10                # o: margin round each side
    white, ink = (176, 178, 182), (34, 37, 44)
    for top in (0, half):
        for _ in range(230):                                                      # bundles of traces, at 45 degrees
            x, y = rng.uniform(40, w - 60), rng.uniform(top + 40, top + 1070)
            run, dy, n = rng.uniform(30, 150), rng.choice([-1, 0, 1]), rng.integers(1, 5)
            for k in range(n):
                p = [(x, y + 7 * k), (x + run, y + 7 * k), (x + run + 40, y + 7 * k + 40 * dy)]
                d.line(p, fill=ink, width=3)
        for _ in range(420):                                                      # vias
            x, y = rng.uniform(30, w - 40), rng.uniform(top + 30, top + 1080)
            d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(52, 55, 62))

    def ring(x, y, r, inner, colour, top=0):
        x, y = x + o, y + o + top
        d.ellipse([x - r, y - r, x + r, y + r], fill=colour)
        d.ellipse([x - inner, y - inner, x + inner, y + inner], fill=(8, 8, 9))

    for x, y in ((54, 58), (1716, 58), (54, 1000), (1716, 1000)):                 # corner holes, top
        ring(x, y, 52, 26, (196, 170, 104))
        for a in np.linspace(0, 2 * np.pi, 9)[:-1]:
            ring(x + 39 * np.cos(a), y + 39 * np.sin(a), 6, 3, (120, 104, 66))
    for x, y in ((58, 58), (1785, 58), (58, 1040), (1795, 1040)):                 # and bottom
        ring(x, y, 52, 26, (196, 170, 104), half)
    for x, y in ((272, 985), (1565, 985), (1258, 485)):
        ring(x, y, 60, 22, (214, 204, 160))
    ring(1170, 605, 62, 22, (214, 204, 160), half)

    for face, parts in JET_SMALL.items():                                         # the printed box round each small part
        top = 0 if face == "top" else half
        for item in parts.split():
            x, y = (int(v) for v in item[:-1].split(","))
            sx, sy = (13, 24) if item[-1].isupper() else (24, 13)
            d.rectangle([x + o - sx, y + o + top - sy, x + o + sx, y + o + top + sy], outline=(128, 130, 134), width=3)

    for text, x, y, turn in (("J800", 790, 245, 180), ("U802", 928, 272, 180), ("U890", 1100, 280, 180),
                             ("J106", 1145, 312, 180), ("U804", 735, 362, 270), ("Y700", 445, 378, 180),
                             ("J701", 398, 525, 90), ("U501", 590, 592, 180), ("U109", 880, 508, 0),
                             ("U406", 1072, 645, 180), ("L200", 1568, 435, 180), ("J900", 140, 368, 270),
                             ("J901", 108, 624, 0), ("J400", 1750, 940, 180), ("U900", 300, 762, 180),
                             ("J603", 1640, 398, 270), ("X705", 1045, 475, 90), ("Y100", 742, 590, 90),
                             ("40", 212, 215, 180), ("39", 208, 55, 180), ("2", 1256, 222, 180), ("1", 1256, 55, 180)):
        jet_text(img, text, (x + o, y + o), 24, white, turn)
    for text, x, y in (("X708", 182, 88), ("X702", 60, 122), ("X707", 1508, 68), ("X700", 1806, 126), ("U500", 785, 318),
                       ("U402", 1145, 422), ("U401", 1430, 455), ("U131", 1735, 232), ("U200", 1608, 635),
                       ("L110", 865, 525), ("U700", 820, 662), ("U100", 1018, 672), ("U104", 1340, 688),
                       ("U105", 1225, 825), ("U102", 1282, 825), ("U103", 1372, 818), ("J801", 52, 725),
                       ("X704", 1352, 672), ("X701", 1815, 978), ("J300", 135, 985)):
        jet_text(img, text, (x + o, y + o + half), 23, white)
    jet_text(img, "PN: 900-44887-0000\nREV:2.1\n20230726", (540 + o, 60 + o + half), 27, white)
    jet_text(img, "U111", (522 + o, 700 + o + half), 23, white, 90)
    jet_text(img, "J700", (552 + o, 670 + o + half), 23, white, 90)

    d.rectangle([492 + o, 455 + o, 615 + o, 577 + o], fill=(232, 232, 230))       # the serial number label
    for i in range(14):
        for j in range(14):
            if rng.random() < 0.5 or i == 0 or j == 13:
                d.rectangle([520 + o + 5 * i, 483 + o + 5 * j, 524 + o + 5 * i, 487 + o + 5 * j], fill=(24, 24, 24))
    jet_text(img, "H0092", (553 + o, 470 + o), 20, (30, 30, 30), 180)

    # what is printed on the parts themselves, drawn where each stands: its top takes this patch of the sheet
    for x0, y0, x1, y1, text, turn, ground, size in (
            (1443, 268, 1578, 418, "1R0", 270, (96, 94, 92), 56), (1342, 502, 1478, 632, "4R7", 270, (96, 94, 92), 50),
            (1165, 668, 1503, 1100, "", 0, (164, 163, 158), 0)):
        d.rectangle([x0 + o, y0 + o, x1 + o, y1 + o], fill=ground)
        if text:
            jet_text(img, text, ((x0 + x1) / 2 + o, (y0 + y1) / 2 + o), size, (38, 38, 40), turn)
    for text, y, size in (("FLY_CORE", 815, 50), ("FC-202GYDNL", 882, 37), ("2444", 938, 37)):
        jet_text(img, text, (1336 + o, y + o), size, (84, 70, 38))
    return img.resize((w * 3 // 5, h * 3 // 5), Image.LANCZOS).quantize(128)      # a palette: a third of the size


def jet_heatsink(lo, hi):
    """The heat sink and fan in the box the assembly has for them (mm): fins along the length, the fan facing down."""
    sink, fan, screws = [], [], []
    cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
    face, back, radius = lo[1], hi[1] - 1.9, 18.5                                  # outer face, module side, fan opening

    def box(to, x0, x1, y0, y1, z0, z1):
        to.append(trimesh.creation.box(bounds=[[x0, y0, z0], [x1, y1, z1]]))

    def disc(to, x, z, y0, y1, r, sections=64):
        to.append(trimesh.creation.cylinder(radius=r, segment=[[x, y0, z], [x, y1, z]], sections=sections))

    def plate(y0, y1):                                      # the outer plate, with its round opening for the fan
        hx, hz = (hi[0] - lo[0]) / 2, (hi[2] - lo[2]) / 2
        a = np.sort(np.concatenate([np.linspace(-np.pi, np.pi, 97)[:-1], [np.arctan2(sz * hz, sx * hx)
                                                                         for sx in (-1, 1) for sz in (-1, 1)]]))
        dir_ = np.column_stack([np.cos(a), np.sin(a)])
        out = dir_ * np.minimum(hx / np.maximum(np.abs(dir_[:, 0]), 1e-9),
                                hz / np.maximum(np.abs(dir_[:, 1]), 1e-9))[:, None]
        n = len(a)
        v = np.array([[cx + p[0], y, cz + p[1]] for y in (y0, y1) for ringed in (dir_ * radius, out) for p in ringed])
        i, j = np.arange(n), (np.arange(n) + 1) % n
        quads = [(i, j, n + j, n + i), (2 * n + i, 3 * n + i, 3 * n + j, 2 * n + j),
                 (i, 2 * n + i, 2 * n + j, j), (n + i, n + j, 3 * n + j, 3 * n + i)]
        f = np.vstack([np.vstack([np.column_stack([p, q, r]), np.column_stack([p, r, s])]) for p, q, r, s in quads])
        sink.append(trimesh.Trimesh(v, f, process=False))

    plate(face, face + 1.5)
    deep = face + 10                                        # how far the fan sits into the fins
    for x in (lo[0] + 0.8, hi[0] - 0.8):                    # the two long sides are closed
        half = np.sqrt(max(radius ** 2 - (x - cx) ** 2, 0))
        for z0, z1 in ((lo[2], cz - half), (cz + half, hi[2])) if half else ((lo[2], hi[2]),):
            box(sink, x - 0.8, x + 0.8, face + 1.5, deep, z0, z1)
        box(sink, x - 0.8, x + 0.8, deep, back - 3, lo[2], hi[2])
    for x in np.linspace(lo[0], hi[0], 10)[1:-1]:           # eight fins, seen end on
        half = np.sqrt(max(radius ** 2 - (x - cx) ** 2, 0))
        for z0, z1 in ((lo[2], cz - half), (cz + half, hi[2])) if half else ((lo[2], hi[2]),):
            box(sink, x - 0.55, x + 0.55, face + 1.5, deep, z0, z1)
        box(sink, x - 0.55, x + 0.55, deep, back - 3, lo[2], hi[2])
    box(sink, lo[0], hi[0], back - 3, back, lo[2], hi[2])
    box(sink, lo[0] + 3, hi[0] - 3, back, hi[1], lo[2] + 4, hi[2] - 4)
    disc(fan, cx, cz, deep - 0.6, deep, radius - 0.3)
    disc(fan, cx, cz, face + 0.9, deep - 0.6, 9.8)
    disc(screws, cx, cz, face + 0.7, face + 0.9, 1.4, 24)
    for k in range(7):                                      # swept blades
        r = np.linspace(9.6, 17.4, 9)
        s = np.linspace(0, 1, 5)
        a = 2 * np.pi * k / 7 + 0.55 * ((r - 9.6) / 7.8)[:, None] + 0.62 * s[None, :]
        y = np.broadcast_to(face + 1.8 + 6.6 * s[None, :] ** 1.3, a.shape)
        v = np.stack([cx + r[:, None] * np.cos(a), y, cz + r[:, None] * np.sin(a)], axis=2).reshape(-1, 3)
        q = np.arange(len(v)).reshape(len(r), len(s))
        p0, p1, p2, p3 = (m.ravel() for m in (q[:-1, :-1], q[1:, :-1], q[1:, 1:], q[:-1, 1:]))
        fan.append(trimesh.Trimesh(v, np.vstack([np.column_stack([p0, p1, p2]), np.column_stack([p0, p2, p3])]),
                                   process=False))
    for a in (45, 165, 285):
        disc(screws, cx + 20 * np.cos(np.radians(a)), cz + 20 * np.sin(np.radians(a)), face - 0.25, face, 1.5, 20)
    return {"anodised": sink, "fan": fan, "silver": screws}


def dress_jetson(out):
    """Colour and detail the Jetson's parts (name, vertices in metres, faces, colour) and add what they lack."""
    board = next((p for p in out if p[0].startswith("WAIK_")), None)
    if board is None:
        return out
    origin = board[1].min(0) * 1000
    x1, z0 = board[1].max(0)[0] * 1000, origin[2]                       # the board's edge at Y = 0, and at X = 0
    level = {"top": origin[1] + 5.8, "bottom": origin[1] + 4.2}         # its two faces
    w, h, half = JET_SHEET
    sheet, extra, textured, kept = jet_sheet(), {}, [], []

    def across(face, y):
        return x1 - (y if face == "top" else 1105 - y) / JET_PX[face]

    def along(face, x):
        return z0 + (x + 6) / JET_PX[face]

    def span(face, a, b):
        y = level[face]
        return (y + a, y + b) if face == "top" else (y - b, y - a)

    def add(finish, mesh):
        extra.setdefault(finish, []).append(mesh)

    def box(finish, face, px0, py0, px1, py1, a, b):
        xs, ys = sorted([across(face, py0), across(face, py1)]), span(face, a, b)
        add(finish, trimesh.creation.box(bounds=[[xs[0], ys[0], along(face, px0)], [xs[1], ys[1], along(face, px1)]]))

    def disc(finish, face, px, py, r, a, b, sections=32):
        ys = span(face, a, b)
        x, z = across(face, py), along(face, px)
        add(finish, trimesh.creation.cylinder(radius=r, segment=[[x, ys[0], z], [x, ys[1], z]], sections=sections))

    def printed(mesh, face):
        """A surface that takes its picture from the sheet, straight above or below it."""
        v = mesh.vertices
        px = (v[:, 2] - z0) * JET_PX[face] - 6
        py = (x1 - v[:, 0]) * JET_PX[face]
        py = py if face == "top" else 1105 - py
        uv = np.column_stack([(px + 10) / w, 1 - (py + 10 + (0 if face == "top" else half)) / h])
        textured.append((mesh, uv))

    def top_of(px0, py0, px1, py1, height):
        y = level["top"] + height
        xa, xb = across("top", py1), across("top", py0)
        za, zb = along("top", px0), along("top", px1)
        v = np.array([[xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb]])
        printed(trimesh.Trimesh(v, [[0, 2, 1], [0, 3, 2]], process=False), "top")

    def split(mesh, mask):
        return [mesh.submesh([np.where(m)[0]], append=True, repair=False) if m.any() else None for m in (mask, ~mask)]

    others = [p for p in out if not JET_PARTS.search(p[0])]             # the rest of the drone goes through untouched
    for name, v, t, col in (p for p in out if JET_PARTS.search(p[0])):
        mesh = trimesh.Trimesh(v * 1000, t, process=False)
        c, n = mesh.triangles_center, mesh.face_normals
        if name.startswith("WAIK_"):
            flat = {f: (np.abs(n[:, 1]) > 0.9) & (np.abs(c[:, 1] - y) < 0.06) for f, y in level.items()}
            for face, mask in flat.items():
                printed(split(mesh, mask)[0], face)
            kept.append((name, split(mesh, flat["top"] | flat["bottom"])[1], JET["mask"]))
        elif "MUB04HA0" in name:                                       # a USB port: silver shell, blue tongue
            rel = c - mesh.bounds[0]
            tongue, shell = split(mesh, (rel[:, 0] > 1.9) & (rel[:, 0] < 10.2) & (rel[:, 1] > 4.15) & (rel[:, 1] < 6.15)
                                  & (rel[:, 2] > 1.7) & (rel[:, 2] < 13.3))
            add("blue", tongue)
            kept.append((name, shell, JET["silver"]))
            lo = mesh.bounds[0]
            for k in range(5):                                          # its contacts
                z = lo[2] + 3.4 + 2.05 * k
                add("gold", trimesh.creation.box(bounds=[[lo[0] + 2.2, lo[1] + 4.12, z], [lo[0] + 6.5, lo[1] + 4.22, z + 0.6]]))
        elif name.startswith("MANIFOLD_SOLID"):                         # header: black base, tinned pins
            pins, base = split(mesh, c[:, 1] > level["top"] + 2.6)
            add("silver", pins)
            kept.append((name, base, JET["black"]))
        elif name.startswith("ORIN_NX"):
            for finish, meshes in jet_heatsink(*mesh.bounds).items():
                if finish == "anodised":
                    kept.append((name, trimesh.util.concatenate(meshes), JET[finish]))
                else:
                    extra.setdefault(finish, []).extend(meshes)
        else:
            finish = next((f for key, f in (("P3636", "mask"), ("HXB_", "socket"), ("ADMI2E", "silver"),
                                            ("DIANYUAN", "silver"), ("DY_", "yellow"), ("FIT_", "black"), ("DZ", "ivory"),
                                            ("M3X6", "copper"), ("LED1", "green"), ("LED2", "orange"),
                                            ("2_19_3_1_1_1_1_2_", "silver"), ("HHF14", "black")) if key in name), None)
            kept.append((name, mesh, JET[finish] if finish else col))

    # parts on the top face
    box("choke", "top", 1443, 268, 1578, 418, 0, 3.2)
    top_of(1443, 268, 1578, 418, 3.22)
    box("choke", "top", 1342, 502, 1478, 632, 0, 3.0)
    top_of(1342, 502, 1478, 632, 3.02)
    top_of(1167, 670, 1501, 1070, 13.45)                     # the label on the Ethernet jack
    for chip in ((610, 322, 705, 402), (893, 298, 975, 390), (1035, 298, 1115, 390), (875, 532, 985, 640),
                 (1360, 310, 1430, 385), (1360, 405, 1430, 480)):
        box("black", "top", *chip, 0, 0.9)
    for crystal in ((408, 305, 485, 358), (757, 545, 815, 612)):
        box("silver", "top", *crystal, 0, 1.0)
    box("black", "top", 212, 248, 300, 700, 0, 2.2)                     # M.2 socket for the SSD
    box("black", "top", 340, 248, 362, 700, 0, 2.2)
    box("black", "top", 300, 248, 340, 268, 0, 2.2)
    box("black", "top", 300, 672, 340, 700, 0, 2.2)
    box("amber", "top", 214, 262, 308, 668, 2.2, 2.3)
    for y in range(266, 668, 14):
        box("gold", "top", 354, y, 376, y + 7, 0, 0.3)
    box("black", "top", 93, 668, 126, 912, 1.5, 1.8)                    # latch of the ribbon socket
    for y in range(212, 478, 19):                                       # the camera socket's contacts
        box("silver", "top", 96, y, 124, y + 8, 0, 0.3)
    box("ivory", "top", 1512, 584, 1645, 655, 0, 2.6)                   # clock battery connector
    box("black", "top", 1535, 596, 1622, 618, 2.6, 2.65)
    for y in (745, 848):                                                # the power plug's two pins
        x, z = across("top", y), along("top", 1548)
        add("gold", trimesh.creation.cylinder(radius=1.0, segment=[[x, level["top"] + 2.4, z],
                                                                  [x, level["top"] + 2.4, z + 4.6]], sections=20))
    disc("copper", "top", 1135, 478, 3.0, 0, 1.8)
    disc("silver", "top", 1135, 478, 1.0, 1.8, 1.9)
    disc("silver", "top", 1258, 485, 1.9, 0, 0.6)

    # parts on the bottom face
    box("black", "bottom", 590, 368, 612, 835, 0, 2.2)                  # M.2 socket for a radio
    box("black", "bottom", 712, 368, 755, 835, 0, 2.2)
    box("black", "bottom", 612, 368, 712, 384, 0, 2.2)
    box("black", "bottom", 612, 812, 712, 835, 0, 2.2)
    box("amber", "bottom", 610, 382, 712, 812, 2.2, 2.3)
    box("ivory", "bottom", 12, 738, 92, 800, 0, 3.0)                    # fan connector
    box("ivory", "bottom", 12, 802, 100, 972, 0, 2.6)
    for chip in ((1012, 690, 1085, 795), (1412, 505, 1512, 585)):
        box("black", "bottom", *chip, 0, 1.5)
        for y in np.linspace(chip[1] + 8, chip[3] - 16, 4):
            box("silver", "bottom", chip[0] - 16, y, chip[2] + 16, y + 9, 0, 0.3)
    box("black", "bottom", 1720, 445, 1822, 515, 0, 2.0)                # diode
    box("silver", "bottom", 1698, 458, 1845, 502, 0, 0.6)
    for chip in ((1588, 430, 1645, 505), (1588, 528, 1645, 600), (465, 662, 505, 730), (1570, 655, 1635, 720),
                 (705, 280, 760, 340), (1150, 448, 1180, 505), (1700, 252, 1755, 310), (1265, 688, 1308, 715),
                 (1262, 765, 1300, 795), (1208, 765, 1248, 795), (812, 605, 842, 650), (430, 335, 465, 375)):
        box("black", "bottom", *chip, 0, 0.9)
    for cap in ((1500, 755, 1598, 790), (1500, 808, 1598, 840), (1612, 755, 1695, 790), (1612, 808, 1695, 840),
                (302, 428, 342, 495), (355, 428, 395, 495), (1255, 490, 1335, 527), (1270, 440, 1320, 470),
                (1352, 440, 1400, 470)):
        box("tan", "bottom", *cap, 0, 1.4)
    disc("copper", "bottom", 1305, 602, 3.0, 0, 1.8)
    disc("silver", "bottom", 1305, 602, 1.0, 1.8, 1.9)
    disc("silver", "bottom", 1170, 605, 1.9, 0, 0.6)
    for x, y in ((842, 168), (1115, 165), (842, 290), (1120, 290), (1605, 225), (1600, 325)):    # soldered shell tabs
        disc("silver", "bottom", x, y, 1.2, 0, 1.0, 16)
    for x, y in ((905, 215), (940, 240), (975, 215), (1025, 240), (1055, 208), (905, 275), (940, 312), (975, 290),
                 (1025, 312), (1055, 290), (1222, 95), (1275, 95), (1445, 95), (1505, 95), (1270, 330), (1322, 330),
                 (1376, 330), (1430, 330), (1484, 330), (1242, 383), (1295, 383), (1348, 383), (1400, 383),
                 (1455, 383), (1190, 258), (1530, 262)):
        disc("silver", "bottom", x, y, 0.55, 0, 1.2, 12)
    for x in range(220, 1690, 22):                                      # the module connector's contacts
        if not 1000 < x < 1045:
            box("silver", "bottom", x, 858, x + 9, 925, 0, 0.35)

    for face, parts in JET_SMALL.items():
        for item in parts.split():
            x, y = (int(v) for v in item[:-1].split(","))
            sx, sy = (7, 17) if item[-1].isupper() else (17, 7)
            ex, ey = (0, 5) if item[-1].isupper() else (5, 0)          # its two tinned ends
            box("tan" if item[-1].lower() == "c" else "black", face, x - sx + ex, y - sy + ey, x + sx - ex, y + sy - ey, 0, 0.55)
            box("silver", face, x - sx, y - sy, x - sx + 2 * ex + (0 if ex else 2 * sx), y - sy + 2 * ey + (0 if ey else 2 * sy), 0, 0.5)
            box("silver", face, x + sx - 2 * ex - (0 if ex else 2 * sx), y + sy - 2 * ey - (0 if ey else 2 * sy), x + sx, y + sy, 0, 0.5)

    done = others + [(name, mesh.vertices / 1000, mesh.faces, col) for name, mesh, col in kept]
    for finish, meshes in extra.items():
        mesh = trimesh.util.concatenate([m for m in meshes if m is not None])
        done.append((f"WAIK_add_{finish}", mesh.vertices / 1000, mesh.faces, JET[finish]))
    mesh = trimesh.util.concatenate([trimesh.Trimesh(m.vertices, m.faces, process=False) for m, _ in textured])
    uv = np.vstack([uv for _, uv in textured])                          # one material, so the sheet is stored once
    done.append(("WAIK_print", mesh.vertices / 1000, mesh.faces, (1, 1, 1, 0.1, 0.45, (sheet, uv))))
    return done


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
    paint = next((f for k, f in (("A8 mini", paint_a8), ("PixracerPRO", paint_pixracer)) if k in os.path.basename(path)), None)
    return paint(bodies) if paint else bodies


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


def visual(col):
    """A part's material: linear colour, then optionally metalness and roughness, then (image, uv) for printed parts."""
    metal, rough = col[3:5] if len(col) > 3 else (0.1, 0.55)
    image, uv = col[5] if len(col) > 5 else (None, None)
    return trimesh.visual.TextureVisuals(uv=uv, material=trimesh.visual.material.PBRMaterial(
        name="m_%02x%02x%02x" % tuple(int(c * 255) for c in col[:3]), baseColorFactor=np.array([*col[:3], 1], float),    # floats: an int 1 reads as 1/255
        baseColorTexture=image, metallicFactor=metal, roughnessFactor=rough, doubleSided=True))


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
    out = dress_jetson(out)
    scene = trimesh.Scene()
    for name, v, t, col in out:
        mesh = trimesh.Trimesh(v, t, process=False)
        mesh.visual = visual(col)
        scene.add_geometry(mesh, node_name=name, geom_name=name)
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
scene.export(args.out)
print(f"{len(out)} parts -> {args.out} ({os.path.getsize(args.out) / 1e6:.1f} MB)")
