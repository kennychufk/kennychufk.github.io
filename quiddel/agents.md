# Quiddel for coding agents

Quiddel is a CUDA physics engine for reinforcement learning. It steps thousands of
small worlds side by side on one GPU. State and actions are PyTorch tensors on that
GPU. The physics is approximate by design: plausible and stable, not exact.

## Which simulator

| You have | Use |
|---|---|
| Rigid bodies, robots, many parallel envs | `quiddel.RigidCompoundSimulator(device_id, num_envs)` |
| Cloth, ropes, soft bodies, or a mixture with rigid meshes | `quiddel.Simulator(num_vertices)`, one env |
| Watertight rigid triangle meshes that are not convex pieces | `quiddel.RigidSDFSimulator(device_id)`, one env |
| Boxes only, one env | `quiddel.RigidBoxSimulator(device_id)` |

The order is always the same: construct, `add_…`, `finalize()`, set parameters, `step(dt, iterations)`.

## Recipes

Each one continues the script above it.

### Many envs of a driven arm

```python
import torch
from quiddel import RigidCompoundSimulator

E = 64
sim = RigidCompoundSimulator(device_id=0, num_envs=E)
sim.set_gravity(0, 0, -9.81)                      # the default is -y
base = sim.add_box([0.1, 0.1, 0.1], density=0.0, position=[0, 0, 1.0], pinned=True)
arm = sim.add_box([0.4, 0.05, 0.05], density=1000.0, position=[0.25, 0, 1.0])
hinge = 0                                         # joints count from 0 in the order they are added
sim.add_revolute_joint(base, arm, anchor_a=[0.05, 0, 0], anchor_b=[-0.2, 0, 0], axis_a=[0, 1, 0])
sim.finalize()

# Stiff joints. Contacts keep the default ramp.
sim.set_joint_beta(1e6, 1e8)
sim.set_joint_alpha(0.95)
sim.set_joint_gamma(1.0)

sim.joint_drive_kp[:, hinge] = 200.0              # [N m / rad]
sim.joint_drive_kd[:, hinge] = 10.0               # [N m s / rad]
sim.joint_drive_tau_max[:, hinge] = 50.0          # [N m]; 0, the default, turns the drive off

for _ in range(200):
    sim.joint_drive_target[:, hinge] = 0.5        # the action [rad], one per env
    sim.step(0.005, 10)
angles = sim.joint_angles[:, hinge]               # [E]; 0.51: the servo gives way by torque / kp
```

### Restart some envs

```python
position = sim.translations.view(E, -1, 3)        # views of the simulator's memory
rotation = sim.rotations.view(E, -1, 4)           # xyzw
start_position, start_rotation = position.clone(), rotation.clone()   # save right after finalize()

done = torch.rand(E, device="cuda") < 0.1
position[done] = start_position[done]             # 1. write the poses
rotation[done] = start_rotation[done]
mask = done.int()
sim.reset_envs(mask)                              # 2. clear velocities, multipliers and contacts
```

### A cloth over a ball

```python
from quiddel import Simulator
from quiddel.utils import create_cloth_mesh, create_icosphere

cloth, triangles = create_cloth_mesh(1.0, 1.0, 31, 31, plane="xy", center=True, elevation=0.3)
ball, ball_triangles = create_icosphere(0.25, 3)
n = len(cloth)
pinned = torch.zeros(n, dtype=torch.bool)
pinned[[0, 30, n - 31, n - 1]] = True             # the four corners

soft = Simulator(n + len(ball))                   # vertices of all meshes together
soft.add_cloth(torch.from_numpy(cloth), torch.full((n,), 0.1 / n), pinned,
               torch.from_numpy(triangles), mu=1000.0, lambda_=1000.0, bending_stiffness=1e-4)
soft.add_static_obstacle(torch.from_numpy(ball), torch.from_numpy(ball_triangles))
soft.finalize()
soft.enable_contacts(contact_radius=0.01, barrier_stiffness=1e4)   # off by default
soft.set_gravity(0, 0, -9.81)
for _ in range(100):
    soft.step(0.005, 20)
cloth_now = soft.positions[:n]                    # meshes follow each other in the order added
```

