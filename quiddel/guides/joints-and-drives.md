# Joints and drives

How to connect the bodies of a `RigidCompoundSimulator` and move them. All joints are
added before `finalize()`.

## Joints

| Joint | Call | Leaves free |
|---|---|---|
| Ball | `add_joint(a, b, anchor_a, anchor_b)` | All rotation |
| Weld | the same with `stiffness_ang=1e30` | Nothing |
| Hinge | `add_revolute_joint(a, b, anchor_a, anchor_b, axis_a)` | Rotation about the axis |
| Spring | `add_spring(a, b, anchor_a, anchor_b, stiffness)` | Everything; it only pulls and pushes |

- **Anchors are in body frames**, measured from the center of mass. Body `-1` is the world.
- **Stage the bodies where the joint wants them.** The hinge angle is 0 at the staged pose.
  A weld drives the two rotations to be *equal*, so stage both bodies with the same
  rotation.
- **Jointed bodies do not collide** with each other. For other pairs, such as links two
  joints apart, call `ignore_collision(a, b)`.
- **Joints are numbered from 0** in the order they are added, all types together. That
  number is the column in every `[E, J]` tensor.
- A stiffness below 1e20 makes a joint a spring of that stiffness.
- `fracture_force` breaks the joint above that force. `reset_envs` repairs it.

## Motors

A hinge gets a servo once its gain and its torque limit are set:

```python
sim.joint_drive_kp[:, j] = 200.0         # [N m / rad]
sim.joint_drive_kd[:, j] = 10.0          # [N m s / rad]
sim.joint_drive_tau_max[:, j] = 50.0     # [N m]; 0 = off, the default
sim.joint_drive_target[:, j] = 0.5       # [rad]
```

$$ \tau = \operatorname{clamp}\left(k_p (\theta_{target} - \theta) - k_d \dot\theta,\ \pm\tau_{max}\right) $$

Like a real servo, it needs an error to make torque. An arm that needs 2 N·m to hold
against gravity stands off by 2 / 200 = 10 mrad. Two ways to deal with that:

- Accept it. The droop is the same in MuJoCo and on hardware with the same gains.
- `joint_drive_mode[:, j] = 1` holds the target exactly, as long as `tau_max` is enough.

`joint_drive_tau` reads the torque that acts. A drive with `kp = 0` and `kd > 0` is a
damper, for a passive door or handle. It needs `tau_max > 0` too.

`joint_armature` adds the inertia of a geared motor, $I_{rotor} \cdot ratio^2$.

## Limits

`joint_limit_lo` and `joint_limit_hi` are stops [rad], off by default. The angle is
unwrapped, so limits beyond ±π work.

A stop is hard unless `joint_limit_beta` is negative. Then it is a spring of that stiffness
[N·m/rad]. Use that on finger links of about 1e-6 kg·m² and below, where a hard stop can
become unstable.

## Coupled joints

- **Gears:** `add_gear_constraint(master, follower, ratio, offset)` keeps
  $\theta_{follower} = ratio \cdot \theta_{master} + offset$. Torque passes both ways, so a
  blocked follower stalls the master. This is what a URDF *mimic* joint is.
- **Tendons:** `add_transmission(joints, coeffs, ...)` pulls on 1 to 4 hinges with a force
  that depends on the tendon's length. With `force_lo = 0` it only pulls and can go slack.
  Command it with `transmission_target`.
- **Friction:** call `enable_joint_friction()`, then set `joint_friction_tc` (constant
  torque) and `joint_friction_mu` (per unit of tendon load).

[Joint rows](../internals/joint-rows.md) has the equations.

## Keep an arm stiff

At the default settings joints give way sideways under load. The joint angles do not show
it, but the tool is lower than forward kinematics says. Long arms need stiffer joints:

```python
sim.set_joint_beta(1e6, 1e8)       # joints only; contacts keep set_beta
sim.set_joint_alpha(0.95)
sim.set_joint_gamma(1.0)
```

For a UR5e stretched out level (dt = 2 ms, 10 iterations), this lowers the error at the tool
from 16 mm to 0.15 mm after 10 s. Do not go much higher:

- From `beta_ang` = 1e10 on, the lock is so stiff that float32 loses the motor torque, and
  the arm drifts.
- From `beta_lin` = 1e7 on, links that touch by mistake push the joints instead of giving
  way.

For long chains of stiff joints, or few iterations, see the
[articulation solve](../internals/articulation-solve.md).

## Read the forces in a joint

For hard joints (`stiffness` above 1e20):

- `joint_lambda_lin` is the force through the joint [N], in the world frame.
- `joint_lambda_ang * joint_torque_arm[:, None]` is the moment [N·m]. It leaves out the
  motor, which is in `joint_drive_tau`.
