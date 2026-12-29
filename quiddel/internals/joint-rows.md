# Joint rows

The rows behind `add_revolute_joint`, `add_gear_constraint` and
`add_transmission`. They run in the same primal and dual loop as
[contacts](../concepts/contacts.md). The code is in
`src/core/rigid_simulator_kernels.cu`, the data in `rigid_simulator_types.h`.

$\hat u$ is a hinge's world axis, taken from body a. $\theta$ is its angle:
unwrapped, so it is continuous past ±π, and 0 at the staged pose. It must turn by
less than π in one step.

## Hinge lock

A hinge keeps the three ball-joint rows and adds a lock on the axis:

$$ C = (\hat u_b \times \hat u_a)\, a $$

with $a$ a scale factor (`torque_arm`). It is zero exactly when the axes are
parallel, whatever the angle or the staged orientation.
[Why not a rotation difference](../decisions/0002-hinge-lock.md).

## Rows on the angle

All of these act on $\theta$ and are off by default.

| Row | Behavior |
|---|---|
| **Drive**, mode 0 | A spring-damper toward the target, force limited to ±τ_max. Under load it droops by τ/kp, like a real PD servo. |
| **Drive**, mode 1 | A hard row limited to ±τ_max. It has no droop. |
| **Limit** | A one-sided stop. A negative `limit_beta` makes it a spring of that stiffness. |
| **Friction** | Coulomb friction with bound tc + mu·load. Opt-in with `enable_joint_friction()`. |
| **Armature** | Not a row: extra inertia of body b about the axis. |

Friction holds with a sticking row, like a contact. When it slips, its penalty
drops to nearly zero. A penalty left in the system matrix would brake the slide on
light links.

## Gear

$$ C = \theta_B - r\,\theta_A - c_0 $$

A hard row, active in both directions. The master hinge gets the torque $r\lambda$
and the follower $-\lambda$, so a blocked follower stalls the master. The row
touches three bodies in a serial chain and four otherwise. All of them get
different colors.

Closed loops such as a four-bar need no special row: connect the bodies with
ordinary hinges.

## Transmission

A cable over up to four hinges, pulled by a servo:

$$
s = o + \sum_k \left(c_k \theta_k + c'_k \theta_k^2\right), \qquad
F = \operatorname{clip}\left(K (y - s) - k_d \dot s,\ F_{lo},\ F_{max}\right)
$$

Hinge $k$ gets the torque $F\, \partial s / \partial \theta_k$. The stiffness $K$
is used directly, without a ramp or a multiplier, so the row has no dual update.
Its matrix term is kept while the force is at $F_{max}$ and dropped while the cable
is slack.

**Servo-side friction** (`transmission_band_mu`) models the gearbox. The servo
then needs more force to pull than to hold. With `transmission_servo_stiffness` at
0, the friction state follows the commanded travel. Above 0, the row becomes two
springs in series with the friction between them, at the servo horn. Then the horn
stays put when the command backs off, and the cable force holds.

The servo horn's own inertia is not modeled.

## Per-env geometry

After `enable_joint_geometry_per_env()`, anchors, axes and angle references have
one copy per env. The readers index them with `e * geo_stride + j`, where
`geo_stride` is 0 while they are shared.

It cost 5.5 % of the physics step on a tendon-driven hand with an arm (4096 envs,
RTX 5070 Ti). The cost is memory: the shared set fits in L1, the copies do not.
[Other layouts were not faster](../decisions/0005-hinge-angle-cache.md).

## Very light links

Finger links of about 1e-6 kg·m² need care:

- **Use soft limits** (negative `limit_beta`, about 50 N·m/rad). The multiplier of
  a hard stop can grow without bound when the next link has to move too.
- **Slow the gear ramp** (`beta=1e4`) when the follower can rest on its limit.
- **Do not park a joint exactly on its limit** when a gear row drives it. Leave
  about 5 mrad.
- **Leave the articulation solve off** with gear or transmission rows on such
  links. It can diverge.
- **Ramp large commands.** A step command at full torque can diverge at
  dt = 2 ms.