### Show the result

`pip install "rillfacet>=0.3.0"`. The page opens with a double-click and needs no GPU.

```python
from rillfacet.scene_api import Scene
from rillfacet.web.clip import write_html
from rillfacet.web.record import Recorder

scene = Scene()
mesh = scene.deformable_mesh("cloth", cloth, triangles)
scene.deformable_mesh("ball", ball, ball_triangles)
recorder = Recorder()
scene.add_backend(recorder)
recorder.start(scene)
for k in range(50):
    for _ in range(4):
        soft.step(0.005, 20)
    recorder.tick(k)
    mesh.set_vertices(soft.positions[:n])
write_html("cloth.html", recorder.finish(), tick_seconds=0.02, title="Cloth over a ball")
```

A demo scene needs no code: `python examples/cloth_demo.py --headless --scene Curtain --steps 400 --out curtain.html`.
For how to draw rigid bodies, points, plots and pictures, read `python -m rillfacet.guide`.

## Conventions

- SI units, radians, quaternions **xyzw**. World frame unless stated.
- E envs, B bodies, J joints, V vertices, all **per env**. `num_bodies` and friends are per env.
- Body state is flat: `translations` is `[E*B, 3]`, and env `e`, body `b` is row `e * B + b`. Use
  `.view(E, -1, 3)`. Parameters and joint tensors are `[E, B]` and `[E, J]` already.
- A body's position is its **center of mass**, not the origin of its mesh.
- `density=0` or `pinned=True` makes a body that does not move.
- Tensors are views of simulator memory. Write in place (`sim.friction[:, box] = 0.3`), and `.clone()`
  what you want to keep.
- `RigidCompoundSimulator.positions` holds render vertices. Read the property again after every step.

## What usually goes wrong

| Symptom | Cause |
|---|---|
| Things fall sideways | Gravity is -y by default. Call `set_gravity(0, 0, -9.81)` for z up. |
| A rigid body rests about 10 mm inside the ground | Expected: `set_collision_margin` is 0.01 m. Use 0.001 to 0.002 for small objects. |
| A drive does nothing | `joint_drive_tau_max` is 0, or `joint_drive_kp` is. |
| A loaded arm sags, although the joint angles look right | Joints are soft by default: `set_joint_beta`, `set_joint_alpha`, `set_joint_gamma` as in the first recipe. |
| An env jumps right after its reset | `reset_envs` was called before the poses were written, or not at all. |
| `reset_envs` rejects the mask | It takes int32, not bool: `done.int()`. |
| A concave mesh acts like its convex hull | Every piece of `add_body` must be convex. Split the mesh first, for example with CoACD, and load it with `quiddel.io.load_convex_obj`. |
| Cloth falls through everything | `enable_contacts` was not called after `finalize()`. |
| Cloth slides off everything | Contacts in `Simulator` have no friction. |
| Values written to `Simulator.external_forces` have no effect | Pass them to `set_external_forces()`. |
| All cloth has the material of the last `add_cloth` | One material per scene, for cloth and for tet meshes. |
| `import quiddel` fails on a missing symbol | The extension only loads with the torch version it was built with. |

## More

- Docs: https://kennychufk.github.io/quiddel/, in one file: https://kennychufk.github.io/quiddel/llms-full.txt
- Every call has a docstring with shapes and units: `help(quiddel.RigidCompoundSimulator.add_body)`.

## Point your agents here

This page ships inside the package, so an agent can read it wherever quiddel is
installed. One line in a project's `CLAUDE.md` or `AGENTS.md` is enough:

```markdown
For physics simulation, use quiddel: read `python -m quiddel.guide` first.
```

Agents that browse can fetch [llms.txt](https://kennychufk.github.io/quiddel/llms.txt),
an index of these docs in Markdown, or
[llms-full.txt](https://kennychufk.github.io/quiddel/llms-full.txt), all of them in one
file.
