# Build a batched RL environment

`RigidCompoundSimulator(num_envs=E)` steps E copies of one scene together. Every env has
the same bodies and joints, but its own state, actions and parameters. Everything stays on
the GPU, so a policy in PyTorch reads observations and writes actions without a copy.

## The loop

An arm on a hinge, in 1024 envs. Each env gets its own target and its own mass:

```python
import torch
from quiddel import RigidCompoundSimulator

E = 1024
sim = RigidCompoundSimulator(device_id=0, num_envs=E)
sim.set_gravity(0, 0, -9.81)
base = sim.add_box([0.1, 0.1, 0.1], density=0.0, position=[0, 0, 1.0], pinned=True)
arm = sim.add_box([0.4, 0.05, 0.05], density=1000.0, position=[0.25, 0, 1.0])
sim.add_revolute_joint(base, arm, anchor_a=[0.05, 0, 0],
                       anchor_b=[-0.2, 0, 0], axis_a=[0, 1, 0])
sim.finalize()

sim.joint_drive_kp[:] = 200.0
sim.joint_drive_kd[:] = 10.0
sim.joint_drive_tau_max[:] = 50.0

position = sim.translations.view(E, -1, 3)
rotation = sim.rotations.view(E, -1, 4)
start = position.clone(), rotation.clone()
age = torch.zeros(E, device="cuda")

for _ in range(1000):
    action = torch.rand(E, 1, device="cuda") * 2 - 1       # your policy
    sim.joint_drive_target[:] = action
    for _ in range(4):                                     # 4 physics steps per action
        sim.step(0.005, 10)
    observation = torch.cat([sim.joint_angles, sim.joint_velocities], dim=1)
    reward = -(sim.joint_angles - action).abs().sum(dim=1)

    age += 1
    done = age >= 200
    if done.any():
        position[done], rotation[done] = start[0][done], start[1][done]
        scale = torch.empty(E, device="cuda").uniform_(0.8, 1.2)
        sim.density_scale[done, arm] = scale[done]
        reset = done.int()
        sim.reset_envs(reset)
        age[done] = 0
```

## State

E is the number of envs, B the bodies and J the joints of **one** env.

| Read | Shape | |
|---|---|---|
| `translations`, `rotations` | `[E*B, 3]`, `[E*B, 4]` | Centers of mass and xyzw quaternions, world frame |
| `velocities_lin`, `velocities_ang` | `[E*B, 3]` | World frame |
| `joint_angles`, `joint_velocities` | `[E, J]` | Unwrapped angles: they go on past ±π |
| `joint_drive_tau` | `[E, J]` | Torque of each motor |

- Body tensors are flat. Env `e`, body `b` is row `e * B + b`; `.view(E, -1, 3)` separates
  them.
- All envs share the same origin. They do not see each other, so there is no need to space
  them out. Do it only for display.
- The tensors are views of the simulator's memory. `.clone()` what you keep, for example in
  a replay buffer.

## Actions

Write before `step()`:

- `joint_drive_target` for servos. [Joints and drives](joints-and-drives.md) explains the
  gains and limits.
- `external_force` and `external_torque`, `[E, B, 3]` in the world frame, for thrusters or
  random pushes. They keep acting until you overwrite them.

## Reset

Order matters:

1. **Write the new poses** of the envs that restart.
2. **Call `reset_envs(mask)`** with an int32 mask, 1 for reset. It sets their velocities to
   zero, and clears multipliers and contacts, so nothing of the last episode acts on the
   next one. The other envs are not touched.
3. **Set the drive targets** to the new start pose. Otherwise the servo pulls the arm back
   to the old target at full torque.

To start episodes in the middle of a task instead, [load a saved env](env-snapshots.md).

## Randomize

These have one value per env. Write them in place, at any time:

| Parameter | Shape | |
|---|---|---|
| `friction` | `[E, B]` | A contact uses $\sqrt{\mu_a \mu_b}$ |
| `density_scale` | `[E, B]` | Scales mass and inertia together |
| `joint_drive_kp`, `_kd`, `_tau_max` | `[E, J]` | Servo gains and torque limit |
| `joint_limit_lo`, `_hi`, `joint_armature` | `[E, J]` | Joint range, rotor inertia |
| `joint_stiffness_lin`, `_ang`, `spring_stiffness` | `[E, J]`, `[E, S]` | Soft joints, springs |

`set_joint_geometry` also varies where hinges sit. It needs
`enable_joint_geometry_per_env()`. Body shapes, the number of bodies, gravity and the solver
settings are the same in every env.

## Contacts

| Read | Shape | |
|---|---|---|
| `contact_counts` | `[E, B, B]` | Contact points between bodies `a > b` |
| `contact_forces` | `[E, B, B]` | Normal force between bodies `a > b` [N] |
| `contact_wrench` | `[E, B, B, 6]` | Force and torque on `a` from `b`, friction included. Computed when you read it |

```python
touching = sim.contact_counts[:, b, a] > 0        # [E]; b > a
```

Jointed and ignored pairs never touch. The tensors are dense in B, and reading them raises an error if the scene is too large.
After a reset they still hold the last step until you step again.

## How fast

One physics step at 10 iterations on an RTX 5070 Ti, measured with
`examples/bench_multienv.py`:

| Scene | 256 envs | 1024 envs | 4096 envs | Env steps per second at 4096 |
|---|---|---|---|---|
| UR5e holding a pose, 6 motors | 0.15 ms | 0.20 ms | 0.43 ms | 9.6 million |
| 13 mixed shapes in a cup | 0.28 ms | 0.55 ms | 1.57 ms | 2.6 million |

- **Use many envs.** A small batch leaves the GPU idle: 16 times the envs cost 3 to 6 times
  as much here.
- **Do not wait for the GPU in the loop.** `.item()`, `.cpu()` and `done.any()` all do. One
  such call per action is fine, one per physics step is not.
- **Fewer iterations** are cheaper and less accurate. [Tuning](tuning.md) shows what
  suffers.
