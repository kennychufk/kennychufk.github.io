# Deformable solver

The code behind [Deformables](../concepts/deformables.md): `src/core/simulator.cpp`,
`simulator_kernels.cu` and `src/collision/`. Read that page first. It has the energies, the
contact force and the idea of the bounds.

## A step

`step()` divides the motion of pinned vertices into substeps. Without any, it is one:

```text
substep(dt):
    update_query_radius()            how far the scene can move in this step
    detect_contacts()                at the start positions
    move pinned vertices             by as much of their way as the bounds allow
    launch_sim_forward_step()        predict: inertia target, and a first guess
    advance_initial_guess()          cut the guess to the bounds; go on while no contact closes
    recolor_with_contacts()          CPU
    for each iteration:
        for each color: launch the vertex solve
        truncate_to_bounds()
        if at least max(1, gamma_e N) vertices were cut: detect and recolor again
    update velocities
```

Reading the number of cut vertices back stalls the GPU once per iteration. So does the
convergence test of `set_ogc_convergence_tol`.

The first guess is $x + v_{prev}\,dt + g\,a\,dt^2$, where $a$ in $[0, 1]$ is the share of
gravity that the vertex followed in the last step. A resting vertex therefore starts where it
is, not where it would fall to.

## The vertex solve

`sim_vbd_solve_kernel` handles one vertex per thread and one color per launch. Adjacency
lists in CSR form give the elements of a vertex, as pairs `(element, position of the vertex in
it)`.

| Element | Stiffness block |
|---|---|
| Edge | Exact, with $l_0 / l$ limited to 1. A compressed spring would otherwise step against its force |
| Triangle | A diagonal that over-estimates the exact block by at least a factor of 2 |
| Hinge | Exact, and constant |
| Tetrahedron | Exact, without the part that can be negative |
| Contact | $F'(d)\, n n^T$. The part along the surface is negative and left out |

The proofs in `lean/QuiddelProofs/Soft/` cover these blocks.

Rigid bodies in the scene are solved with one 6×6 system each, after the vertices.

## Detection

Two trees (LBVH, [Karras 2012](https://doi.org/10.2312/EGGH/HPG12/033-037)) are built from
scratch each time, one over triangles and one over edges.

| Contact | Stored per | Mirrored per |
|---|---|---|
| Vertex, triangle | vertex | triangle |
| Edge, edge | both edges | |
| Vertex, rope edge | vertex | edge |

A contact acts on up to four vertices. Each of them must find it, which is what the mirrored
lists are for.

**Storage grows.** Lists have a fixed length per vertex or edge, 8 or 16 at first. A detection
counts what did not fit. Then the lists are enlarged and the detection runs again, so no
contact is lost.

**Two radii.** `r_query` is how far the search looks. It covers the contact radius plus the
distance that the geometry can move in the step, because a bound cannot be larger than what
was searched. `r_detect` (1.1 r, plus the motion of rigid bodies) is how close a pair must be
to be stored.

**Filters.** A mesh is always close to itself, and not every close pair is a contact:

- Elements that share a vertex are skipped. So are edges that a triangle connects.
- A vertex near an edge or corner of a triangle must be on its front side.
- When the closest point is a shared edge or corner, every element around it reports the same
  contact. Only one is kept.

These are simpler than the offset blocks of the paper:
[why](../decisions/0007-ogc-contact-filters.md). They run **after** the minimum distances are
updated, because the bounds need all geometry that is near.

**Nearly parallel edges** have no stable closest point. Their force is scaled by
$(2 - x)\,x$, with $x$ the squared cross product of the edges over 0.001 times the product of
their squared rest lengths. The factor reaches 1 at $x = 1$.

## Bounds

For a vertex $v$ with incident edges $E(v)$ and triangles $T(v)$:

$$ b_v = \gamma_p \min\left(d_v,\ \min_{e \in E(v)} d_e,\ \min_{t \in T(v)} d_t\right) $$

Each $d$ is the distance to the nearest other geometry, at most `r_query`. The bound is at
least 0.001 r. `truncate_to_bounds_kernel` measures the way from the positions of the last
**detection**, not of the last iteration, and shortens it to the bound.

## Colors

The graph joins all vertices of each element and each contact. `recolor_with_contacts`
downloads the contacts and colors the graph greedily on the CPU, after every detection. In
scenes with many contacts this is a large part of the step.

## Add a force

1. Write `accumulate_<name>` in `simulator_kernels.cu`. It adds to a force and a 3×3
   stiffness, which must stay positive semi-definite.
2. Call it from `sim_vbd_solve_kernel`, and put its data into a struct in `types.h`.
3. Add its elements to the coloring graph, or neighbors move at the same time.
