# Use quiddel from C++

The simulators and the path planner are a C++ library, `quiddel_sim`. The Python module
is a thin layer over it. The library uses libtorch for its tensors, so your program links
libtorch too.

## CMake

Your project must enable CUDA: `project(my_app LANGUAGES C CXX CUDA)`.

```cmake
set(QUIDDEL_BUILD_PYTHON_MODULE OFF CACHE BOOL "" FORCE)
set(BUILD_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(path/to/quiddel ${CMAKE_BINARY_DIR}/quiddel)

target_link_libraries(my_app PRIVATE quiddel_sim)
```

CMake finds libtorch through the `torch` of the active Python. Without one, pass
`-DCMAKE_PREFIX_PATH=<libtorch>`. Include paths and the ABI flag of torch reach your target
by themselves.

## Simulate

```cpp
#include "core/rigid_compound_simulator.h"

RigidCompoundSimulator sim(/*device_id=*/0, /*num_envs=*/32);
sim.set_gravity(0.0f, 0.0f, -9.81f);
// add_box, add_body, add_revolute_joint, ... as in Python
sim.finalize();
sim.step(0.005f, 10);
```

`examples/cpp/mixed_convex_viewer.cpp` is a complete program with a viewer. Build it with
`-DQUIDDEL_BUILD_VIEWER=ON`. The first configure of a build folder fetches rillfacet and
builds its graphics library, Dawn, which takes about 10 minutes and needs Ninja, git and
the X11 headers (`libx11-xcb-dev`). `-DDawn_DIR=<prefix>/lib/cmake/Dawn` reuses a Dawn you
already have.

## Plan a path

```cpp
#include "planner/planner.h"

PlannerWorld world(sim, /*max_dist=*/0.6f);
world.add_actor(chain);                       // a KinematicActor: the robot's kinematic tree

PlanParams params;
params.margin = 0.008f;                       // clearance to keep [m]
params.step = 0.01;                           // distance between checked configurations [rad]
PlanResult result = rrt_connect_plan(world, q_start, q_goal, params);
if (result.success) {
    TimedTrajectory trajectory =
        time_parameterize(result.path.data(), result.n_waypoints, world.dof(), vel_limit, acc_limit);
    trajectory.sample(t, q, qd);
}
```

`KinematicActor` describes the robot as arrays. The top of `src/planner/planner.h` explains
them, and how URDF and MJCF map to them.
[Plan and execute a robot path](path-planning.md) says what the margin guarantees and how
to run the result.

The [C++ reference](../reference/index.md) lists every call.
