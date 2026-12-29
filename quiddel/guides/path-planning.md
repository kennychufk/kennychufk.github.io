# Plan and execute a robot path

`quiddel.planning` finds collision-free joint paths in a static scene, using the
simulator's GPU distance query. It runs RRT-Connect with shortcut smoothing.

## Plan

`sim` is a finalized `RigidCompoundSimulator` with the robot in it. Obstacles are pinned
bodies. `num_envs` is the number of configurations checked at once; 32 is a good default.
`handle` describes the robot: `make_planner_world` reads its `sim`, `name`, `body0` (first
body), `base_tf` (`pos` and wxyz `quat` of the base) and `extras["chain"]`, the kinematic tree
as a dict of arrays. The [C++ guide](use-from-cpp.md#plan-a-path) says where that is defined.

```python
from quiddel.planning import make_planner_world, time_parameterize

world = make_planner_world(sim, [handle], max_dist=0.6)
path = world.plan(q_start, q_goal, margin=0.008, step=0.01, seed=0)
if path is None:
    ...                                   # nothing found within max_iters
trajectory = time_parameterize(path, vel_limit, acc_limit)
t, q, qd = trajectory.sample_dense(0.002)
```

The result is the same for the same seed. `plan` raises if the start or goal is in
collision or outside the joint limits.

## What the margin guarantees

Clearance is at least `margin` **at samples `step` apart** along the path. Between
samples it can dip by up to $\frac{step}{2}\sqrt{\sum r_i^2}$, with $r_i$ the reach from the
axis of joint $i$. For a UR5e without a tool that is 7.6 mm at `step=0.01` and 38 mm at 0.05.
A margin below the dip does not rule out a collision.

Two more things to know about clearance:

- Jointed pairs, ignored pairs and pairs of two pinned bodies are not checked.
- A clearance of -1 means too many candidate pairs. Treat it as a collision.

The planner knows geometry only. The simulated or real arm also sags and lags, and
no margin for that has been measured yet.

## Keep an axis upright

To carry an open container, keep an axis of the last body within a cone around a
world direction:

```python
import numpy as np
from quiddel.planning import axis_body_for_world

axis = axis_body_for_world(world, q_start)        # the axis pointing up now
path = world.plan(q_start, q_goal, margin=0.008, step=0.01,
                  hold_axis_body=axis, hold_axis_world=(0, 0, 1),
                  hold_tol=np.deg2rad(8))
```

The start and the goal must satisfy the hold. Such paths have many waypoints, and
the timing stops at each one, so they run slowly. Do not thin them out: the hold
is only checked along the path as returned.

## Run it on a real arm

The guarantees hold for **straight lines in joint space between the waypoints**.
An executor that stays on them keeps the guarantees.

| Command (UR) | Safe? |
|---|---|
| `servoJ`, streaming `sample_dense` | Yes. The samples lie on the path. |
| `moveJ` with blend radius 0 | Yes. It stops at each waypoint. |
| `moveJ` with a blend | Only if the radius is below the margin, and `hold_tol` is a degree or two tighter than the task needs. |
| `moveL`, `moveP`, `servoC` | **No.** They take a different path. |

`servoJ` ignores its speed arguments, so the limits come from `time_parameterize`.

While it runs, check the measured tilt with `world.axis_tilt` and stop above the
tolerance. If the robot's base is not level, pass the measured vertical as
`hold_axis_world`.

## Design notes

- **One speed profile per segment**, shared by all joints. A profile per joint
  would leave the straight line in the middle of a segment.
- **CUDA only.** There is no CPU collision path.
- **Any robot format.** The planner takes a kinematic chain as arrays. The contract
  is at the top of `src/planner/planner.h`.
