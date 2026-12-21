"""このフォルダの .blend を Blender 5.2.3 で開き、キオスクの public/characters に VRM 1.0 を出力する。"""

import bmesh
import bpy
import json
import numpy as np
from pathlib import Path
import struct
import tempfile

blend = Path(bpy.data.filepath)
typ = blend.stem
work = blend.parent
config = json.loads((work / "metadata.json").read_text(encoding="utf-8"))
ext = config["extension"]
ext["meta"].update(config["models"][typ])
output = (
    work.parents[3]
    / "apps"
    / "kiosk"
    / "public"
    / "characters"
    / blend.with_suffix(".vrm").name
)
assert all(img.packed_file for img in bpy.data.images if img.source == "FILE")
# 出力用にメッシュを結合する。編集中のファイルを変更しないようにバッチで実行する。
if not bpy.app.background:
    raise RuntimeError("blender --background を使ってください")
for mesh in bpy.data.meshes:
    if mesh.shape_keys:
        for key in mesh.shape_keys.key_blocks:
            key.value = 0
bpy.context.view_layer.objects.active = bpy.data.objects["Humanoid"]
bpy.ops.object.select_all(action="DESELECT")
materials = {}
for obj in list(bpy.context.scene.objects):
    if obj.type != "MESH":
        continue
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(mesh)
    bm.free()
    if not mesh.shape_keys:
        materials.setdefault(obj.active_material.name, []).append(obj)
for name, parts in materials.items():
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    parts[0].name = name
    parts[0].data.name = name
    bpy.ops.object.select_all(action="DESELECT")


def unpack(p):
    data = p.read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + size]), data[20 + size :]


with tempfile.TemporaryDirectory() as directory:
    out = Path(directory) / (typ + ".glb")
    bpy.ops.export_scene.gltf(
        export_tangents=True,
        filepath=str(out),
        export_format="GLB",
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_image_format="AUTO",
        export_morph_normal=False,
        export_armature_object_remove=True,
        export_try_sparse_sk=True,
    )
    j, chunk = unpack(out)
nodes = {node["name"]: i for i, node in enumerate(j["nodes"])}
ext["humanoid"]["humanBones"] = {
    name: {"node": nodes[name]} for name in ext["humanoid"]["humanBones"]
}
for key, ex in ext["expressions"]["preset"].items():
    if key not in ["aa", "blink"]:
        continue
    targets = []
    for i, node in enumerate(j["nodes"]):
        if "mesh" not in node:
            continue
        keys = j["meshes"][node["mesh"]].get("extras", {}).get("targetNames", [])
        if key in keys:
            targets.append(dict(node=i, index=keys.index(key), weight=1.0))
    assert targets
    ex["morphTargetBinds"] = targets
j.setdefault("extensions", {})["VRMC_vrm"] = ext
j.setdefault("extensionsUsed", []).append("VRMC_vrm")
for m in j["materials"]:
    if m["name"] == "Anti-glare":
        m["alphaMode"] = "BLEND"
        m["doubleSided"] = False
print(
    "vertices",
    sum(
        j["accessors"][p["attributes"]["POSITION"]]["count"]
        for m in j["meshes"]
        for p in m["primitives"]
    ),
    "triangles",
    sum(
        j["accessors"][p["indices"]]["count"] // 3
        for m in j["meshes"]
        for p in m["primitives"]
    ),
)
# Drop texture coordinates and tangent frames only where there is no texture.
removed = set()
for mesh in j["meshes"]:
    for p in mesh["primitives"]:
        material = j["materials"][p["material"]]
        attrs = p["attributes"]
        if "normalTexture" not in material:
            removed.add(attrs.pop("TANGENT"))
            if "baseColorTexture" not in material.get("pbrMetallicRoughness", {}):
                removed.add(attrs.pop("TEXCOORD_0"))


def mapping(seq, excluded):
    return {
        old: new
        for new, old in enumerate(i for i in range(len(seq)) if i not in excluded)
    }


access = mapping(j["accessors"], removed)
views = mapping(j["bufferViews"], {j["accessors"][i]["bufferView"] for i in removed})
for mesh in j["meshes"]:
    for p in mesh["primitives"]:
        p["indices"] = access[p["indices"]]
        for group in [p["attributes"], *p.get("targets", [])]:
            for key, a in group.items():
                group[key] = access[a]
for skin in j["skins"]:
    skin["inverseBindMatrices"] = access[skin["inverseBindMatrices"]]
j["accessors"] = [j["accessors"][a] for a in access]
j["bufferViews"] = [j["bufferViews"][a] for a in views]
for obj in j["accessors"] + j["images"]:
    if "bufferView" in obj:
        obj["bufferView"] = views[obj["bufferView"]]
    if "sparse" in obj:
        for key in ["indices", "values"]:
            buf = obj["sparse"][key]
            buf["bufferView"] = views[buf["bufferView"]]
# Compact dense vertex data; retain full precision for positions, normals and UVs.
raw = chunk[8:]
blocks = []
for view in j["bufferViews"]:
    start = view.get("byteOffset", 0)
    blocks.append(raw[start : start + view["byteLength"]])
for mesh in j["meshes"]:
    for prim in mesh["primitives"]:
        attrs = prim["attributes"]
        wa = j["accessors"][attrs["WEIGHTS_0"]]
        vi = wa["bufferView"]
        values = np.frombuffer(blocks[vi], dtype="<f4").reshape(-1, 4)
        weights = np.rint(255 * values).astype("i4")
        weights[np.arange(len(weights)), weights.argmax(1)] += 255 - weights.sum(1)
        assert weights.min() >= 0 and weights.max() <= 255
        wa.update(normalized=True, componentType=5121)
        blocks[vi] = weights.astype("u1").tobytes()
        ja = j["accessors"][attrs["JOINTS_0"]]
        ji = ja["bufferView"]
        assert ja["componentType"] == 5121
        ids = np.frombuffer(blocks[ji], dtype="u1").reshape(-1, 4)
        blocks[ji] = np.where(weights > 0, ids, 0).astype("u1").tobytes()
        ca = j["accessors"][attrs["COLOR_0"]]
        ci = ca["bufferView"]
        assert ca["componentType"] == 5123
        # Keep the subtle tonal steps in the dark wool. Quantize only on brighter materials.
        if j["materials"][prim["material"]]["name"] in [
            "Poplin",
            "Skin",
            "Portrait",
            "Ear",
        ]:
            rgba = np.frombuffer(blocks[ci], dtype="<u2")
            blocks[ci] = np.rint(rgba / 257.0).astype("u1").tobytes()
            ca.update(componentType=5121)
binout = bytearray()
for view, block in zip(j["bufferViews"], blocks):
    view.update(byteOffset=len(binout), byteLength=len(block))
    binout.extend(block)
    binout.extend(bytes(-len(binout) % 4))
j["buffers"][0]["byteLength"] = len(binout)
chunk = struct.pack("<I4s", len(binout), b"BIN\0") + binout
js = json.dumps(j, separators=(",", ":"), ensure_ascii=False).encode()
js += b" " * (-len(js) % 4)
output.write_bytes(
    struct.pack("<4sIII4s", b"glTF", 2, 20 + len(js) + len(chunk), len(js), b"JSON")
    + js
    + chunk
)
