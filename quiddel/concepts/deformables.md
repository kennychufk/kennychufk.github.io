# Deformables

How `Simulator` moves cloth, ropes and soft bodies, and keeps them apart. The solver is
Vertex Block Descent ([paper](https://doi.org/10.1145/3658179)), and the contacts are Offset
Geometric Contact ([paper](https://doi.org/10.1145/3731205)). To build a scene, see
[Cloth, ropes and soft bodies](../guides/deformable-scenes.md).

## In short

- A mesh is a set of vertices with mass, held together by **elements** that act like
  springs.
- Each step looks for the positions with the lowest energy. It moves **one vertex at a
  time**, and many vertices that do not affect each other in parallel.
- Surfaces push each other away from a distance `contact_radius` on. The closer they get, the
  harder they push.
- No vertex may move further than about half the gap to the next surface before distances are
  measured again. This keeps surfaces from passing through each other.
- Contacts have no friction.

## Elements

[diagram: An edge resists stretch, a triangle stretch and shear, a hinge bending, a tetrahedron any strain]

Every element stores its rest shape and has an energy that grows as it deforms:

| Element | Energy | Parameters |
|---|---|---|
| Edge | $\tfrac12 k\,(l - l_0)^2$ | $k$ [N/m] per edge |
| Triangle | $A\left(\mu\,\lVert G\rVert^2 + \tfrac{\lambda}{2}\operatorname{tr}(G)^2\right)$ | $\mu, \lambda$ [N/m] |
| Hinge | $\tfrac12 k_{bend} \sum_{xyz} x^T Q\, x$ | $k_{bend}$ [N·m] |
| Tetrahedron | $V\left(\mu\,\lVert G\rVert^2 + \tfrac{\lambda}{2}\operatorname{tr}(G)^2\right)$ | $\mu, \lambda$ [Pa] |

$G = \tfrac12(F^T F - I)$ is the Green strain, from the deformation gradient $F$. It is zero
for any rotated rest shape, so turning a mesh costs nothing. This is the St.
Venant-Kirchhoff (StVK) material: $\mu$ resists shear and $\lambda$ a change of area or
volume. StVK gets softer under strong compression, so a soft body that is squashed flat can
turn inside out.

A hinge is a pair of triangles that share an edge. $Q$ is a fixed 4×4 matrix from the rest
shape, and the energy measures curvature. It assumes that the cloth is flat at rest: a mesh
that starts bent tries to flatten.

## One step

1. **Predict.** Where would each vertex go with only its velocity, gravity and external
   forces? Call that $\tilde x$.
2. **Detect.** Find all surfaces that are close, and how far each vertex may move.
3. **Solve.** Find the positions that minimize

   $$ \sum_v \frac{m_v}{2\,dt^2}\,\lVert x_v - \tilde x_v \rVert^2 + E_{elastic}(x) + E_{contact}(x) $$

   Each iteration visits every vertex. It takes the force $f$ and the 3×3 stiffness $H$
   from inertia and all elements and contacts of that vertex, with the others fixed, and
   moves it by $H^{-1} f$.
4. **Velocity.** Take it from the change in position.

Vertices that share an element or a contact must not move at the same time. The solver
gives them different **colors** and visits one color after the other. Contacts change, so
the colors are computed again after each detection.

Each update of a vertex is built to lower the energy, so the method tolerates large time
steps and high stiffness. With too few iterations it is **soft** rather than unstable: stiff cloth stretches,
because each iteration carries a force only to the neighbors. More iterations or a smaller
step make it stiffer.

## Contacts

Three pairs are checked: vertex against triangle, edge against edge, and vertex against the
edge of a rope. Each surface is as if wrapped in a layer of thickness $r$, the
`contact_radius`.

[diagram: The force is a straight line from r down to half of r, and then grows without limit]

With $k$ the `barrier_stiffness` and $d$ the distance, the force is

$$
F(d) = \begin{cases} k\,(r - d) & r/2 \le d < r \\ k\,r^2 / 4d & d < r/2 \end{cases}
$$

- **Between $r/2$ and $r$** it is a plain spring. Most contacts rest here: a vertex that
  carries the weight $w$ stays at $d = r - w/k$.
- **Below $r/2$** it is a barrier. It grows without limit, so no finite load closes the gap.
- The two parts meet with the same force and the same slope.

The force points along the shortest connection of the two surfaces. There is none along the
surface, so nothing holds a cloth on a slope.

### Why nothing passes through

A force alone is not enough: a fast vertex can jump over a thin cloth within one step. So
every vertex has a **bound**, the distance it may move.

[diagram: Two surfaces, each allowed to move 0.45 of the gap between them]

The bound is 0.45 (`gamma_p`) of the distance to the nearest surface. Even if both sides
move toward each other as far as they may, a tenth of the gap is left. A vertex that wants
to go further is stopped there. When at least 1 % (`gamma_e`) of the vertices were
stopped, distances are measured again and the iterations go on with new bounds.

Bounds do not cover everything:

- **Rigid bodies** in a `Simulator` have none. A fast, thin one can pass through cloth.
- **Surfaces closer than 0.002 r** get a small bound anyway, so that they do not freeze.
  They can cross.
- **Meshes that cross at the start** stay crossed.

### Moving obstacles

Pinned vertices go where you write them, but they have the same bounds. A step that has to
move them far is divided into up to 32 smaller ones, in which the free vertices get out of
the way. If the limit is reached, the obstacle stops short and goes on in the next step.
`kinematic_lag` is the distance that is left.

[3D clip: A cloth cylinder is twisted by its two ends until it wrinkles and folds onto itself.](https://raw.githubusercontent.com/kennychufk/public-assets/main/quiddel/cloth-twist.rfclip)

## In the code

| What | Where |
|---|---|
| Step | `Simulator::step`, `substep` in `src/core/simulator.cpp` |
| Elements | `accumulate_*` in `src/core/simulator_kernels.cu`, `tet_material.cuh` |
| Rest shapes, $Q$ | `src/core/cloth_init.cpp`, `tet_init.cpp` |
| Contact force | `src/collision/ogc_barrier.cuh` |
| Detection and bounds | `src/collision/ogc_contact.cu` |

[Deformable solver](../internals/deformable-solver.md) describes the kernels and data. Lean
proofs of the element formulas, the contact force and the bounds are in `lean/`.
