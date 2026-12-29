# Contacts

How `RigidCompoundSimulator` keeps bodies apart and makes them stick or slide.
The method is AVBD ([paper](https://doi.org/10.1145/3731195),
[summary](../literature/AVBD.md)). How contacts are *found* is in
[Narrow phase](../internals/narrow-phase.md).

## In short

- Each contact point is a **row**: a constraint error $C$, a multiplier
  $\lambda$ (the force) and a penalty $K$ (a stiffness that grows).
- The force is $K C + \lambda$. It can only push, and friction is limited to
  $\mu$ times the normal force.
- $\lambda$ and $K$ carry over between steps. This is what lets about 10
  iterations hold a stack.
- Resting bodies overlap by `collision_margin` (default 10 mm) plus a residual
  that grows with the load. This is expected.

## The row

[diagram: Two overlapping bodies with their anchors, normal and tangent]

A contact stores one anchor on each body, in that body's frame, and a frame
$(n, t_1, t_2)$ with $n$ pointing from body b to body a. The errors at the start
of the step are

$$
C_0 = \begin{pmatrix}
n \cdot (x_a - x_b) + \text{margin} \\
t_1 \cdot (x_a - x_b) \\
t_2 \cdot (x_a - x_b)
\end{pmatrix}
$$

The margin is added, so the normal row is satisfied when the bodies overlap by
exactly that much. Bodies at rest therefore stay in contact, instead of
flickering between touching and not.

During the step the error is linearized around the start pose:

$$ C = (1 - \alpha)\, C_0 + J\, \Delta x $$

$\alpha$ (0.99) is the **stabilization**: only 1 % of the initial error is
corrected per step. A deep overlap is pushed out gently instead of exploding.

## One step

[diagram: Detect, warm start, then primal and dual repeated, then velocity]

1. **Detect.** Find contacts, their frames and $C_0$.
2. **Warm start.** Match each contact to one of the previous step, and inherit
   its $\lambda \leftarrow \alpha\gamma\lambda$ and $K \leftarrow \gamma K$.
3. **Primal.** Move each body, one color at a time, by solving a 6×6 system for
   its inertia plus all its rows. Bodies of one color share no row.
4. **Dual.** With the bodies fixed, update every contact:

   $$
   F = K C + \lambda, \qquad
   \lambda \leftarrow \operatorname{clamp}(F), \qquad
   K \leftarrow \min(K + \beta |C|,\ K_{\max})
   $$

   Steps 3 and 4 repeat for each iteration.
5. **Velocity.** Take it from the change in pose.

Because $\lambda$ remembers the load between steps, a contact can hold a heavy
body while $K$ stays moderate.

## Why some overlap remains

The warm start scales $\lambda$ by $\alpha\gamma \approx 0.989$, so each step
loses about 1 % of the force. The $N$ iterations put it back through $K C$, and
that needs an error to work with. The two balance at

$$
|C_0| \approx \frac{(1 - \alpha\gamma)\, F}{N K (1 - \alpha)}
$$

A 1000 kg box on four contacts settles at 26 mm of overlap: the 10 mm margin and
a 16 mm residual. A stiffer row, from a larger $\beta$ or more iterations, leaves
less. Joints have the same residual, which is why they have their own
`set_joint_alpha`, `set_joint_gamma` and `set_joint_beta`.

## Try it

A block resting on the ground, reduced to one row in one dimension. This runs the
same update as the kernels and matches the simulator to within 1 %
(`tests/test_docs_demo.py`).

Things to look for:

- **The first steps sink.** $K$ starts at 1 N/m and has to ramp up. The overlap
  peaks at about 110 mm with the defaults, then recovers.
- **It settles above the margin**, by the residual of the previous section.
- **More mass sinks deeper, and a larger β sinks less.** β is `set_beta`'s first
  argument.
- **The force is right even though the overlap is not zero.** It converges to the
  weight.

In the simulator, a 1000 kg box after 400 steps reads 9809 N in `contact_forces`
against a weight of 9810 N.

## Friction

[diagram: The tangential force is kept inside a disk and scaled back outside it]

The tangent rows use the same force $K C + \lambda$, limited to $\mu |F_n|$. The
pair's coefficient is $\mu = \sqrt{\mu_a \mu_b}$.

- **Stick:** the force is inside the limit. $\lambda$ holds the contact and $K$
  keeps ramping. If the tangential error is also below 10 µm, the contact is
  marked `stick` and keeps its anchors in the next step, so it does not creep.
- **Slide:** the force is scaled back to the limit.

[3D clip: Eleven boxes sliding to a stop, one after the other.](https://raw.githubusercontent.com/kennychufk/public-assets/main/quiddel/friction-slide.rfclip)

## Matching contacts between steps

A contact is matched by its **feature key**, which names the faces and edges that
made it. A match inherits $\lambda$ and $K$ if:

- it belongs to the same two pieces and has the same key, and
- its normal turned by less than 45°.

The friction part of $\lambda$ is written in the tangents, so those are carried
over too. Anything unmatched starts cold, with $\lambda = 0$ and $K = 1$. So does
every contact of an env that `reset_envs` just restarted.

## Tuning

| Symptom | Try |
|---|---|
| Heavy bodies sink on impact | Larger `beta_lin`, or more iterations |
| Visible overlap at rest | Smaller `collision_margin`, larger `beta_lin`, or more iterations |

## In the code

| What | Where |
|---|---|
| Primal rows | `rsim_primal_body` in `src/core/rigid_simulator_kernels.cu` |
| Dual update, friction limit, `stick` | `rsim_contact_dual_row`, same file |
| Matching | `inherit_contact_state` in `src/core/rigid_compound_narrowphase.cu` |
| Defaults | `RigidSimParams` in `src/core/rigid_simulator_types.h` |
