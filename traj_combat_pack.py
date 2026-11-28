"""Trajectory check: print end-effector positions (fwd/lat/up in the
frame-0 body frame) at evenly spaced frames, so the motion SHAPE can be
read: does the hook arc across, does the cross extend forward, which
foot snaps in the front kick, and how many punch peaks does the combo
have (left/right hand forward extension over time)?
"""
import bpy
import os
from mathutils import Vector

OUT = "/home/hatch/workspace/games/crazygame5/crazygame/assets/Combat Pack"

# clip -> end effectors to track
JOBS = {
    "punch jab.fbx": ["LeftHand", "RightHand"],
    "punch cross.fbx": ["RightHand", "LeftHand"],
    "punch hook.fbx": ["RightHand"],
    "kick front.fbx": ["LeftFoot", "RightFoot"],
    "kick roundhouse.fbx": ["RightFoot"],
    "punch combo.fbx": ["LeftHand", "RightHand"],
}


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


def bone(pbs, short):
    for name, pb in pbs.items():
        if name.endswith(":" + short) or name == short:
            return pb
    return None


for fname, tracks in JOBS.items():
    path = os.path.join(OUT, fname)
    clear_scene()
    bpy.ops.import_scene.fbx(filepath=path)
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    action = arm.animation_data.action
    f0, f1 = [int(round(v)) for v in action.frame_range]
    dg = bpy.context.evaluated_depsgraph_get()

    def pose_at(frame):
        bpy.context.scene.frame_set(frame)
        dg.update()
        ev = arm.evaluated_get(dg)
        return {pb.name: pb for pb in ev.pose.bones}

    base = pose_at(f0)
    hips = bone(base, "Hips")
    head = bone(base, "Head")
    up = (head.tail - hips.head).normalized()
    rf = bone(base, "RightFoot")
    fwd = rf.tail - rf.head
    fwd = (fwd - up * fwd.dot(up)).normalized()
    lat = fwd.cross(up).normalized()
    base_pos = {}
    for t in tracks:
        pb = bone(base, t)
        base_pos[t] = Vector(pb.head)

    n = 11
    frames = sorted(set([f0 + round(i * (f1 - f0) / (n - 1)) for i in range(n)]))
    print(f"== {fname} frames {f0}-{f1}", flush=True)
    hdr = "frame | " + " | ".join(f"{t} fwd/lat/up" for t in tracks)
    print("   " + hdr, flush=True)
    for fr in frames:
        p = pose_at(fr)
        cells = []
        for t in tracks:
            pb = bone(p, t)
            d = Vector(pb.head) - base_pos[t]
            cells.append(f"{d.dot(fwd):+6.1f}/{d.dot(lat):+6.1f}/{d.dot(up):+6.1f}")
        print(f"   {fr:4d} | " + " | ".join(cells), flush=True)

print("TRAJ DONE", flush=True)
