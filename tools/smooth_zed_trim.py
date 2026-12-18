#!/usr/bin/env python3
"""Fill the ZED Mini's ribbed trim in site/model/raptor.glb, so its edge is smooth and it has fewer triangles.

    python3 -m venv .venv && .venv/bin/pip install numpy trimesh scipy scikit-image fast_simplification
    .venv/bin/python tools/smooth_zed_trim.py            # rewrites site/model/raptor.glb in place

Run it after tools/export_site_model.py: the export puts the ribs back. The ZED Mini's body (node ...ZEDMSTEP_h85_2) is
Stereolabs' model thinned to 60 000 triangles, and its end caps and its top and bottom faces carry a carbon-fibre rib
pattern modelled as geometry, which thinning leaves as a ragged edge. This replaces those ribs with a smooth solid:

  1. close the body on a 0.15 mm voxel grid (fill every groove narrower than 2 x CLOSE mm), take the surface, smooth it
  2. thin that surface to PATCH_TARGET triangles
  3. drop the original's small, sharp-edged triangles on the end caps and the top and bottom faces (the ribs), and put in
     the closed surface there instead. The front panel, its lettering and the slot, and the lens barrels, are untouched.
"""
import json
import os
import struct
import sys

import fast_simplification as fs
import numpy as np
import trimesh
from scipy import ndimage as ndi
from scipy import sparse
from scipy.spatial import cKDTree
from skimage import measure

GLB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "model", "raptor.glb")
NODE = "ZEDMSTEP_h85_2"
PITCH, CLOSE, PATCH_TARGET, NEAR = 0.15, 1.2, 90000, 0.6       # mm; mm; triangles; mm


def read(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    return b, json.loads(b[20:20 + n]), 28 + n


def close(m):
    """The mesh (mm) closed by CLOSE mm: dilate, fill the outside in, erode. Returns a smooth triangle surface."""
    lo, hi = m.bounds[0] - (3 * CLOSE + 1), m.bounds[1] + (3 * CLOSE + 1)
    shape = np.ceil((hi - lo) / PITCH).astype(int) + 1
    pts = trimesh.sample.sample_surface(m, int(m.area / (PITCH / 2.5) ** 2), seed=1)[0]
    surf = np.zeros(shape, bool)
    i = ((pts - lo) / PITCH).round().astype(int)
    surf[i[:, 0], i[:, 1], i[:, 2]] = True
    near = ndi.distance_transform_edt(~surf) * PITCH <= CLOSE
    lab, _ = ndi.label(~near)
    solid = lab != lab[0, 0, 0]                                  # everything the outside cannot reach
    f = ndi.gaussian_filter(ndi.distance_transform_edt(solid) * PITCH - CLOSE, 0.8)
    v, faces, _, _ = measure.marching_cubes(f, 0.0, spacing=(PITCH,) * 3)
    s = trimesh.Trimesh(v + lo, faces, process=False)
    trimesh.smoothing.filter_taubin(s, lamb=0.5, nu=-0.53, iterations=12)    # takes the voxel ripple out
    v, faces = fs.simplify(np.asarray(s.vertices, np.float32), np.asarray(s.faces, np.int32), target_count=PATCH_TARGET, agg=4)
    s = trimesh.Trimesh(np.asarray(v, float), faces, process=False)
    if s.volume < 0:
        s.invert()
    return s


def main():
    b, j, bin0 = read(GLB)
    acc, views = j["accessors"], j["bufferViews"]
    nd = next(x for x in j["nodes"] if x.get("name", "").endswith(NODE))
    p = j["meshes"][nd["mesh"]]["primitives"][0]
    ia, pa = acc[p["indices"]], acc[p["attributes"]["POSITION"]]
    raw = lambda a, dt: np.frombuffer(b, dt, offset=bin0 + views[a["bufferView"]].get("byteOffset", 0) + a.get("byteOffset", 0),
                                      count=a["count"] * (3 if a["type"] == "VEC3" else 1))
    # the part is stored in the model's own frame, in metres, with no node transform
    m = trimesh.Trimesh(raw(pa, np.float32).reshape(-1, 3).astype(float) * 1000, raw(ia, np.uint32).reshape(-1, 3), process=False)
    area, c, adj = m.area_faces, m.triangles_center, m.face_adjacency
    sharp = np.zeros(len(m.faces), int)
    np.add.at(sharp, adj[m.face_adjacency_angles > np.radians(30)].ravel(), 1)
    x, y, z = c[:, 0], c[:, 1], c[:, 2]
    ribs = (area < 0.15) & (sharp > 0)                           # small faces with a sharp neighbour
    outer = lambda x, y, dx, dy: (x < -66 + dx) | (x > 51.5 - dx) | (y > 20.3 - dy) | (y < -3.4 + dy)   # end caps, top, bottom
    A = sparse.coo_matrix((np.ones(len(adj)), (adj[:, 0], adj[:, 1])), shape=(len(m.faces),) * 2)
    A = (A + A.T).tocsr()
    zone = ribs & outer(x, y, 0, 0)
    for _ in range(2):
        zone |= (A @ zone.astype(float) > 0) & outer(x, y, 1, 0.7)
    zone &= (z > -147.2) & ~(((x > 46) | (x < -57)) & (z < -138))
    s = close(m)
    pc = s.triangles_center
    d, _ = cKDTree(trimesh.sample.sample_surface(trimesh.Trimesh(m.vertices, m.faces[zone], process=False), 400000, seed=2)[0]).query(pc)
    keep = (d < NEAR) & outer(pc[:, 0], pc[:, 1], 0.5, 0.5) & (pc[:, 2] > -147.2) & ~(((pc[:, 0] > 46) | (pc[:, 0] < -57)) & (pc[:, 2] < -138))
    out = trimesh.util.concatenate([trimesh.Trimesh(m.vertices, m.faces[~zone], process=False),
                                    trimesh.Trimesh(s.vertices, s.faces[keep], process=False)])
    out.update_faces(out.nondegenerate_faces())
    out.remove_unreferenced_vertices()
    print("ZED body: %d -> %d triangles (%d ribbed ones replaced by %d)" % (len(m.faces), len(out.faces), zone.sum(), keep.sum()))
    V, F = np.asarray(out.vertices / 1000, np.float32), np.asarray(out.faces, np.uint32)
    ia.update(count=int(F.size), max=[int(F.max())], min=[int(F.min())])
    pa.update(count=len(V), max=V.max(0).tolist(), min=V.min(0).tolist())
    new = {ia["bufferView"]: F.tobytes(), pa["bufferView"]: V.tobytes()}
    blob = bytearray()
    for i, v in enumerate(views):
        data = new.get(i, b[bin0 + v.get("byteOffset", 0): bin0 + v.get("byteOffset", 0) + v["byteLength"]])
        blob += b"\0" * (-len(blob) % 4)
        v["byteOffset"], v["byteLength"] = len(blob), len(data)
        blob += data
    blob += b"\0" * (-len(blob) % 4)
    j["buffers"][0]["byteLength"] = len(blob)
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    open(GLB, "wb").write(b"glTF" + struct.pack("<III", 2, 28 + len(js) + len(blob), len(js)) + b"JSON" + js
                          + struct.pack("<I", len(blob)) + b"BIN\0" + bytes(blob))
    print("wrote", os.path.normpath(GLB), os.path.getsize(GLB), "bytes")


if __name__ == "__main__":
    sys.exit(main())
