"""Baseline: what do the ALREADY-WIRED game clips look like on re-import?
Checks Hips location fcurves + value ranges on one Rifle-pack clip, so the
Combat Pack outputs can be compared against the established standard.
"""
import bpy
import os

PATHS = [
    "/home/hatch/workspace/games/crazygame5/crazygame/assets/Rifle 8-Way Locomotion Pack/idle aiming.fbx",
    "/home/hatch/workspace/games/crazygame5/crazygame/assets/Rifle 8-Way Locomotion Pack/run forward.fbx",
]

for path in PATHS:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for coll in (bpy.data.actions, bpy.data.meshes, bpy.data.materials,
                 bpy.data.images, bpy.data.armatures):
        for block in list(coll):
            try:
                coll.remove(block)
            except Exception:
                pass
    bpy.ops.import_scene.fbx(filepath=path)
    arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    action = arm.animation_data.action if arm and arm.animation_data else None
    f0, f1 = action.frame_range
    hips_loc = [fc for fc in action.fcurves
                if fc.data_path.endswith('"].location') and "Hips" in fc.data_path]
    print(f"== {os.path.basename(path)} frames {int(round(f0))}-{int(round(f1))} "
          f"fcurves={len(action.fcurves)}", flush=True)
    for fc in hips_loc:
        vals = [kp.co.y for kp in fc.keyframe_points]
        print(f"   hips loc ch{fc.array_index}: n={len(vals)} "
              f"range {min(vals):.2f}..{max(vals):.2f}", flush=True)
    print(f"   hips location fcurves: {len(hips_loc)}", flush=True)
print("BASELINE DONE", flush=True)
