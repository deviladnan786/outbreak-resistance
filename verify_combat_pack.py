"""Verify the extracted Combat Pack clips.

For each output FBX in assets/Combat Pack:
- re-import, confirm exactly one action, frame range + duration at 30fps
- confirm NO Hips location fcurves survived
- sample the motion: for key bones compute max rotation change vs frame 0,
  and for hands/feet compute max displacement from frame 0, decomposed
  into forward / lateral / up (facing = toe direction of the RightFoot
  bone at rest; Blender Z is up; units are the Mixamo import units where
  the character is ~180 tall).
- find the deepest-pose frame (max total angular displacement).

Usage: blender -b --factory-startup -noaudio --python verify_combat_pack.py
"""
import bpy
import math
import os
import sys
from mathutils import Vector

OUT = "/home/hatch/workspace/games/crazygame5/crazygame/assets/Combat Pack"

FILES = [
    "punch jab.fbx",
    "punch cross.fbx",
    "punch hook.fbx",
    "kick front.fbx",
    "kick roundhouse.fbx",
    "punch combo.fbx",
]

ROT_BONES = ["RightArm", "RightForeArm", "LeftArm", "LeftForeArm",
             "RightUpLeg", "RightLeg", "LeftUpLeg", "LeftLeg",
             "Spine", "Spine1", "Spine2", "Hips", "Head"]
TRACK_BONES = ["RightHand", "LeftHand", "RightFoot", "LeftFoot"]


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for coll in (bpy.data.actions, bpy.data.meshes, bpy.data.materials,
                 bpy.data.images, bpy.data.armatures, bpy.data.cameras,
                 bpy.data.lights):
        for block in list(coll):
            try:
                coll.remove(block)
            except Exception:
                pass


def bone(pb_dict, short):
    for name, pb in pb_dict.items():
        if name.endswith(":" + short) or name == short:
            return pb
    return None


def quat_angle(q1, q2):
    d = abs(q1.dot(q2))
    d = min(1.0, max(-1.0, d))
    return 2.0 * math.acos(d)


for fname in FILES:
    path = os.path.join(OUT, fname)
    if not os.path.exists(path):
        print(f"== {fname}: MISSING", flush=True)
        continue
    clear_scene()
    bpy.ops.import_scene.fbx(filepath=path)
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    if arm is None:
        print(f"== {fname}: FAIL no armature", flush=True)
        continue
    actions = list(bpy.data.actions)
    action = arm.animation_data.action if arm.animation_data else None
    if action is None and actions:
        action = actions[0]
    f0, f1 = action.frame_range
    f0, f1 = int(round(f0)), int(round(f1))
    nframes = f1 - f0 + 1
    dur = nframes / 30.0
    # Hips location check + value range (baked export always writes
    # Hips location keys; what matters is they are CONSTANT at rest
    # height, i.e. the offset fcurves were stripped before baking).
    hips_loc = [fc for fc in action.fcurves
                if fc.data_path.endswith('"].location') and "Hips" in fc.data_path]
    hips_ranges = []
    for fc in hips_loc:
        vals = [kp.co.y for kp in fc.keyframe_points]
        hips_ranges.append(f"ch{fc.array_index}:{min(vals):.2f}..{max(vals):.2f}")
    total_kf = sum(len(fc.keyframe_points) for fc in action.fcurves)
    print(f"== {fname}", flush=True)
    print(f"   actions={len(actions)} picked={action.name} "
          f"fcurves={len(action.fcurves)} keyframes={total_kf}", flush=True)
    print(f"   frames {f0}-{f1} n={nframes} duration={dur:.2f}s "
          f"hips_location_fcurves={len(hips_loc)} "
          f"hips_loc_ranges=[{', '.join(hips_ranges)}]", flush=True)

    # sample frames (every 2nd frame, plus the last)
    samples = list(range(f0, f1 + 1, 2))
    if samples[-1] != f1:
        samples.append(f1)
    dg = bpy.context.evaluated_depsgraph_get()

    def pose_at(frame):
        bpy.context.scene.frame_set(frame)
        dg.update()
        ev = arm.evaluated_get(dg)
        pbs = {pb.name: pb for pb in ev.pose.bones}
        out = {}
        for short in ROT_BONES + TRACK_BONES:
            pb = bone(pbs, short)
            if pb is None:
                continue
            out[short] = (pb.rotation_quaternion.copy(),
                          Vector(pb.head), Vector(pb.tail))
        return out

    base = pose_at(f0)
    # True up: spine direction at rest (Head tail - Hips head). Mixamo
    # imports do NOT guarantee Blender Z is the character's up in
    # armature space, so derive the frame from the skeleton itself.
    hips_pb = base.get("Hips")
    head_pb = base.get("Head")
    if hips_pb is not None and head_pb is not None:
        up = head_pb[2] - hips_pb[1]
        up = up.normalized() if up.length > 1e-6 else Vector((0, 0, 1))
    else:
        up = Vector((0, 0, 1))
    # facing: toe direction of RightFoot at rest, projected onto the
    # plane perpendicular to up.
    rf = base.get("RightFoot")
    if rf is not None:
        fwd = rf[2] - rf[1]
        fwd = fwd - up * fwd.dot(up)
        fwd = fwd.normalized() if fwd.length > 1e-6 else Vector((0, 1, 0))
    else:
        fwd = Vector((0, 1, 0))
    lat = fwd.cross(up).normalized()  # character's right side
    # character height (head top - foot) at rest, for scale
    foot = base.get("RightFoot")
    height = None
    if head_pb is not None and foot is not None:
        height = (head_pb[2] - foot[1]).dot(up)

    max_rot = {b: 0.0 for b in ROT_BONES}
    max_disp = {b: (0.0, Vector((0, 0, 0))) for b in TRACK_BONES}
    deepest_frame, deepest_score = f0, -1.0
    for fr in samples:
        p = pose_at(fr)
        score = 0.0
        for b in ROT_BONES:
            if b in p and b in base:
                a = quat_angle(p[b][0], base[b][0])
                if a > max_rot[b]:
                    max_rot[b] = a
                score += a
        for b in TRACK_BONES:
            if b in p and b in base:
                d = p[b][1] - base[b][1]
                m = d.length
                if m > max_disp[b][0]:
                    max_disp[b] = (m, d.copy())
        if score > deepest_score:
            deepest_score, deepest_frame = score, fr
    print(f"   height~{height:.1f} units  facing={tuple(round(v, 2) for v in fwd)} "
          f"deepest_frame={deepest_frame}", flush=True)
    print("   max rotation change (rad) vs frame 0:", flush=True)
    for b in ROT_BONES:
        if max_rot[b] > 0.02:
            print(f"     {b}: {max_rot[b]:.2f}", flush=True)
    print("   max hand/foot displacement (units, fwd/lat/up):", flush=True)
    for b in TRACK_BONES:
        m, d = max_disp[b]
        if m > 0.5:
            print(f"     {b}: {m:.1f}  fwd={d.dot(fwd):+.1f} "
                  f"lat={d.dot(lat):+.1f} up={d.dot(up):+.1f}", flush=True)
    frozen = max(max_rot.values()) < 0.05
    print(f"   VERDICT: {'FROZEN - FAIL' if frozen else 'MOVING - OK'}", flush=True)

print("VERIFY DONE", flush=True)
