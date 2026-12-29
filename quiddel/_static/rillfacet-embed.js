var e=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform sampler2DShadow shadow_map;
uniform sampler2D ao_tex;
uniform sampler2D matcap_tex;
uniform sampler2D colormaps;
uniform sampler2D env_tex;
struct Surface {
vec3 albedo;
vec3 n;
vec3 v;
vec3 p;
float ao;
float shadow;
float metallic;
float roughness;
};
vec3 value_color(float value, vec2 range, float row) {
float t = (value - range.x) / max(range.y - range.x, 1e-20);
vec2 uv = vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, (row + 0.5) / float(textureSize(colormaps, 0).y));
return textureLod(colormaps, uv, 0.0).rgb;
}
float sample_ao() {
return mix(1.0, texelFetch(ao_tex, ivec2(gl_FragCoord.xy), 0).r, frame.style.x);
}
float sample_shadow(vec3 p, vec3 n) {
if (frame.style.z < 0.5) return 1.0;
vec4 lp = frame.light_view_proj * vec4(p + n * 0.01, 1.0);
vec2 uv = lp.xy * 0.5 + 0.5;
if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || lp.z > 1.0) return 1.0;
vec2 texel = 1.0 / vec2(textureSize(shadow_map, 0));
float lit = 0.0;
for (int y = -1; y <= 1; y++)
for (int x = -1; x <= 1; x++)
lit += textureLod(shadow_map, vec3(uv + vec2(x, y) * texel, lp.z - 0.0015), 0.0);
return mix(1.0, lit / 9.0, frame.sun_dir.w);
}
vec2 env_uv(vec3 d) {
float phi = atan(d.y, d.x) + frame.env.x;
float theta = acos(clamp(d.z, -1.0, 1.0));
return vec2(phi / (2.0 * PI) + 0.5, theta / PI);
}
vec3 env_irradiance(vec3 n) {
float c = cos(frame.env.x);
float s = sin(frame.env.x);
vec3 d = vec3(c * n.x - s * n.y, s * n.x + c * n.y, n.z);
vec3 r = frame.sh[0].rgb * 0.886227;
r += frame.sh[1].rgb * (1.023328 * d.y) + frame.sh[2].rgb * (1.023328 * d.z) + frame.sh[3].rgb * (1.023328 * d.x);
r += frame.sh[4].rgb * (0.858086 * d.x * d.y) + frame.sh[5].rgb * (0.858086 * d.y * d.z);
r += frame.sh[6].rgb * (0.247708 * (3.0 * d.z * d.z - 1.0));
r += frame.sh[7].rgb * (0.858086 * d.x * d.z) + frame.sh[8].rgb * (0.429043 * (d.x * d.x - d.y * d.y));
return max(r, vec3(0.0));
}
uniform bool sliced;
bool clipped(vec3 p) {
return sliced && dot(frame.slice.xyz, p) > frame.slice.w;
}
#if defined(STYLE_MATCAP)
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
vec4 m = textureLod(matcap_tex, vec2(n.x, -n.y) * 0.485 + 0.5, 0.0);
vec3 tint = mix(vec3(1.0), s.albedo * 1.6, frame.style2.x);
float occlusion = s.ao * mix(0.6, 1.0, s.shadow);
return (m.rgb * tint + vec3(m.a)) * occlusion;
}
#elif defined(STYLE_PBR)
vec3 env_brdf(vec3 f0, float roughness, float n_dot_v) {
const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
vec4 r = roughness * c0 + c1;
float a004 = min(r.x * r.x, exp2(-9.28 * n_dot_v)) * r.x + r.y;
vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
return f0 * ab.x + ab.y;
}
vec3 shade(Surface s) {
float n_dot_v = max(dot(s.n, s.v), 1e-4);
vec3 f0 = mix(vec3(0.04), s.albedo, s.metallic);
vec3 diffuse = s.albedo * (1.0 - s.metallic) * env_irradiance(s.n);
float lod = sqrt(s.roughness) * frame.env.z;
vec3 reflected = textureLod(env_tex, env_uv(reflect(-s.v, s.n)), lod).rgb;
vec3 specular = reflected * env_brdf(f0, s.roughness, n_dot_v);
float occlusion = s.ao * mix(0.35, 1.0, s.shadow);
return (diffuse + specular) * occlusion * frame.env.y;
}
#elif defined(STYLE_TECHNICAL)
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
float t = dot(n, normalize(vec3(-0.40, 0.60, 0.70))) * 0.5 + 0.5;
float k = frame.style2.x;
float contrast = frame.style2.y;
vec3 cool = s.albedo * (1.0 - 0.45 * contrast) * pow(vec3(0.90, 0.96, 1.10), vec3(k));
vec3 warm = s.albedo * (1.0 + 0.10 * contrast) * pow(vec3(1.06, 1.02, 0.92), vec3(k));
float occlusion = mix(0.7, 1.0, s.ao) * mix(0.75, 1.0, s.shadow);
return mix(cool, warm, t) * occlusion;
}
#else
float wrap_diffuse(vec3 n, vec3 l, float wrap) {
return max((dot(n, l) + wrap) / (1.0 + wrap), 0.0);
}
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
vec3 key = normalize(vec3(-0.45, 0.60, 0.66));
vec3 fill = normalize(vec3(0.80, 0.05, 0.60));
vec3 rim = normalize(vec3(0.10, 0.45, -0.89));
float wrap = frame.style2.y;
float diffuse = 0.80 * wrap_diffuse(n, key, wrap)
+ 0.30 * wrap_diffuse(n, fill, wrap)
+ 0.25 * max(dot(n, rim), 0.0);
float sky = s.n.z * 0.5 + 0.5;
float ambient = frame.style2.z * mix(0.55, 1.0, sky);
vec3 h = normalize(key + vec3(0.0, 0.0, 1.0));
float spec = pow(max(dot(n, h), 0.0), 60.0) * frame.style2.x;
float occlusion = s.ao * mix(0.55, 1.0, s.shadow);
return s.albedo * (ambient + diffuse) * occlusion + vec3(spec) * occlusion;
}
#endif
in vec3 v_world;
in vec3 v_normal;
#ifdef MESH
in float v_value;
uniform uint color_mode;
uniform vec2 scalar_range;
uniform float cmap_row;
#endif
flat in vec3 v_color;
flat in uvec4 v_ids;
flat in uint v_face_flags;
in vec3 v_bary;
uniform vec4 material;
#ifdef OIT
layout(location = 0) out vec4 accum;
layout(location = 1) out vec4 weight;
#else
out vec4 color;
#endif
vec3 base_albedo() {
#ifdef MESH
if (color_mode != 0u) return value_color(v_value, scalar_range, cmap_row);
#endif
return v_color;
}
float edge_coverage(vec3 bary_width, float width_px) {
vec3 d = v_bary / max(bary_width, vec3(1e-6));
if ((v_face_flags & 4u) != 0u) d.z = 1e6;
if ((v_face_flags & 8u) != 0u) d.x = 1e6;
if ((v_face_flags & 16u) != 0u) d.y = 1e6;
float edge = min(d.x, min(d.y, d.z));
float w = width_px * 0.5;
return 1.0 - smoothstep(w - 0.5, w + 0.5, edge);
}
vec3 wire_color(vec3 albedo) {
if ((v_ids.w & 2u) != 0u) return (v_ids.w & 4u) != 0u ? frame.active_color.rgb : frame.select_color.rgb;
return frame.wire_mode.z > 0.5 ? albedo : frame.wire.rgb;
}
vec3 surface_color(vec3 bary_width) {
Surface s;
vec3 n = dot(v_normal, v_normal) < 1e-12 ? vec3(0.0, 0.0, 1.0) : normalize(v_normal);
s.n = gl_FrontFacing ? n : -n;
s.p = v_world;
s.v = view_dir(v_world);
s.albedo = base_albedo();
s.ao = sample_ao();
s.shadow = sample_shadow(v_world, s.n);
s.metallic = material.x;
s.roughness = material.y;
vec3 c = shade(s) * frame.style.y;
if ((v_face_flags & 1u) != 0u) c = mix(c, frame.select_color.rgb, 0.45);
if ((v_ids.w & 2u) != 0u) c = mix(c, frame.select_color.rgb, 0.15);
if (frame.wire.a > 0.0) c = mix(c, wire_color(frame.wire.rgb), edge_coverage(bary_width, frame.wire.a));
return c;
}
void main() {
vec3 bary_width = fwidth(v_bary);
#if defined(WIRE)
float cov = edge_coverage(bary_width, frame.wire.a);
vec3 albedo = base_albedo();
vec3 fill = albedo;
float fill_a = frame.wire_mode.y;
if ((v_face_flags & 1u) != 0u) {
fill = (v_face_flags & 2u) != 0u ? frame.active_color.rgb : frame.select_color.rgb;
fill_a = max(fill_a, 0.3);
}
float a = cov + fill_a * (1.0 - cov);
if (a <= 0.001 || clipped(v_world)) discard;
color = vec4(wire_color(albedo) * cov + fill * fill_a * (1.0 - cov), a);
#elif defined(OIT)
if (clipped(v_world)) discard;
float a = material.z;
float z = view_depth(gl_FragCoord.z) / 50.0;
float w = a * clamp(0.03 / (1e-5 + pow(z, 4.0)), 1e-2, 3e3);
accum = vec4(surface_color(bary_width) * a * w, a);
weight = vec4(a * w);
#else
if (clipped(v_world)) discard;
color = vec4(surface_color(bary_width), 1.0);
#endif
}
`,t=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
in vec3 v_world;
in vec3 v_normal;
flat in vec3 v_color;
flat in uvec4 v_ids;
layout(location = 0) out vec4 normal;
layout(location = 1) out uvec4 ids;
uniform bool sliced;
bool clipped(vec3 p) {
return sliced && dot(frame.slice.xyz, p) > frame.slice.w;
}
void main() {
if (clipped(v_world)) discard;
normal = vec4(to_view(gl_FrontFacing ? v_normal : -v_normal), 1.0);
ids = uvec4(v_ids.xyz, (v_ids.w >> 1u) & 1u);
}
`,n=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform bool sliced;
bool clipped(vec3 p) {
return sliced && dot(frame.slice.xyz, p) > frame.slice.w;
}
in vec3 v_world;
void main() {
if (clipped(v_world)) discard;
}
`,r=`out vec2 ndc;
void main() {
ndc = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
gl_Position = vec4(ndc, 0.0, 1.0);
}
`,i=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform sampler2DShadow shadow_map;
uniform sampler2D ao_tex;
uniform sampler2D matcap_tex;
uniform sampler2D colormaps;
uniform sampler2D env_tex;
struct Surface {
vec3 albedo;
vec3 n;
vec3 v;
vec3 p;
float ao;
float shadow;
float metallic;
float roughness;
};
vec3 value_color(float value, vec2 range, float row) {
float t = (value - range.x) / max(range.y - range.x, 1e-20);
vec2 uv = vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, (row + 0.5) / float(textureSize(colormaps, 0).y));
return textureLod(colormaps, uv, 0.0).rgb;
}
float sample_ao() {
return mix(1.0, texelFetch(ao_tex, ivec2(gl_FragCoord.xy), 0).r, frame.style.x);
}
float sample_shadow(vec3 p, vec3 n) {
if (frame.style.z < 0.5) return 1.0;
vec4 lp = frame.light_view_proj * vec4(p + n * 0.01, 1.0);
vec2 uv = lp.xy * 0.5 + 0.5;
if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || lp.z > 1.0) return 1.0;
vec2 texel = 1.0 / vec2(textureSize(shadow_map, 0));
float lit = 0.0;
for (int y = -1; y <= 1; y++)
for (int x = -1; x <= 1; x++)
lit += textureLod(shadow_map, vec3(uv + vec2(x, y) * texel, lp.z - 0.0015), 0.0);
return mix(1.0, lit / 9.0, frame.sun_dir.w);
}
vec2 env_uv(vec3 d) {
float phi = atan(d.y, d.x) + frame.env.x;
float theta = acos(clamp(d.z, -1.0, 1.0));
return vec2(phi / (2.0 * PI) + 0.5, theta / PI);
}
vec3 env_irradiance(vec3 n) {
float c = cos(frame.env.x);
float s = sin(frame.env.x);
vec3 d = vec3(c * n.x - s * n.y, s * n.x + c * n.y, n.z);
vec3 r = frame.sh[0].rgb * 0.886227;
r += frame.sh[1].rgb * (1.023328 * d.y) + frame.sh[2].rgb * (1.023328 * d.z) + frame.sh[3].rgb * (1.023328 * d.x);
r += frame.sh[4].rgb * (0.858086 * d.x * d.y) + frame.sh[5].rgb * (0.858086 * d.y * d.z);
r += frame.sh[6].rgb * (0.247708 * (3.0 * d.z * d.z - 1.0));
r += frame.sh[7].rgb * (0.858086 * d.x * d.z) + frame.sh[8].rgb * (0.429043 * (d.x * d.x - d.y * d.y));
return max(r, vec3(0.0));
}
in vec2 ndc;
vec3 unproject(vec2 p, float z) {
vec4 h = frame.inv_view_proj * vec4(p, z, 1.0);
return h.xyz / h.w;
}
bool is_background() {
return frame.grid_plane.y > 0.5;
}
struct PlaneHit {
vec3 pos;
vec2 uv;
float t;
float depth;
float facing;
};
PlaneHit plane_hit() {
vec3 o = frame.camera_pos.xyz;
vec3 d = normalize(unproject(ndc, 0.001) - o);
if (is_ortho()) {
o = unproject(ndc, 1.0);
d = -normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
}
int n = int(frame.grid_plane.x);
PlaneHit h;
h.facing = abs(d[n]);
h.t = (frame.grid_params.x - o[n]) / (abs(d[n]) < 1e-20 ? 1e-20 : d[n]);
h.pos = o + d * h.t;
h.uv = vec2(h.pos[int(frame.grid_plane.z)], h.pos[int(frame.grid_plane.w)]);
vec4 clip = frame.view_proj * vec4(h.pos, 1.0);
h.depth = is_background() ? 1e-7 : clamp(clip.z / clip.w, 0.0, 1.0);
return h;
}
#ifdef PREPASS
layout(location = 0) out vec4 normal;
layout(location = 1) out uvec4 ids;
void main() {
PlaneHit g = plane_hit();
if (g.t <= 0.0 || is_background()) discard;
normal = vec4(to_view(vec3(0.0, 0.0, 1.0)), 1.0);
ids = uvec4(GROUND_ID, 0u, 0u, 0u);
gl_FragDepth = g.depth;
}
#else
out vec4 color;
float lines(vec2 p, vec2 dp, float spacing, float width_px) {
vec2 coord = p / spacing;
vec2 w = max(dp / spacing, vec2(1e-8));
vec2 dist = abs(fract(coord - 0.5) - 0.5) / w;
vec2 keep = smoothstep(vec2(2.5), vec2(7.0), 1.0 / w);
vec2 cov = (1.0 - smoothstep(vec2(width_px * 0.5 - 0.5), vec2(width_px * 0.5 + 0.5), dist)) * keep;
return max(cov.x, cov.y);
}
float axis_line(float v, float width_px) {
float d = abs(v) / max(fwidth(v), 1e-8);
return 1.0 - smoothstep(width_px * 0.5 - 0.5, width_px * 0.5 + 0.5, d);
}
void main() {
PlaneHit g = plane_hit();
vec2 duv = fwidth(g.uv);
float footprint = max(length(duv), 1e-8);
float level = log2(footprint * 12.0) / log2(10.0);
float base = pow(10.0, floor(level));
float fade = fract(level);
float wa = frame.grid_minor.a * 0.5;
float wb = frame.grid_minor.a;
float wc = frame.grid_major.a;
float a0 = lines(g.uv, duv, base, 1.0) * wa * (1.0 - fade);
float a1 = lines(g.uv, duv, base * 10.0, 1.0) * mix(wb, wa, fade);
float a2 = lines(g.uv, duv, base * 100.0, 1.25) * mix(wc, wb, fade);
float a3 = lines(g.uv, duv, base * 1000.0, 1.25) * wc * fade;
float au = axis_line(g.uv.y, 2.0);
float av = axis_line(g.uv.x, 2.0);
if (g.t <= 0.0 && !is_background()) discard;
float vis = frame.grid_params.z;
if (!is_background()) {
float horizon = smoothstep(0.03, 0.3, g.facing);
float far = 1.0 - smoothstep(0.5, 1.0, length(g.pos - frame.camera_pos.xyz) / frame.grid_params.y);
vis *= horizon * far;
}
float minor = max(a0, a1);
float major = max(a2, a3);
vec3 rgb = major >= minor ? frame.grid_major.rgb : frame.grid_minor.rgb;
float a = max(minor, major) * vis;
if (au * frame.axis_u.a * vis > a) {
rgb = frame.axis_u.rgb;
a = au * frame.axis_u.a * vis;
}
if (av * frame.axis_v.a * vis > a) {
rgb = frame.axis_v.rgb;
a = av * frame.axis_v.a * vis;
}
float shade_a = 0.0;
if (frame.grid_params.w > 0.5 && !is_background()) {
float lit = sample_shadow(g.pos, vec3(0.0, 0.0, 1.0)) * sample_ao();
shade_a = (1.0 - lit) * 0.75 * smoothstep(0.0, 0.1, g.facing);
}
color = vec4(rgb * a, a + shade_a * (1.0 - a));
gl_FragDepth = g.depth;
}
#endif
`,a=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform sampler2D depth_tex;
#ifdef BLUR
uniform sampler2D ao_raw;
#else
uniform sampler2D normal_tex;
#endif
out vec4 color;
vec3 view_pos(ivec2 px) {
float d = texelFetch(depth_tex, px, 0).r;
vec2 uv = (vec2(px) + 0.5) * frame.viewport.zw;
vec4 v = frame.inv_proj * vec4(uv * 2.0 - 1.0, max(d, 1e-7), 1.0);
return v.xyz / v.w;
}
#ifdef BLUR
void main() {
ivec2 px = ivec2(gl_FragCoord.xy);
ivec2 size = textureSize(ao_raw, 0);
float z0 = view_pos(px).z;
float sum = 0.0;
float weight = 0.0;
for (int y = -1; y <= 2; y++)
for (int x = -2; x <= 1; x++) {
ivec2 q = clamp(px + ivec2(x, y), ivec2(0), size - 1);
float w = 1.0 / (1e-4 + abs(view_pos(q).z - z0) / max(abs(z0), 1e-3) * 50.0 + 1.0);
sum += texelFetch(ao_raw, q, 0).r * w;
weight += w;
}
color = vec4(vec3(sum / weight), 1.0);
}
#else
const int SAMPLES = 16;
const float TURNS = 7.0;
void main() {
color = vec4(1.0);
ivec2 px = ivec2(gl_FragCoord.xy);
ivec2 size = textureSize(depth_tex, 0);
if (texelFetch(depth_tex, px, 0).r <= 0.0) return;
vec3 p = view_pos(px);
vec3 n = texelFetch(normal_tex, px, 0).xyz;
float radius = frame.ao.x;
float scale = frame.viewport.y * frame.proj[1][1] * 0.5;
float radius_px = is_ortho() ? radius * scale : radius * scale / max(-p.z, 1e-4);
if (radius_px < 1.0) return;
int tile = (px.x & 3) + 4 * ((size.y - 1 - px.y) & 3);
float spin = float((tile * 7) % 16) / 16.0 * 2.0 * PI;
float r2 = radius * radius;
float sum = 0.0;
for (int i = 0; i < SAMPLES; i++) {
float alpha = (float(i) + 0.5) / float(SAMPLES);
float angle = alpha * TURNS * 2.0 * PI + spin;
ivec2 offset = ivec2(vec2(cos(angle), sin(angle)) * alpha * min(radius_px, 120.0));
ivec2 q = clamp(px + ivec2(offset.x, -offset.y), ivec2(0), size - 1);
if (texelFetch(depth_tex, q, 0).r <= 0.0) continue;
vec3 v = view_pos(q) - p;
float vv = dot(v, v);
float vn = dot(v, n);
float f = max(r2 - vv, 0.0);
sum += f * f * f * max((vn - frame.ao.y * radius) / (0.01 * r2 + vv), 0.0);
}
float ao = max(0.0, 1.0 - sum * frame.ao.z * 5.0 / (r2 * r2 * r2 * float(SAMPLES)));
color = vec4(vec3(ao), 1.0);
}
#endif
`,o=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform sampler2D color_tex;
uniform usampler2D id_tex;
uniform sampler2D depth_tex;
uniform sampler2D normal_tex;
#ifdef OIT
uniform sampler2D accum_tex;
uniform sampler2D weight_tex;
#endif
out vec4 result;
vec3 tonemap_neutral(vec3 c) {
float start = 0.8 - 0.04;
float x = min(c.r, min(c.g, c.b));
c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
float peak = max(c.r, max(c.g, c.b));
if (peak < start) return c;
float d = 1.0 - start;
float new_peak = 1.0 - d * d / (peak + d - start);
c *= new_peak / peak;
float g = 1.0 - 1.0 / (0.15 * (peak - new_peak) + 1.0);
return mix(c, vec3(new_peak), g);
}
bool is_object(uint id) {
return id != 0u && id != GROUND_ID;
}
const ivec2 DIRS[8] = ivec2[8](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1),
ivec2(1, 1), ivec2(-1, -1), ivec2(1, -1), ivec2(-1, 1));
void main() {
ivec2 px = ivec2(gl_FragCoord.xy);
ivec2 size = textureSize(id_tex, 0);
vec2 top_down = vec2(gl_FragCoord.x, frame.viewport.y - gl_FragCoord.y);
vec3 bg = mix(frame.bg_top.rgb, frame.bg_bottom.rgb, top_down.y * frame.viewport.w);
vec4 c = texelFetch(color_tex, px, 0);
vec3 surface = c.rgb / max(c.a, 1e-4);
if (frame.post.x > 0.5) surface = tonemap_neutral(surface);
vec3 rgb = surface * c.a + bg * (1.0 - c.a);
uvec4 ids = texelFetch(id_tex, px, 0);
int w = int(max(frame.post.y, 1.0));
vec3 n0 = texelFetch(normal_tex, px, 0).xyz;
float z0 = view_depth(texelFetch(depth_tex, px, 0).r);
float edge = 0.0;
float select_edge = 0.0;
float mode = frame.style.w;
for (int k = 0; k < 8; k++) {
ivec2 q = clamp(px + DIRS[k] * w, ivec2(0), size - 1);
uvec4 other = texelFetch(id_tex, q, 0);
if (mode > 0.5 && (is_object(ids.x) || is_object(other.x)) && (other.x != ids.x || other.z != ids.z)) {
edge += 1.0;
} else if (mode > 1.5 && is_object(ids.x) && is_object(other.x)) {
vec3 n1 = texelFetch(normal_tex, q, 0).xyz;
float z1 = view_depth(texelFetch(depth_tex, q, 0).r);
if (dot(n0, n1) < 0.8 || abs(z1 - z0) > 0.03 * z0) edge += 0.6;
}
if ((other.w & 1u) != (ids.w & 1u)) select_edge += 1.0;
}
rgb = mix(rgb, frame.outline_color.rgb, min(edge / 3.0, 1.0) * frame.outline_color.a);
#ifdef OIT
vec4 acc = texelFetch(accum_tex, px, 0);
if (acc.a < 0.999) {
vec3 t_rgb = acc.rgb / max(texelFetch(weight_tex, px, 0).r, 1e-5);
if (frame.post.x > 0.5) t_rgb = tonemap_neutral(t_rgb);
rgb = mix(rgb, t_rgb, 1.0 - acc.a);
}
#endif
if (select_edge > 0.0 && frame.wire_mode.x < 0.5)
rgb = mix(rgb, frame.select_color.rgb, (ids.w & 1u) == 0u ? 1.0 : 0.6);
float noise = fract(sin(dot(top_down, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
result = vec4(linear_to_srgb(rgb) + noise / 255.0, 1.0);
}
`,s=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
layout(location = 0) in vec4 a_a;
layout(location = 1) in vec4 a_b;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec4 a_border;
out vec2 v_px;
out float v_depth;
flat out vec4 v_ends;
flat out vec4 v_color;
flat out vec4 v_border;
flat out vec2 v_params;
const vec2 CORNERS[6] = vec2[6](vec2(0, -1), vec2(1, -1), vec2(1, 1), vec2(0, -1), vec2(1, 1), vec2(0, 1));
vec2 to_pixels(vec4 c) {
vec2 ndc = c.xy / c.w;
return vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.viewport.xy;
}
void main() {
vec4 ca = frame.view_proj * vec4(a_a.xyz, 1.0);
vec4 cb = frame.view_proj * vec4(a_b.xyz, 1.0);
float da = ca.w - ca.z;
float db = cb.w - cb.z;
if (da < 0.0 && db < 0.0) {
gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
return;
}
if (da < 0.0) ca = mix(ca, cb, da / (da - db) + 1e-4);
else if (db < 0.0) cb = mix(cb, ca, db / (db - da) + 1e-4);
vec2 pa = to_pixels(ca);
vec2 pb = to_pixels(cb);
float r = a_a.w * 0.5 + a_border.a + 1.0;
vec2 dir = pb - pa;
float len = length(dir);
dir = len > 1e-3 ? dir / len : vec2(1.0, 0.0);
vec2 k = CORNERS[gl_VertexID];
vec2 px = mix(pa - dir * r, pb + dir * r, k.x) + vec2(-dir.y, dir.x) * r * k.y;
v_px = px;
v_ends = vec4(pa, pb);
v_depth = mix(ca.z / ca.w, cb.z / cb.w, k.x);
v_color = a_color;
v_border = a_border;
v_params = vec2(a_a.w, a_b.w);
gl_Position = vec4(px.x * frame.viewport.z * 2.0 - 1.0, 1.0 - px.y * frame.viewport.w * 2.0, 0.5, 1.0);
}
`,c=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
in vec2 v_px;
in float v_depth;
flat in vec4 v_ends;
flat in vec4 v_color;
flat in vec4 v_border;
flat in vec2 v_params;
uniform sampler2D depth_tex;
out vec4 color;
void main() {
vec2 ba = v_ends.zw - v_ends.xy;
float h = clamp(dot(v_px - v_ends.xy, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
float d = length(v_px - v_ends.xy - ba * h);
float r = v_params.x * 0.5;
float fill = 1.0 - smoothstep(r - 0.5, r + 0.5, d);
float outer = 1.0 - smoothstep(r + v_border.a - 0.5, r + v_border.a + 0.5, d);
vec2 probe = dot(ba, ba) < 1.0 ? v_ends.xy : v_px;
ivec2 size = textureSize(depth_tex, 0);
ivec2 at = clamp(ivec2(probe), ivec2(0), size - 1);
float scene = texelFetch(depth_tex, ivec2(at.x, size.y - 1 - at.y), 0).r;
bool hidden = occluded(scene, v_depth) && frame.wire_mode.x < 0.5;
bool plain = v_border.a <= 0.0;
vec3 rgb = mix(v_border.rgb, v_color.rgb, plain ? 1.0 : fill / max(outer, 1e-4));
float a = (plain ? fill : outer) * v_color.a * (hidden ? v_params.y : 1.0);
color = vec4(rgb * a, a);
}
`,l=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
layout(location = 0) in vec4 a_anchor;
layout(location = 1) in vec4 a_rect;
layout(location = 2) in vec4 a_uv;
layout(location = 3) in vec4 a_color;
layout(location = 4) in vec4 a_halo;
layout(location = 5) in vec4 a_params;
uniform sampler2D depth_tex;
out vec2 v_uv;
flat out vec4 v_color;
flat out vec4 v_halo;
flat out vec2 v_params;
const vec2 CORNERS[6] = vec2[6](vec2(0, 0), vec2(1, 0), vec2(1, 1), vec2(0, 0), vec2(1, 1), vec2(0, 1));
void main() {
vec4 c = frame.view_proj * vec4(a_anchor.xyz, 1.0);
if (c.w <= 0.0 || c.z > c.w) {
gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
return;
}
vec3 ndc = c.xyz / c.w;
vec2 anchor_px = floor(vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.viewport.xy + 0.5);
vec2 k = CORNERS[gl_VertexID];
vec2 px = anchor_px + a_rect.xy + a_rect.zw * k;
gl_Position = vec4(px.x * frame.viewport.z * 2.0 - 1.0, 1.0 - px.y * frame.viewport.w * 2.0, 0.5, 1.0);
v_uv = mix(a_uv.xy, a_uv.zw, k);
v_color = a_color;
v_halo = a_halo;
ivec2 size = textureSize(depth_tex, 0);
ivec2 at = clamp(ivec2(anchor_px), ivec2(0), size - 1);
float scene = texelFetch(depth_tex, ivec2(at.x, size.y - 1 - at.y), 0).r;
bool hidden = occluded(scene, ndc.z) && a_params.y < 0.5 && frame.wire_mode.x < 0.5;
v_params = vec2(a_params.x, hidden ? a_anchor.w : 1.0);
}
`,u=`precision highp float;
uniform highp sampler2D font_atlas;
in vec2 v_uv;
flat in vec4 v_color;
flat in vec4 v_halo;
flat in vec2 v_params;
out vec4 color;
void main() {
float sdf = textureLod(font_atlas, v_uv, 0.0).r;
float w = max(fwidth(sdf) * 0.7, 1e-3);
float fill = smoothstep(0.5 - w, 0.5 + w, sdf);
float edge = 0.5 - v_params.x;
float halo = smoothstep(edge - w, edge + w, sdf) * v_halo.a;
float a_fill = fill * v_color.a;
float a = a_fill + halo * (1.0 - a_fill);
vec3 rgb = mix(v_halo.rgb, v_color.rgb, a_fill / max(a, 1e-4));
color = vec4(rgb * a, a) * v_params.y;
}
`,d=[`viridis`,`turbo`,`coolwarm`,`plasma`,`magma`,`inferno`,`cividis`,`RdBu_r`,`twilight`,`jet`,`gray`],f=`RAFURQVZRgpdRw5hRxNlSBdpSBttSB9wSCN0SCZ3Ryp6Ry58RjJ+RTWBRDmDQz2EQkCGQUSHP0eIPkqJPU6KO1GLOlSMOFiMN1uNNV6NNGGNMmSOMWeOMGqOLm2OLXCOLHKOK3WOKniOKXuOJ36OJoGOJYOOJIaOI4mOIoyNIY+NIJKMH5SMH5eLH5qKHp2JH6CIH6KHIaWFIqiEJauCJ62BKrB/LrN8MrZ6N7h4O7t1QL1yRsBvTMJsUsVpWMdlXsliZctebM1ac9BWetFRgdNNidVIkNdDmNg+oNo5qNs0sN0vuN4pwN8lyOAg0OEc2OIZ3+MY5+QZ7+Uc9uYg/eclMBI7NBtRNyRmOi15PTWLPz6cQUasQ066RFbHRV7TRmbdR27mR3buRn30RoX6RYz9QpT/Ppv+OqP8Nav4L7L0KrnuJcDnIMffHM3YGtTQGNnIGN7AGeO5HeeyIuuqKu+hMvKYPPWORviEUvp6Xfxvaf1mdf5cgP9Ti/9Llv5En/0/p/w6r/o3t/c1vvQ0xvA0zew01Oc12+I24d0359c57NE68cs69cU6+L45+7g4/LE2/qkz/qEw/pks/pAp/Icl+34h+XUd9mwZ82MV8FsS7FMP6EsM5EUK3z8I2jkH1DMFzi0EyCgDwSMCuR4CshoBqRYBoRIBmA4BjgoBhQcCegQDO0zAPlHFQlfJRVzOSWHSTGbWUGvaVHDeWHXhW3rlX3/oY4TrZ4jua43wb5Lzc5b1d5r3e5/5gKP6hKf8iKv9jK/+kLL+lLb/mLn/nb3/ocD/pcP+qcb9rcn9scv8tc36udD5vNL3wNT1xNXzx9fwy9juztrr0tvo1dvl2Nzi29ze3tzb4drW5NnS59fO6tXJ7NPF7tDA8M278su388iy9MWt9cGp9r6k97qf97eb97OW96+R96qM96aI9qKD9Z1+9Jh685R18Y9x8Ips7oRo7H9j6Xpf53Rb5G5W4mlS32NO3F1K2FZG1VBC0Uk/zUI7yjs3xTM0wSswvR8tuBIqtAQmDQiHFgeKHQaOJAaRKgWTLwWWNQSYOgSaPwScRAOeSQOgTgKiUwKjWAGkXAGmYQCnZgCnagCobwCodAGoeAGofQOogQSnhgamigmljgykkg+jlhOhmhafnhmdoh2apiCYqiOVrSeTsSqQtC6NtzGKuzSIvjiFwTuCxD5/x0J8ykV6zEl3z0x00k9x1VNv11Zs2lpq3F1n3mFk4WRi42hf5Wtd529a6XJX63ZV7XpS735Q8YFN84VL9IlI9o1F95FD+JVA+Zo++p47+6I4/KY2/asz/a8x/bQv/rgs/r0q/cIp/cYn/csm/NAl+9Uk+tok+N8l9+Ql9ekm8+4n8fQm8PkhAAAEAQEIAgINBAQUBgUaCQcgDAkmEAstEw00Fg87GhBCHhFJIhFQJxJYLBFfMRFlNhBrOw9wQA90RRB3ShB5TxJ7VBN9WRV+XRd/YhmAZxuAax2BcB+BdSGBeSKCfiSCgyaBiCeBjCmBkSuBliyAmy5/oC9/pTF+qjN9rjR7szZ6uDd5vTl3wjt1xz1zzD9x0EFv1URt2UZr3klo4k1m5VBk6VRi7Fhg711e8mJd9Gdc9mxc93Jc+Xhd+n1e+4Nf/Ilh/I5k/ZRn/Zpq/p9t/qVx/qp0/rB4/rZ8/ruB/sGF/saK/syP/tGU/teZ/dye/eKj/eep/Oyu/PK0/Pe5/P2/AAAEAQEIAgIOBAMUBwUbCgciDQgpEQowFQs3GQw+HgxFIwxMKAtTLQtZMgpeOAliPQllQgpoRwtqTAxrUQ5sVQ9tWhFuXxNuZBVuaRZubRhuchpudxxtfB1tgB9shSFriiJqjyRpkyZnmCdmnSlkoitipi1gqy9esDFbtDNZuTVWvThTwTpQxj1NykBKzkNH0kZE1UpB2U093VE64FU241kz5l0v6WEr62Yo7mok8G8g8nQc9HkY9n4U94QQ+IkM+Y4J+pQH+5kG/J8H/KUK/KoP/LAU+7Ya+7wh+sIo+ccv+M0399NA9dlJ9N9T8+Vd8upp8e918vSC9PiO+Pua/P+kACJOACVTACdYACldACtiAC1oAC9tADFwBTNxDzVwFjdwHDlvITtuJj1uKj9tLkFtMkNtNUVsOUhsPEpsP0xsQk5sRVBsSFJsS1RsTlZsUVhtVFptVlxtWV5uXGFuXmNvYWVvZGdwZmlwaWtxbG1ybm9zcXJ0c3R1dnZ2eHh3e3p4fnx4gH94g4F5hoN5iYV4jIh4j4p4kox4lI53l5F3mpN2nZV2oJh1o5p0ppx0qZ9zrKFyr6Rxs6ZwtqlvuattvK5sv7BrwrNpxbVoyLhmzLpkz71i0sBg1cJe2cVc3MhZ38pX4s1U5tBR6dNO7dVK8NhG89tC994+++E4/uQ0/ug4BTBhCDZqDD1zD0N7EkmEFVCNGVaWHFyfH2OoI2mtJ26wK3OzL3m1M364N4O7O4i+P47AQ5PDTJnGVp/JX6XNaKvQcbDTe7bWhLzZjcLclsffncvhpc7jrNLls9bou9rqwt3syuHu0eXw1efx2uny3uvy4+3z5/D07PL18PT29fb39/X0+PLv+e/p+evj+uje++XY/OLS/N7N/dvH/NW/+863+siv+cKn+Lue97WW9q+O9aiG8qF/75l565Fy6Ils5IBm4Xhg3XBZ2mhT1mBN0lhJzk9FyUdBxT49wTY5vS01uCUxtBwtrhcqpRQpnBEnkw4migslgQgjeQYicAMgZwAf4tni3tnh2tjf1NbczdPYxc/VvMvRs8bOqsLMob3JmbjIkbLGia3FgqfDfKLCdpzBcZbBbZDAaYq/ZoS9ZH28Yne7YXC5YGm3X2K0X1uyXlSuXk2rXkamXT6hXDecWzCVWSmOVyOFUx58TxlySxZoRhReQRJUPBFLNxFENBE+MRM5MRM3NRE4OhE6PxI9RhJATRRDVBVGXBdJZBlLbBtOdB5PeyFQgyVQiilQkC5QljNQnDlQoT9QpkVQq0tQr1JRs1lTt19VumZXvW5awHVewnxjxYRoxotuyJJ1ypp9zKGGzaiPz6+Z0baj1L2t18O42cnC3M7L3tPT4Nba4djf4tniAACAAACNAACbAACoAAC2AADEAADRAADfAADtAAD6AAD/AAT/ABD/ABz/ACj/ADT/AED/AEz/AFj/AGT/AHD/AHz/AIj/AJT/AKD/AKz/ALj/AMT/AND/ANz+Auj0DPTrFv/hH//XKf/OM//EPP+6Rv+xUP+nWv+dY/+Ubf+Kd/+AgP93iv9tlP9jnf9ap/9Qsf9Guv88xP8zzv8p1/8f4f8W6/8M9PgC/u0A/+IA/9cA/8wA/8EA/7YA/6sA/58A/5QA/4kA/34A/3MA/2gA/10A/1IA/0cA/zsA/zAA/yUA/xoA+g8A7QQA3wAA0QAAxAAAtgAAqAAAmwAAjQAAgAAAAAAAAwMDBgYGCQkJDAwMDw8PEhISFRUVGBgYGxsbHh4eISEhJCQkJycnKioqLS0tMDAwMzMzNjY2OTk5PDw8Pz8/QkJCRUVFSEhIS0tLTk5OUVFRVFRUV1dXWlpaXV1dYGBgY2NjZmZmaWlpbGxsb29vcnJydXV1eHh4e3t7fn5+gYGBhISEh4eHioqKjY2NkJCQk5OTlpaWmZmZnJycn5+foqKipaWlqKioq6urrq6usbGxtLS0t7e3urq6vb29wMDAw8PDxsbGycnJzMzMz8/P0tLS1dXV2NjY29vb3t7e4eHh5OTk5+fn6urq7e3t8PDw8/Pz9vb2+fn5/Pz8////`,p=d,m=86;function h(){let e=Uint8Array.from(atob(f),e=>e.charCodeAt(0)),t=new Uint8Array(1024*d.length).fill(255);for(let n=0;n<d.length;n++)for(let r=0;r<256;r++){let i=Math.min(Math.floor(r/3),84),a=r/3-i,o=3*(n*m+i);for(let i=0;i<3;i++)t[4*(256*n+r)+i]=Math.round(e[o+i]*(1-a)+e[o+3+i]*a)}return{data:t,width:256,height:d.length}}var g=e=>Math.max(0,p.indexOf(e)),_=null;function v(e){_??=h().data;let t=1024*g(e);return`linear-gradient(90deg, ${Array.from({length:18},(e,n)=>`rgb(${_.slice(t+60*n,t+60*n+3).join(` `)})`).join(`, `)})`}var y=(e,t)=>[e[0]-t[0],e[1]-t[1],e[2]-t[2]],b=(e,t)=>[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]],x=(e,t)=>e[0]*t[0]+e[1]*t[1]+e[2]*t[2],S=e=>{let t=Math.hypot(e[0],e[1],e[2])||1;return[e[0]/t,e[1]/t,e[2]/t]};function ee(e,t,n=[0,0,1]){let r=S(y(t,e)),i=b(r,n);Math.hypot(...i)<1e-6&&(i=b(r,[0,1,0])),i=S(i);let a=b(i,r);return new Float32Array([i[0],a[0],-r[0],0,i[1],a[1],-r[1],0,i[2],a[2],-r[2],0,-x(i,e),-x(a,e),x(r,e),1])}function C(e,t,n){let r=1/Math.tan(e/2);return new Float32Array([r/t,0,0,0,0,r,0,0,0,0,0,-1,0,0,n,0])}function te(e,t){let n=/* @__PURE__ */ new Float32Array(16);for(let r=0;r<4;r++)for(let i=0;i<4;i++){let a=0;for(let n=0;n<4;n++)a+=e[n*4+i]*t[r*4+n];n[r*4+i]=a}return n}function w(e){let t=/* @__PURE__ */ new Float32Array(16),n=e;t[0]=n[5]*n[10]*n[15]-n[5]*n[11]*n[14]-n[9]*n[6]*n[15]+n[9]*n[7]*n[14]+n[13]*n[6]*n[11]-n[13]*n[7]*n[10],t[4]=-n[4]*n[10]*n[15]+n[4]*n[11]*n[14]+n[8]*n[6]*n[15]-n[8]*n[7]*n[14]-n[12]*n[6]*n[11]+n[12]*n[7]*n[10],t[8]=n[4]*n[9]*n[15]-n[4]*n[11]*n[13]-n[8]*n[5]*n[15]+n[8]*n[7]*n[13]+n[12]*n[5]*n[11]-n[12]*n[7]*n[9],t[12]=-n[4]*n[9]*n[14]+n[4]*n[10]*n[13]+n[8]*n[5]*n[14]-n[8]*n[6]*n[13]-n[12]*n[5]*n[10]+n[12]*n[6]*n[9],t[1]=-n[1]*n[10]*n[15]+n[1]*n[11]*n[14]+n[9]*n[2]*n[15]-n[9]*n[3]*n[14]-n[13]*n[2]*n[11]+n[13]*n[3]*n[10],t[5]=n[0]*n[10]*n[15]-n[0]*n[11]*n[14]-n[8]*n[2]*n[15]+n[8]*n[3]*n[14]+n[12]*n[2]*n[11]-n[12]*n[3]*n[10],t[9]=-n[0]*n[9]*n[15]+n[0]*n[11]*n[13]+n[8]*n[1]*n[15]-n[8]*n[3]*n[13]-n[12]*n[1]*n[11]+n[12]*n[3]*n[9],t[13]=n[0]*n[9]*n[14]-n[0]*n[10]*n[13]-n[8]*n[1]*n[14]+n[8]*n[2]*n[13]+n[12]*n[1]*n[10]-n[12]*n[2]*n[9],t[2]=n[1]*n[6]*n[15]-n[1]*n[7]*n[14]-n[5]*n[2]*n[15]+n[5]*n[3]*n[14]+n[13]*n[2]*n[7]-n[13]*n[3]*n[6],t[6]=-n[0]*n[6]*n[15]+n[0]*n[7]*n[14]+n[4]*n[2]*n[15]-n[4]*n[3]*n[14]-n[12]*n[2]*n[7]+n[12]*n[3]*n[6],t[10]=n[0]*n[5]*n[15]-n[0]*n[7]*n[13]-n[4]*n[1]*n[15]+n[4]*n[3]*n[13]+n[12]*n[1]*n[7]-n[12]*n[3]*n[5],t[14]=-n[0]*n[5]*n[14]+n[0]*n[6]*n[13]+n[4]*n[1]*n[14]-n[4]*n[2]*n[13]-n[12]*n[1]*n[6]+n[12]*n[2]*n[5],t[3]=-n[1]*n[6]*n[11]+n[1]*n[7]*n[10]+n[5]*n[2]*n[11]-n[5]*n[3]*n[10]-n[9]*n[2]*n[7]+n[9]*n[3]*n[6],t[7]=n[0]*n[6]*n[11]-n[0]*n[7]*n[10]-n[4]*n[2]*n[11]+n[4]*n[3]*n[10]+n[8]*n[2]*n[7]-n[8]*n[3]*n[6],t[11]=-n[0]*n[5]*n[11]+n[0]*n[7]*n[9]+n[4]*n[1]*n[11]-n[4]*n[3]*n[9]-n[8]*n[1]*n[7]+n[8]*n[3]*n[5],t[15]=n[0]*n[5]*n[10]-n[0]*n[6]*n[9]-n[4]*n[1]*n[10]+n[4]*n[2]*n[9]+n[8]*n[1]*n[6]-n[8]*n[2]*n[5];let r=n[0]*t[0]+n[1]*t[4]+n[2]*t[8]+n[3]*t[12],i=r===0?0:1/r;for(let e=0;e<16;e++)t[e]*=i;return t}var T=.008,E=class{target=[0,0,0];distance=10;yaw=-Math.PI/2;pitch=.35;fovy=40*Math.PI/180;ortho=!1;autoPerspective=!0;orthoFromPreset=!1;anim=null;lookAt(e,t){let n=y(e,t);this.target=[...t],this.distance=Math.max(Math.hypot(...n),1e-4),this.yaw=Math.atan2(n[1],n[0]),this.pitch=Math.asin(Math.max(-1,Math.min(1,n[2]/this.distance))),this.anim=null}forward(){let e=Math.cos(this.pitch);return[-e*Math.cos(this.yaw),-e*Math.sin(this.yaw),-Math.sin(this.pitch)]}eye(){let e=this.forward();return[this.target[0]-e[0]*this.distance,this.target[1]-e[1]*this.distance,this.target[2]-e[2]*this.distance]}right(){return[-Math.sin(this.yaw),Math.cos(this.yaw),0]}up(){return b(this.right(),this.forward())}view(){let e=this.forward(),t=this.right(),n=this.up(),r=this.eye();return new Float32Array([t[0],n[0],-e[0],0,t[1],n[1],-e[1],0,t[2],n[2],-e[2],0,-x(t,r),-x(n,r),x(e,r),1])}nearPlane(){return Math.max(1e-4,this.distance*.001)}viewHeight(){return 2*this.distance*Math.tan(.5*this.fovy)}proj(e){if(!this.ortho)return C(this.fovy,e,this.nearPlane());let t=.5*this.viewHeight(),n=t*e,r=-this.distance*50,i=this.distance*50,a=/* @__PURE__ */ new Float32Array(16);return a[0]=1/n,a[5]=1/t,a[10]=1/(i-r),a[14]=i/(i-r),a[15]=1,a}ray(e,t,n,r){let i=e/n*2-1,a=1-t/r*2,o=n/r,s=.5*this.viewHeight(),c=this.forward(),l=this.right(),u=this.up();if(this.ortho)return{origin:[0,1,2].map(e=>this.target[e]+l[e]*i*s*o+u[e]*a*s-c[e]*this.distance*50),dir:c};let d=Math.tan(.5*this.fovy),f=S([0,1,2].map(e=>c[e]+l[e]*i*d*o+u[e]*a*d));return{origin:this.eye(),dir:f}}project(e,t,n){return re(this.view(),this.proj(t/n),this.ortho,e,t,n)}projector(e,t){let n=this.view(),r=this.proj(e/t),i=this.ortho;return a=>re(n,r,i,a,e,t)}pixelSizeAt(e,t){return this.ortho?this.viewHeight()/t:2*Math.max(x(y(e,this.eye()),this.forward()),this.nearPlane())*Math.tan(.5*this.fovy)/t}orbit(e,t){this.anim=null,this.yaw-=e*T,this.pitch=Math.max(-.5*Math.PI,Math.min(.5*Math.PI,this.pitch+t*T)),this.autoPerspective&&this.orthoFromPreset&&(this.ortho=!1,this.orthoFromPreset=!1)}pan(e,t,n){this.anim=null;let r=this.viewHeight()/n,i=this.right(),a=this.up();for(let n=0;n<3;n++)this.target[n]+=(-e*i[n]+t*a[n])*r}dolly(e){this.anim=null,this.distance=Math.max(.001,Math.min(1e5,this.distance*1.15**-e))}toggleOrtho(){this.ortho=!this.ortho,this.orthoFromPreset=!1}animateTo(e,t,n,r,i=.2){let a=ne(n-this.yaw,2*Math.PI);this.anim={t:0,len:i,from:[...this.target,this.distance,this.yaw,this.pitch],to:[...e,t,this.yaw+a,r]},i<=0&&this.update(0)}update(e){let t=this.anim;if(!t)return!1;t.t=Math.min(t.t+e,t.len);let n=t.len>0?t.t/t.len:1;n=n*n*(3-2*n);let r=t.from.map((e,r)=>e+(t.to[r]-e)*n);return this.target=[r[0],r[1],r[2]],[this.distance,this.yaw,this.pitch]=[r[3],r[4],r[5]],t.t>=t.len&&(this.anim=null),!0}get animating(){return this.anim!==null}setView(e){let t=.5*Math.PI,n=this.yaw,r=0;switch(e){case`front`:n=-t;break;case`back`:n=t;break;case`right`:n=0;break;case`left`:n=Math.PI;break;case`top`:n=-t,r=t;break;case`bottom`:n=-t,r=-t}this.autoPerspective&&!this.ortho&&(this.ortho=!0,this.orthoFromPreset=!0),this.animateTo(this.target,this.distance,n,r)}alignedAxis(){let e=.001;if(Math.abs(Math.abs(this.pitch)-.5*Math.PI)<e)return 2;if(Math.abs(this.pitch)>e)return-1;let t=Math.abs(ne(this.yaw,2*Math.PI));return t<e||Math.abs(t-Math.PI)<e?0:Math.abs(t-.5*Math.PI)<e?1:-1}frameBounds(e,t,n=!0){let r=[(e[0]+t[0])/2,(e[1]+t[1])/2,(e[2]+t[2])/2],i=Math.max(.5*Math.hypot(t[0]-e[0],t[1]-e[1],t[2]-e[2]),.001)/Math.sin(.5*this.fovy)*1.1;n?this.animateTo(r,i,this.yaw,this.pitch):(this.target=r,this.distance=i)}};function ne(e,t){let n=e/t,r=Math.round(n);return Math.abs(n-Math.trunc(n))===.5&&(r=2*Math.round(n/2)),e-r*t}function re(e,t,n,r,i,a){let o=[0,0,0,0],s=[0,0,0,0];for(let t=0;t<4;t++)o[t]=e[t]*r[0]+e[4+t]*r[1]+e[8+t]*r[2]+e[12+t];for(let e=0;e<4;e++)s[e]=t[e]*o[0]+t[4+e]*o[1]+t[8+e]*o[2]+t[12+e]*o[3];let c=n?1:s[3];return!n&&c<=1e-8?[-1e9,-1e9,o[2]]:[(s[0]/c*.5+.5)*i,(.5-s[1]/c*.5)*a,o[2]]}var ie=[0,0,0,.75],ae=2,oe=.3,se=4;async function ce(e,t={info:`${e}font/label.json`,image:`${e}font/label.png`}){let[n,r]=await Promise.all([fetch(t.info).then(e=>e.json()),fetch(t.image).then(e=>e.blob())]);return{info:n,image:await createImageBitmap(r,{colorSpaceConversion:`none`,premultiplyAlpha:`none`})}}var le=class{font;glyphs=/* @__PURE__ */ new Map;constructor(e){this.font=e;for(let[t,n]of Object.entries(e.glyphs))this.glyphs.set(Number(t),n)}find(e){return this.glyphs.get(e)??this.glyphs.get(63)}layout(e,t,n){let r=this.font;for(let i of e){let e=i.sizePx;if(i.worldHeight>0){let n=[i.anchor[0]-t.eye[0],i.anchor[1]-t.eye[1],i.anchor[2]-t.eye[2]],r=n[0]*t.forward[0]+n[1]*t.forward[1]+n[2]*t.forward[2];if(!t.ortho&&r<=t.near)continue;let a=t.ortho?t.viewHeight/t.height:2*Math.max(r,t.near)*Math.tan(.5*t.fovy)/t.height;if(e=i.worldHeight/Math.max(a,1e-12),e<se)continue}let a=e/r.base_px,o=Array.from(i.text,e=>e.codePointAt(0)),s=0;for(let e of o)s+=(this.find(e)?.advance??0)*a;let c=i.offset??[0,0],l=Math.round(c[0]-i.align[0]*s),u=Math.round(c[1]-i.align[1]*r.ascent*a*.78),d=i.halo??ie,f=Math.min(ae/a*r.sdf_per_px,.45),p=0;for(let e of o){let t=this.find(e);t&&(t.size[0]>0&&n.push(i.anchor[0],i.anchor[1],i.anchor[2],i.hiddenAlpha??oe,l+(p+t.offset[0])*a,u+(t.offset[1]-r.ascent*.22)*a,t.size[0]*a,t.size[1]*a,t.uv[0],t.uv[1],t.uv[2],t.uv[3],i.color[0],i.color[1],i.color[2],i.color[3]??1,d[0],d[1],d[2],d[3],f,0,0,0),p+=t.advance)}}}};function ue(e,t){return e.replace(/\{(?::([+ ]?)(\d*)(?:\.(\d+))?([defgG%]?))?\}/g,(e,n,r,i,a)=>{let o=i===void 0?void 0:Number(i),s;switch(a){case`f`:s=t.toFixed(o??6);break;case`e`:s=D(t,o??6);break;case`%`:s=(t*100).toFixed(o??6)+`%`;break;case`d`:s=Math.trunc(t).toString();break;case`g`:case`G`:s=O(t,o??6);break;default:s=o===void 0?de(t):O(t,o)}return n&&t>=0&&!s.startsWith(`-`)&&(s=(n===`+`?`+`:` `)+s),r?s.padStart(Number(r)):s})}function D(e,t){return e.toExponential(t).replace(/e([+-])(\d)$/,`e$10$2`)}function O(e,t){if(e===0)return`0`;let n=Math.max(t,1),r=Math.floor(Math.log10(Math.abs(e)));return(r<-4||r>=n?D(e,n-1):e.toFixed(Math.max(n-1-r,0))).replace(/(\.\d*?)0+(e|$)/,`$1$2`).replace(/\.(e|$)/,`$1`)}function de(e){return Number.isInteger(e)?e.toFixed(1):String(e)}function fe(e){if(!(e>0))return 1;let t=10**Math.floor(Math.log10(e));for(let n of[1,2,5,10])if(n*t>=e)return n*t;return 10*t}function pe(e,t){let n=Math.abs(t);if(Math.abs(e)<1e-12)return`0`;if(n>=.1){let t=e.toFixed(n>=1?0:1);return t.includes(`.`)&&(t=t.replace(/0+$/,``).replace(/\.$/,``)),t+` m`}return n>=.01?`${(e*100).toFixed(0)} cm`:n>=.001?`${(e*1e3).toFixed(0)} mm`:`${(e*1e6).toFixed(0)} \u00b5m`}var me=(e,t)=>Number.isFinite(e)?O(e,t):String(e),k={view:0,proj:16,viewProj:32,invViewProj:48,invProj:64,invView:80,lightViewProj:96,cameraPos:112,viewport:116,sunDir:120,bgTop:124,bgBottom:128,gridMinor:132,gridMajor:136,gridParams:140,gridPlane:144,axisU:148,axisV:152,wire:156,wireMode:160,select:164,active:168,outline:172,style:176,style2:180,env:184,ao:188,post:192,slice:196,sh:200,size:236};function he(){return{theme:`dark`,shading:`solid`,style:`studio`,wireframe:!1,wireWidth:1,flatEdgeAngle:0,wireObjectColors:!1,faceOpacity:0,shadows:!0,shadowStrength:.6,ssao:!0,aoStrength:.8,aoRadius:.35,outline:1,outlineWidth:1,exposure:1,grid:!0,groundShadow:!0,studioSpecular:.35,studioWrap:.35,studioAmbient:.38,matcap:0,matcapTint:1,environment:0,envIntensity:1,envRotation:0,goochShift:1,goochContrast:.8,slice:{enabled:!1,axis:0,offset:0,flip:!1,show:!0}}}var ge=[.25,-.35,1],A=e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4,j=(e,t,n,r=1)=>[A(e),A(t),A(n),r];function M(e,t,n,r=1){let i=e=>Math.max(0,Math.min(255,Math.round(e*255)));return(i(e)|i(t)<<8|i(n)<<16|i(r)<<24)>>>0}function _e(e){let t=e.alignedAxis();return e.ortho&&(t===0||t===1)?{normal:t,u:+(t===0),v:2,offset:0,background:!0}:{normal:2,u:0,v:1,offset:0,background:!1}}function ve(e){let t=e.slice,n=[0,0,0];return n[t.axis]=t.flip?-1:1,[...n,t.flip?-t.offset:t.offset]}function ye(e,{camera:t,settings:n,size:[r,i],bounds:a,env:o}){let s=t.view(),c=t.proj(r/i),l=te(c,s);e.set(s,k.view),e.set(c,k.proj),e.set(l,k.viewProj),e.set(w(l),k.invViewProj),e.set(w(c),k.invProj),e.set(w(s),k.invView);let u=t.eye();e.set([u[0],u[1],u[2],+!!t.ortho],k.cameraPos),e.set([r,i,1/r,1/i],k.viewport);let d=n.style===`pbr`&&o?o.sunDir:ge,f=Math.hypot(...d),p=[d[0]/f,d[1]/f,d[2]/f],m=a??[[...t.target],[...t.target]],h=m[0],g=m[1];h[2]=Math.min(h[2],0);let _=[(h[0]+g[0])/2,(h[1]+g[1])/2,(h[2]+g[2])/2],v=.5*Math.hypot(g[0]-h[0],g[1]-h[1],g[2]-h[2])*1.05+.05,y=Math.abs(p[2])>.99?[0,1,0]:[0,0,1],b=ee([_[0]+p[0]*2*v,_[1]+p[1]*2*v,_[2]+p[2]*2*v],_,y);e.set(te(Se(-v,v,-v,v,0,4*v),b),k.lightViewProj),e.set([p[0],p[1],p[2],n.shadowStrength],k.sunDir);let x=n.theme===`dark`,S=n.shading===`wireframe`,C=_e(t);e.set(x?j(.235,.243,.259):j(.965,.969,.976),k.bgTop),e.set(x?j(.114,.118,.129):j(.82,.835,.859),k.bgBottom),e.set(x?j(.62,.64,.68,.2):j(.3,.32,.36,.16),k.gridMinor),e.set(x?j(.74,.76,.8,.42):j(.2,.22,.26,.36),k.gridMajor),e.set([C.offset,Math.max(t.distance*12,8),+!!n.grid,n.groundShadow&&!S?1:0],k.gridParams),e.set([C.normal,+!!C.background,C.u,C.v],k.gridPlane);let T=[j(.92,.26,.34,.85),j(.52,.8,.2,.85),j(.24,.52,.96,.85)];e.set(T[C.u],k.axisU),e.set(T[C.v],k.axisV),S?e.set([...(x?j(.7,.72,.76):j(.1,.11,.13)).slice(0,3),Math.max(n.wireWidth,1)],k.wire):e.set([...(x?j(.05,.05,.06):j(.06,.06,.07)).slice(0,3),n.wireframe?n.wireWidth:0],k.wire),e.set([+!!S,n.faceOpacity,+!!n.wireObjectColors,0],k.wireMode),e.set(x?j(1,.63,.2):j(1,.55,.1),k.select),e.set(x?j(1,.88,.62):j(.85,.3,0),k.active),e.set(x?j(.02,.02,.025,.85):j(.1,.1,.12,.8),k.outline),e.set([n.ssao&&!S?n.aoStrength:0,n.exposure,n.shadows&&!S?1:0,S?0:n.outline],k.style);let E={studio:[n.studioSpecular,n.studioWrap,n.studioAmbient,0],matcap:[n.matcapTint,0,0,0],pbr:[0,0,0,0],technical:[n.goochShift,n.goochContrast,0,0]}[n.style];e.set(E,k.style2),e.set([n.envRotation*Math.PI/180,n.envIntensity,(o?.mips??1)-1,0],k.env),e.set([n.aoRadius,.02,1,0],k.ao),e.set([+(n.style===`pbr`),n.outlineWidth,0,0],k.post),e.set(ve(n),k.slice),e.set(o?o.sh:/* @__PURE__ */ new Float32Array(36),k.sh)}function be(e,t){let n=e.attrs,r=e.arrays.anchors.data,i=[];for(let e=0;e<r.length/3;e++){let a=n.texts?String(n.texts[e]):t?ue(n.fmt,t[e]):``;a&&i.push({text:a,anchor:[r[3*e],r[3*e+1],r[3*e+2]],color:n.color,align:n.align,worldHeight:n.world_height,sizePx:n.size_px})}return i}function xe(e,[t,n],r){let i=_e(e),a=(e,t)=>{let n=[0,0,0];return n[i.normal]=i.offset,n[i.u]=e,n[i.v]=t,n},o=e.projector(t,n),s=r=>{let i=o(r);return(e.ortho||i[2]<0)&&i[0]>8&&i[1]>8&&i[0]<t-8&&i[1]<n-8?[i[0],i[1]]:null},c=e.target[i.u],l=e.target[i.v],u=fe(e.pixelSizeAt(a(c,l),n)*90),d=r?[.05,.05,.06,.75]:[1,1,1,.85],f=r?[[.98,.66,.7,1],[.74,.9,.56,1],[.62,.78,1,1]]:[[.7,.14,.2,1],[.28,.5,.08,1],[.12,.33,.75,1]],p=[];for(let e=0;e<2;e++){let t=s(e===0?a(c,0):a(0,l))===null?Math.round((e===0?l:c)/u)*u:0,n=e===0?c:l,r=f[e===0?i.u:i.v],o=i.background&&e===1,m=[-1e9,-1e9];for(let i of[1,-1]){let c=m;for(let l=i>0?0:-1;Math.abs(l)<=12;l+=i){let i=(Math.round(n/u)+l)*u,f=e===0?a(i,t):a(t,i),h=s(f);if(h){if(Math.hypot(h[0]-c[0],h[1]-c[1])<44)break;c=h,l===0&&(m=h),!(Math.abs(i)<1e-9*u&&e===1)&&p.push({text:pe(i,u),anchor:f,color:r,align:o?[0,.5]:[.5,0],offset:o?[8,0]:[0,6],worldHeight:0,sizePx:12,halo:d,hiddenAlpha:0})}}}}return p}function Se(e,t,n,r,i,a){let o=/* @__PURE__ */ new Float32Array(16);return o[0]=2/(t-e),o[5]=2/(r-n),o[10]=-1/(a-i),o[12]=-(t+e)/(t-e),o[13]=-(r+n)/(r-n),o[14]=-i/(a-i),o[15]=1,o}var Ce=e=>e.unit?`${e.name} (${e.unit})`:e.name;function N(e,t){let n=[],r=[],i=new Uint32Array(3*t),a=/* @__PURE__ */ new Map;for(let o=0;o<t;o++)for(let t=0;t<3;t++){let s=e[3*o+t],c=e[3*o+(t+1)%3],l=Math.min(s,c),u=Math.max(s,c),d=l*4294967296+u,f=a.get(d);f===void 0?(f=n.length/2,a.set(d,f),n.push(l,u),r.push(o,-1)):r[2*f+1]===-1&&(r[2*f+1]=o),i[3*o+t]=f}return{edges:Uint32Array.from(n),edgeFaces:Int32Array.from(r),faceEdges:i}}function P(e,t,n,r,i){let a=new Uint8Array(t);if(i<=0)return a;let o=new Float64Array(3*t);for(let r=0;r<t;r++){let t=n(e[3*r]),i=n(e[3*r+1]),a=n(e[3*r+2]),s=[i[0]-t[0],i[1]-t[1],i[2]-t[2]],c=[a[0]-t[0],a[1]-t[1],a[2]-t[2]],l=s[1]*c[2]-s[2]*c[1],u=s[2]*c[0]-s[0]*c[2],d=s[0]*c[1]-s[1]*c[0],f=Math.hypot(l,u,d);f>0&&o.set([l/f,u/f,d/f],3*r)}let s=Math.cos(i*Math.PI/180);for(let e=0;e<t;e++)for(let t=0;t<3;t++){let n=r.faceEdges[3*e+t],i=r.edgeFaces[2*n]===e?r.edgeFaces[2*n+1]:r.edgeFaces[2*n];i>=0&&o[3*e]*o[3*i]+o[3*e+1]*o[3*i+1]+o[3*e+2]*o[3*i+2]>=s&&(a[e]|=1<<t)}return a}var we=class{name;id;smooth;kind=`mesh`;V;T;B;instances;local;vertexBody;tris;faceBody;bodyOffsets;offsets;edgeTable=null;poses=null;appVisible;userHidden;isolated=-1;bodyNames;instanceNames;flat=null;constructor(e,t,n){this.name=e,this.id=t;let r=n.arrays;this.instances=n.attrs.instances,this.local=Float32Array.from(r.local_vertices.data),this.vertexBody=Uint32Array.from(r.vertex_body.data),this.tris=Uint32Array.from(r.triangles.data),this.bodyOffsets=Int32Array.from(r.body_triangle_offsets.data),this.V=this.vertexBody.length,this.smooth=!!n.attrs.smooth,this.T=this.tris.length/3,this.B=this.bodyOffsets.length-1,this.faceBody=new Uint32Array(this.T);for(let e=0;e<this.B;e++)this.faceBody.fill(e,this.bodyOffsets[e],this.bodyOffsets[e+1]);this.offsets=new Float32Array(this.instances*4);for(let e=0;e<this.instances;e++)for(let t=0;t<3;t++)this.offsets[e*4+t]=r.offsets.data[e*3+t];let i=this.instances*this.B,a=r.segment_visible?.data;this.appVisible=new Uint8Array(i).map((e,t)=>a&&!a[t]?0:1),this.userHidden=new Uint8Array(i),this.bodyNames=n.attrs.body_names??Array.from({length:this.B},(e,t)=>`body${t}`),this.instanceNames=n.attrs.instance_names??Array.from({length:this.instances},(e,t)=>`env${t}`)}normals(){return I(this.local,this.tris,this.V,1)}get edges(){return this.edgeTable??=N(this.tris,this.T)}get numVertices(){return this.instances*this.V}get numFaces(){return this.instances*this.T}get numEdges(){return this.instances*(this.edges.edges.length/2)}get numSegments(){return this.instances*this.B}vertex(e){let t=Math.floor(e/this.V),n=e-t*this.V,r=this.local,i=r[3*n],a=r[3*n+1],o=r[3*n+2],s=this.offsets[4*t],c=this.offsets[4*t+1],l=this.offsets[4*t+2],u=this.poses;if(!u)return[i+s,a+c,o+l];let d=(t*this.B+this.vertexBody[n])*7,f=u[d+3],p=u[d+4],m=u[d+5],h=u[d+6],g=2*(p*o-m*a),_=2*(m*i-f*o),v=2*(f*a-p*i);return[u[d]+s+i+h*g+(p*v-m*_),u[d+1]+c+a+h*_+(m*g-f*v),u[d+2]+l+o+h*v+(f*_-p*g)]}face(e){let t=Math.floor(e/this.T),n=e-t*this.T,r=t*this.V;return[this.tris[3*n]+r,this.tris[3*n+1]+r,this.tris[3*n+2]+r]}faceEdge(e,t){let n=Math.floor(e/this.T),r=e-n*this.T;return this.edges.faceEdges[3*r+t]+n*(this.edges.edges.length/2)}edge(e){let t=this.edges.edges.length/2,n=Math.floor(e/t),r=e-n*t;return[this.edges.edges[2*r]+n*this.V,this.edges.edges[2*r+1]+n*this.V]}segmentOfFace(e){let t=Math.floor(e/this.T);return t*this.B+this.faceBody[e-t*this.T]}segmentOfVertex(e){let t=Math.floor(e/this.V);return t*this.B+this.vertexBody[e-t*this.V]}segmentFaces(e){let t=Math.floor(e/this.B),n=e-t*this.B;return[t*this.T+this.bodyOffsets[n],t*this.T+this.bodyOffsets[n+1]]}segmentName(e){let t=Math.floor(e/this.B),n=e-t*this.B;return this.instances===1?this.bodyNames[n]:`${this.instanceNames[t]}/${this.bodyNames[n]}`}instanceOf(e){return Math.floor(e/this.B)}segmentVisible(e){return!!this.appVisible[e]&&!this.userHidden[e]&&(this.isolated<0||Math.floor(e/this.B)===this.isolated)}faceVisible(e){return this.segmentVisible(this.segmentOfFace(e))}bounds(){let e=[1/0,1/0,1/0],t=[-1/0,-1/0,-1/0],n=Array.from({length:this.numSegments},(e,t)=>this.segmentVisible(t)),r=this.V,i=this.B,a=this.local,o=this.poses,s=this.vertexBody;for(let c=0;c<this.instances;c++){let l=this.offsets[4*c],u=this.offsets[4*c+1],d=this.offsets[4*c+2];for(let f=0;f<r;f++){let r=c*i+s[f];if(!n[r])continue;let p=a[3*f],m=a[3*f+1],h=a[3*f+2];if(o){let e=7*r,t=o[e+3],n=o[e+4],i=o[e+5],a=o[e+6],s=2*(n*h-i*m),c=2*(i*p-t*h),l=2*(t*m-n*p);p+=o[e]+a*s+(n*l-i*c),m+=o[e+1]+a*c+(i*s-t*l),h+=o[e+2]+a*l+(t*c-n*s)}p+=l,m+=u,h+=d,p<e[0]&&(e[0]=p),m<e[1]&&(e[1]=m),h<e[2]&&(e[2]=h),p>t[0]&&(t[0]=p),m>t[1]&&(t[1]=m),h>t[2]&&(t[2]=h)}}return e[0]<=t[0]?[e,t]:null}flatMask(e){if(this.flat?.angle!==e){let t=this.local;this.flat={angle:e,mask:P(this.tris,this.T,e=>[t[3*e],t[3*e+1],t[3*e+2]],this.edges,e)}}return this.flat.mask}};function F(e,t,n,r){for(let i=0;i<r.length;i++)r[i]=e[i]+t[3*Math.floor(i/(3*n))+i%3]}function I(e,t,n,r){let i=new Float32Array(e.length);for(let a=0;a<r;a++){let r=a*n;for(let n=0;n<t.length;n+=3){let a=3*(t[n]+r),o=3*(t[n+1]+r),s=3*(t[n+2]+r),c=e[o]-e[a],l=e[o+1]-e[a+1],u=e[o+2]-e[a+2],d=e[s]-e[a],f=e[s+1]-e[a+1],p=e[s+2]-e[a+2],m=l*p-u*f,h=u*d-c*p,g=c*f-l*d;for(let e of[a,o,s])i[e]+=m,i[e+1]+=h,i[e+2]+=g}}return i}var Te=class{name;id;kind=`mesh`;V;T;instances;smooth;tris;offsets;pos;userHidden;isolated=-1;ready=!1;values=null;edgeTable=null;instanceNames;constructor(e,t,n){this.name=e,this.id=t,this.instances=n.attrs.instances,this.V=n.attrs.num_vertices,this.smooth=n.attrs.smooth,this.instanceNames=n.attrs.instance_names,this.tris=Uint32Array.from(n.arrays.triangles.data),this.T=this.tris.length/3,this.offsets=Float32Array.from(n.arrays.offsets.data),this.pos=new Float32Array(3*this.V*this.instances),this.userHidden=new Uint8Array(this.instances)}setVertices(e){F(e,this.offsets,this.V,this.pos),this.ready=!0}get edges(){return this.edgeTable??=N(this.tris,this.T)}get E(){return this.edges.edges.length/2}get numVertices(){return this.instances*this.V}get numFaces(){return this.instances*this.T}get numEdges(){return this.instances*this.E}get numSegments(){return this.instances}vertex(e){return[this.pos[3*e],this.pos[3*e+1],this.pos[3*e+2]]}face(e){let t=Math.floor(e/this.T),n=3*(e-t*this.T),r=t*this.V;return[this.tris[n]+r,this.tris[n+1]+r,this.tris[n+2]+r]}faceEdge(e,t){let n=Math.floor(e/this.T);return this.edges.faceEdges[3*(e-n*this.T)+t]+n*this.E}edge(e){let t=Math.floor(e/this.E),n=2*(e-t*this.E),r=t*this.V;return[this.edges.edges[n]+r,this.edges.edges[n+1]+r]}segmentOfFace(e){return Math.floor(e/this.T)}segmentOfVertex(e){return Math.floor(e/this.V)}segmentFaces(e){return[e*this.T,(e+1)*this.T]}segmentName(e){return this.instances===1?this.name:this.instanceNames[e]}instanceOf(e){return e}segmentVisible(e){return!this.userHidden[e]&&(this.isolated===-1||e===this.isolated)}faceVisible(e){return this.segmentVisible(this.segmentOfFace(e))}bounds(){let e=[1/0,1/0,1/0],t=[-1/0,-1/0,-1/0];for(let n=0;this.ready&&n<this.instances;n++)if(this.segmentVisible(n))for(let r=3*n*this.V;r<3*(n+1)*this.V;r++){let n=this.pos[r],i=r%3;n<e[i]&&(e[i]=n),n>t[i]&&(t[i]=n)}return e[0]<=t[0]?[e,t]:null}normals(){return I(this.pos,this.tris,this.V,this.instances)}flatMask(e){let t=new Uint8Array(this.numFaces);for(let n=0;n<this.instances;n++)t.set(P(this.tris,this.T,e=>this.vertex(n*this.V+e),this.edges,e),n*this.T);return t}},Ee=class{name;id;kind=`curves`;instances=1;nodes=/* @__PURE__ */ new Float32Array;edges=/* @__PURE__ */ new Uint32Array;offsets=/* @__PURE__ */ new Float32Array(3);radius;isolated=-1;ready=!1;values=null;closed=null;constructor(e,t,n){if(this.name=e,this.id=t,this.radius=n.attrs.radius,n.kind===`polyline`){this.closed=n.attrs.closed;return}let r=n.arrays.edges.data,i=n.attrs.num_vertices;this.instances=n.attrs.instances,this.offsets=Float32Array.from(n.arrays.offsets.data),this.nodes=new Float32Array(3*i*this.instances),this.edges=new Uint32Array(r.length*this.instances).map((e,t)=>r[t%r.length]+i*Math.floor(t/r.length))}setNodes(e){if(this.closed!==null&&e.length!==this.nodes.length){let t=e.length/3,n=[];for(let e=0;e+1<t;e++)n.push(e,e+1);this.closed&&t>2&&n.push(t-1,0),this.nodes=new Float32Array(e.length),this.edges=Uint32Array.from(n)}F(e,this.offsets,this.nodes.length/3/this.instances,this.nodes),this.ready=!0}get numNodes(){return this.nodes.length/3}get numEdges(){return this.edges.length/2}node(e){return[this.nodes[3*e],this.nodes[3*e+1],this.nodes[3*e+2]]}edge(e){return[this.edges[2*e],this.edges[2*e+1]]}shown(){let e=this.numEdges/this.instances;return!this.ready||this.isolated<-1?[0,0]:this.isolated<0?[0,this.numEdges]:[this.isolated*e,e]}edgeVisible(e){let[t,n]=this.shown();return e>=t&&e<t+n}bounds(){let e=[1/0,1/0,1/0],t=[-1/0,-1/0,-1/0],[n,r]=this.shown();if(!r)return null;let i=this.numNodes/this.instances,a=r===this.numEdges,o=a?0:n/r;for(let n=3*o*i;n<3*(a?this.numNodes:(o+1)*i);n++)e[n%3]=Math.min(e[n%3],this.nodes[n]-this.radius),t[n%3]=Math.max(t[n%3],this.nodes[n]+this.radius);return[e,t]}},L=[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],R=[0,3,2,0,2,1,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7],De=class{name;id;kind=`mesh`;pos=/* @__PURE__ */ new Float32Array;tris=/* @__PURE__ */ new Uint32Array;hidden=/* @__PURE__ */ new Uint8Array;userHidden=!1;edges=N([],0);flat=null;n=-1;constructor(e,t){this.name=e,this.id=t}set(e,t,n){let r=e.length/3;this.pos=new Float32Array(24*r);for(let n=0;n<r;n++)for(let r=0;r<8;r++)for(let i=0;i<3;i++)this.pos[n*24+r*3+i]=e[3*n+i]+L[r*3+i]*(t[3*n+i]-e[3*n+i]);if(r!==this.n){this.tris=new Uint32Array(36*r);for(let e=0;e<r;e++)for(let t=0;t<36;t++)this.tris[e*36+t]=R[t]+8*e;this.edges=N(this.tris,12*r),this.n=r}this.hidden=n,this.flat=null}get boxes(){return this.n}get numVertices(){return 8*this.n}get numFaces(){return 12*this.n}get numEdges(){return this.edges.edges.length/2}get numSegments(){return 1}vertex(e){return[this.pos[3*e],this.pos[3*e+1],this.pos[3*e+2]]}face(e){return[this.tris[3*e],this.tris[3*e+1],this.tris[3*e+2]]}faceEdge(e,t){return this.edges.faceEdges[3*e+t]}edge(e){return[this.edges.edges[2*e],this.edges.edges[2*e+1]]}segmentOfFace(){return 0}segmentOfVertex(){return 0}segmentFaces(){return[0,this.numFaces]}segmentName(){return`segment 0`}segmentVisible(){return!this.userHidden}faceVisible(e){return!this.userHidden&&!this.hidden[Math.floor(e/12)]}flatMask(e){return this.flat?.angle!==e&&(this.flat={angle:e,mask:P(this.tris,this.numFaces,e=>this.vertex(e),this.edges,e)}),this.flat.mask}},Oe=class{name;id;kind=`points`;points=/* @__PURE__ */ new Float32Array;radii=null;defaultRadius=.01;hidden=/* @__PURE__ */ new Uint8Array;values=null;constructor(e,t){this.name=e,this.id=t}get count(){return this.points.length/3}point(e){return[this.points[3*e],this.points[3*e+1],this.points[3*e+2]]}radius(e){return this.radii?this.radii[e]:this.defaultRadius}visible(e){return!this.hidden[e]}},z=/* @__PURE__ */ function(e){return e[e.Vertex=0]=`Vertex`,e[e.Edge=1]=`Edge`,e[e.Face=2]=`Face`,e[e.Body=3]=`Body`,e}({}),ke=()=>({visible:!0,opacity:1,sliced:!0,metallic:0,roughness:.45,colored:!0,colormap:``}),B=e=>e.kind===`points`||e.kind===`curves`,Ae=class{canvas;camera=new E;settings=he();maxPixelRatio=1/0;display=/* @__PURE__ */ new Map;overlay={lines:[],labels:[]};objects=/* @__PURE__ */ new Map;size=[0,0];layout=null;displayDefaults=/* @__PURE__ */ new Map;nextId=1;isolated=-1;selection=/* @__PURE__ */ new Map;selectionVersion=0;hiddenVersion=0;constructor(e){this.canvas=e}setScene(e){for(let e of this.objects.values())e.kind!==`labels`&&this.free(e);this.objects.clear(),this.nextId=1,this.isolated=-1,this.selection.clear(),this.selectionVersion++;for(let t of e)if(t.attrs?.display?this.displayDefaults.set(t.name,t.attrs.display):this.displayDefaults.delete(t.name),t.kind===`rigid_mesh`)this.addRigid(t);else if(t.kind===`boxes`)this.addBoxes(t);else if(t.kind===`mesh`)this.addMesh(t);else if(t.kind===`points`||t.kind===`curves`||t.kind===`polyline`)this.addItems(t);else if(t.kind===`labels`){let e=t.arrays.values?.data;this.objects.set(t.name,{kind:`labels`,name:t.name,obj:t,values:e?Float32Array.from(e):null})}}addRigid(e){let t=this.nextId++,n=new we(e.name,t,e),r=n.numSegments,i={kind:`rigid`,name:e.name,id:t,geo:n,gpu:this.newRigid(n),poseData:new Float32Array(8*r),poseVersion:0,colors:new Uint32Array(r),colorVersion:0,segmentKey:``,faceKey:``};for(let e=0;e<r;e++)i.poseData[8*e+7]=1;this.setColors(i,e.arrays.segment_colors),e.arrays.poses?this.setPoses(i,e.arrays.poses):this.uploadPoses(i),this.objects.set(e.name,i)}addBoxes(e){let t=this.nextId++,n={kind:`boxes`,name:e.name,id:t,obj:{...e,arrays:{...e.arrays}},gpu:this.newBoxes(),geo:new De(e.name,t),colors:/* @__PURE__ */ new Uint32Array,version:0,segmentKey:``,faceKey:``};this.objects.set(e.name,n),this.fillBoxes(n)}addMesh(e){let t=this.nextId++,n=new Te(e.name,t,e);n.values=e.attrs.quantity&&{info:e.attrs.quantity,data:null};let r={kind:`mesh`,name:e.name,id:t,geo:n,gpu:this.newMesh(n),color:e.attrs.color,version:0,segmentKey:``,faceKey:``};this.objects.set(e.name,r),this.setMesh(r,e.arrays)}setMesh(e,{vertices:t,values:n}){t&&(e.geo.setVertices(t.data),e.version++);let r=!!n&&this.setValues(e,n);(t||r)&&this.uploadMesh(e,!!t,r)}setValues({geo:e},t){return e.values?(e.values.data=Float32Array.from(t.data),!0):!1}addItems(e){let t=this.nextId++,n={name:e.name,id:t,color:e.attrs.color,segmentKey:``,faceKey:``},r=e.kind===`points`?{kind:`points`,geo:new Oe(e.name,t),obj:{...e,arrays:{...e.arrays}},gpu:this.newPoints(),...n}:{kind:`curves`,geo:new Ee(e.name,t,e),gpu:this.newCurves(),...n};r.kind===`points`&&(r.geo.defaultRadius=e.attrs.radius),r.geo.values=e.attrs.quantity&&{info:e.attrs.quantity,data:null},this.objects.set(e.name,r),this.setItems(r,e.arrays)}setItems(e,t){let{points:n,vertices:r,radii:i,values:a}=t;if(e.kind===`points`){let t=e.geo;if(n&&(t.points=Float32Array.from(n.data),t.radii=i?Float32Array.from(i.data):null),t.hidden=new Uint8Array(t.count),this.isolated>=0)for(let e=0;e<t.count;e++)t.hidden[e]=this.envOf(t.points[3*e],t.points[3*e+1])===this.isolated?0:1}else{let t=e.geo,i=r??n;i&&t.setNodes(i.data),t.isolated=this.isolatedInstance(t.instances,t.nodes)}a&&this.setValues(e,a),this.uploadItems(e)}applyFrame(e){for(let[t,n]of Object.entries(e)){let e=this.objects.get(t);e&&(e.kind===`rigid`?(n.poses&&this.setPoses(e,n.poses),n.segment_colors&&this.setColors(e,n.segment_colors)):e.kind===`labels`?n.values&&(e.values=Float32Array.from(n.values.data)):e.kind===`mesh`?this.setMesh(e,n):B(e)?this.setItems(e,n):(Object.assign(e.obj.arrays,n),this.fillBoxes(e)))}}setPoses(e,t){let n=e.poseData,r=e.geo.numSegments;for(let e=0;e<r;e++){for(let r=0;r<3;r++)n[8*e+r]=t.data[7*e+r];for(let r=0;r<4;r++)n[8*e+4+r]=t.data[7*e+3+r]}e.geo.poses=new Float32Array(t.data),e.poseVersion++,this.uploadPoses(e)}setColors(e,t){let n=t.data;for(let t=0;t<e.colors.length;t++)e.colors[t]=M(n[3*t],n[3*t+1],n[3*t+2]);e.colorVersion++}fillBoxes(e){let{attrs:t,arrays:n}=e.obj,r=n.lo.data,i=n.hi.data,a=r.length/3,o=new Uint8Array(a);if(this.isolated>=0)for(let e=0;e<a;e++)o[e]=this.envOf(.5*(r[3*e]+i[3*e]),.5*(r[3*e+1]+i[3*e+1]))===this.isolated?0:1;e.geo.set(r,i,o);let s=n.colors?.data,c=t.color;e.colors=new Uint32Array(a);for(let t=0;t<a;t++)e.colors[t]=s?M(s[3*t],s[3*t+1],s[3*t+2]):M(c[0],c[1],c[2]);e.version++,this.uploadBoxes(e)}isolatedInstance(e,t){return this.isolated<0||e>1||!t.length?this.isolated:this.envOf(t[0],t[1])===this.isolated?0:-2}setIsolated(e){if(e!==this.isolated){this.isolated=e;for(let t of this.objects.values())t.kind===`rigid`?t.geo.isolated=e:t.kind===`mesh`?t.geo.isolated=this.isolatedInstance(t.geo.instances,t.geo.pos):t.kind===`boxes`?this.fillBoxes(t):t.kind!==`labels`&&this.setItems(t,{})}}setSelection(e,t,n){this.selection.clear();let r=e=>{let t=this.selection.get(e);return t||this.selection.set(e,t={faces:[],segments:[],activeFace:-1,activeSegment:-1}),t};for(let n of t)e===z.Face&&r(n.object).faces.push(n.index),e===z.Body&&r(n.object).segments.push(n.index);n&&e===z.Face&&(r(n.object).activeFace=n.index),n&&e===z.Body&&(r(n.object).activeSegment=n.index),this.selectionVersion++}hiddenChanged(){this.hiddenVersion++}syncFlags(){let e=Math.max(this.settings.flatEdgeAngle,0);for(let t of this.objects.values()){if(t.kind===`labels`||B(t))continue;let n=this.selection.get(t.id),r=`${this.selectionVersion}/${this.hiddenVersion}/${this.isolated}/${t.kind===`rigid`?t.colorVersion:0}`;if(r!==t.segmentKey){t.segmentKey=r;let e=t.geo.numSegments,i=new Uint32Array(2*e);for(let n=0;n<e;n++)t.kind===`rigid`&&(i[2*n]=t.colors[n]),i[2*n+1]=+!t.geo.segmentVisible(n);for(let t of n?.segments??[])t<e&&(i[2*t+1]|=2);n&&n.activeSegment>=0&&n.activeSegment<e&&(i[2*n.activeSegment+1]|=4),this.uploadSegments(t,i)}let i=`${this.selectionVersion}/${e}/${t.kind===`boxes`||t.kind===`mesh`&&e>0?t.version:0}`;if(i!==t.faceKey){t.faceKey=i;let r=t.geo.numFaces,a=new Uint32Array(r);if(e>0){let n=t.geo.flatMask(e);for(let e=0;e<r;e++)a[e]=n[e%n.length]<<2}if(t.kind===`boxes`)for(let e=0;e<r;e++)t.geo.hidden[Math.floor(e/12)]&&(a[e]|=32);for(let e of n?.faces??[])e<r&&(a[e]|=1);n&&n.activeFace>=0&&n.activeFace<r&&(a[n.activeFace]|=2),this.uploadFaces(t,a)}}}wholeSelected(e){return!!this.selection.get(e.id)?.segments.length}coloring(e){let t=e.geo.values,n=this.displayOf(e.name);if(!t?.data||!n.colored)return{mode:0,row:0,range:[0,1]};let r=t.info.range;if(!r){let e=1/0,n=-1/0;for(let r of t.data)Number.isFinite(r)&&(r<e&&(e=r),r>n&&(n=r));r=e>n?[0,1]:[e,Math.max(n,e+1e-6)]}return{mode:t.info.on===`vertex`?2:3,row:g(n.colormap||t.info.colormap),range:r}}legends(){let e=/* @__PURE__ */ new Map;for(let t of this.objects.values()){if(t.kind!==`mesh`&&t.kind!==`points`&&t.kind!==`curves`)continue;let n=this.shown(t.name)?this.coloring(t):null;if(!n?.mode)continue;let r=Ce(t.geo.values.info),i=`${r}/${n.row}/${n.range}`;e.set(i,{title:e.has(i)?r:`${t.name}: ${r}`,colormap:p[n.row],range:n.range})}return[...e.values()]}kindOf(e){return this.objects.get(e)?.kind}quantityOf(e){let t=this.objects.get(e);return t&&`color`in t?t.geo.values?.info??null:null}objectNames(){return[...this.objects.values()].filter(e=>e.kind!==`labels`).map(e=>e.name)}geometries(){let e=[];for(let t of this.objects.values())t.kind!==`labels`&&e.push(t.geo);return e}geoById(e){return e===0||e===4294967295?void 0:this.geometries().find(t=>t.id===e)}displayOf(e){let t=this.display.get(e);return t||this.display.set(e,t={...ke(),...this.displayDefaults.get(e)}),t}shown(e){return this.displayOf(e).visible!==!1}transparent(e){return!B(e)&&this.displayOf(e.name).opacity<.999}envInfo(){let e=[...this.objects.values()],t=e.find(e=>e.kind===`rigid`)??e.find(e=>e.kind===`mesh`||e.kind===`curves`&&e.geo.instances>1);return t?.kind===`rigid`?{id:t.id,instances:t.geo.instances,bodies:t.geo.B,offsets:t.geo.offsets,stride:4}:t?.kind===`mesh`||t?.kind===`curves`?{id:t.id,instances:t.geo.instances,bodies:+(t.kind===`mesh`),offsets:t.geo.offsets,stride:3}:null}envOf(e,t){let n=this.envInfo();if(!n)return-1;let r=-1,i=1/0;for(let a=0;a<n.instances;a++){let o=(e-n.offsets[n.stride*a])**2+(t-n.offsets[n.stride*a+1])**2;o<i&&(i=o,r=a)}return r}meshBounds=/* @__PURE__ */ new WeakMap;boundsOf(e){let t=`${e.kind===`rigid`?e.poseVersion:e.version}/${this.isolated}/${this.hiddenVersion}`,n=this.meshBounds.get(e);return n?.key!==t&&this.meshBounds.set(e,n={key:t,box:e.kind===`mesh`||e.geo.poses?e.geo.bounds():null}),n.box}bounds(){let e=[1/0,1/0,1/0],t=[-1/0,-1/0,-1/0],n=(n,r=0)=>{for(let i=0;i<3;i++)e[i]=Math.min(e[i],n[r+i]),t[i]=Math.max(t[i],n[r+i])};for(let e of this.objects.values())if(e.kind!==`labels`&&this.shown(e.name)){if(e.kind===`rigid`||e.kind===`mesh`)for(let t of this.boundsOf(e)??[])n(t);else if(e.kind===`curves`)for(let t of e.geo.bounds()??[])n(t);else if(e.kind===`points`)for(let t=0;t<e.geo.count;t++)e.geo.hidden[t]||n(e.geo.points,3*t);else if(!e.geo.userHidden)for(let t=0;t<e.geo.numVertices;t++)e.geo.hidden[Math.floor(t/8)]||n(e.geo.pos,3*t)}return Number.isFinite(e[0])?[e,t]:null}get viewport(){return[this.size[0]||1,this.size[1]||1]}resize(){let e=Math.min(window.devicePixelRatio||1,this.maxPixelRatio),t=Math.max(1,Math.floor(this.canvas.clientWidth*e)),n=Math.max(1,Math.floor(this.canvas.clientHeight*e));return t===this.size[0]&&n===this.size[1]?!1:(this.canvas.width=t,this.canvas.height=n,this.size=[t,n],!0)}get wireMode(){return this.settings.shading===`wireframe`}overlays(){let e=this.sliceOverlay(),t=[];if(this.layout){let n=[];for(let e of this.objects.values())if(e.kind===`labels`)for(let t of be(e.obj,e.values))(this.isolated<0||this.envOf(t.anchor[0],t.anchor[1])===this.isolated)&&n.push(t);this.settings.grid&&n.push(...xe(this.camera,this.size,this.settings.theme===`dark`)),e.label&&n.push(e.label),n.push(...this.overlay.labels);let r=this.camera;this.layout.layout(n,{eye:r.eye(),forward:r.forward(),near:r.nearPlane(),fovy:r.fovy,height:this.size[1],ortho:r.ortho,viewHeight:r.viewHeight()},t)}return{lines:new Float32Array([...e.lines,...this.overlay.lines]),glyphs:new Float32Array(t)}}sliceOverlay(){let e=this.settings.slice,t=e.enabled&&e.show?this.bounds():null;if(!t)return{lines:[],label:null};let[n,r]=t,i=e.axis,a=(i+1)%3,o=(i+2)%3;for(let e=0;e<3;e++){let t=.05*(r[e]-n[e])+.01;n[e]-=t,r[e]+=t}let s=[0,1,2,3].map(t=>{let s=[0,0,0];return s[i]=e.offset,s[a]=t===1||t===2?r[a]:n[a],s[o]=t>=2?r[o]:n[o],s}),c=[.4,.82,1,.9],l=[];for(let e=0;e<4;e++)l.push(...s[e],1.5,...s[(e+1)%4],.3,...c,0,0,0,0);return{lines:l,label:{text:`${`xyz`[i]} = ${pe(e.offset,.001)}`,anchor:s[2],color:c,align:[0,0],offset:[6,-16],worldHeight:0,sizePx:12,halo:[.05,.05,.06,.75],hiddenAlpha:.5}}}},V=class extends Error{};function je(e){let t=e.getContext(`webgl2`,{alpha:!1,antialias:!1,depth:!1,powerPreference:`high-performance`});if(!t)throw new V(`WebGL2 is not available in this browser`);if(!t.getExtension(`EXT_color_buffer_float`)&&!t.getExtension(`EXT_color_buffer_half_float`))throw new V(`this GPU cannot render to half-float textures`);let n=t.getExtension(`EXT_clip_control`);n&&n.clipControlEXT(n.LOWER_LEFT_EXT,n.ZERO_TO_ONE_EXT);let r=t.getInternalformatParameter(t.RENDERBUFFER,t.RGBA16F,t.SAMPLES);return{gl:t,zeroToOne:!!n,samples:Math.min(4,r?.[0]??0)}}function Me({gl:e,zeroToOne:t},n){let r=`#version 300 es\n${[...n.defines??[],...t?[`CLIP_ZO`]:[]].map(e=>`#define ${e}\n`).join(``)}`,i=e.createProgram(),a=[[e.VERTEX_SHADER,n.vert],[e.FRAGMENT_SHADER,n.frag]].map(([t,n])=>{let a=e.createShader(t);return e.shaderSource(a,r+n),e.compileShader(a),e.attachShader(i,a),a});return e.linkProgram(i),{program:i,shaders:a}}async function Ne({gl:e},{program:t}){let n=e.getExtension(`KHR_parallel_shader_compile`);for(;n&&!e.isContextLost()&&!e.getProgramParameter(t,n.COMPLETION_STATUS_KHR);)await new Promise(e=>setTimeout(e,4))}function Pe({gl:e},{program:t,shaders:n},r){if(!e.getProgramParameter(t,e.LINK_STATUS)){let i=n.map(t=>e.getShaderInfoLog(t)).join(`
`)+e.getProgramInfoLog(t);throw Error(e.isContextLost()?`WebGL context lost`:`shader ${r}: ${i}`)}for(let t of n)e.deleteShader(t);e.useProgram(t);let i=e.getUniformBlockIndex(t,`Frame`);i!==e.INVALID_INDEX&&e.uniformBlockBinding(t,i,0);let a={program:t,uniforms:{},units:{}},o=[e.SAMPLER_2D,e.SAMPLER_2D_SHADOW,e.UNSIGNED_INT_SAMPLER_2D];for(let n=0;n<e.getProgramParameter(t,e.ACTIVE_UNIFORMS);n++){let{name:r,type:i}=e.getActiveUniform(t,n),s=e.getUniformLocation(t,r);s&&(a.uniforms[r]=s,o.includes(i)&&e.uniform1i(s,a.units[r]=Object.keys(a.units).length))}return a}function H(e,t,n,r,i=e.NEAREST,a=1){let o=e.getParameter(e.MAX_TEXTURE_SIZE);if(n>o||r>o)throw Error(`the scene needs a ${n} x ${r} texture; WebGL allows ${o} here`);let s=e.createTexture();e.bindTexture(e.TEXTURE_2D,s),e.texStorage2D(e.TEXTURE_2D,a,t,n,r),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,i),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,a>1?e.LINEAR_MIPMAP_LINEAR:i);for(let t of[e.TEXTURE_WRAP_S,e.TEXTURE_WRAP_T])e.texParameteri(e.TEXTURE_2D,t,e.CLAMP_TO_EDGE);return s}function U(e,t,n,r=0){let i=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,i);let a=(t,n)=>{n instanceof WebGLRenderbuffer?e.framebufferRenderbuffer(e.FRAMEBUFFER,t,e.RENDERBUFFER,n):e.framebufferTexture2D(e.FRAMEBUFFER,t,e.TEXTURE_2D,n,r)};t.forEach((t,n)=>a(e.COLOR_ATTACHMENT0+n,t)),n&&a(n.attachment,n.target),e.drawBuffers(t.length?t.map((t,n)=>e.COLOR_ATTACHMENT0+n):[e.NONE]);let o=e.checkFramebufferStatus(e.FRAMEBUFFER);if(o!==e.FRAMEBUFFER_COMPLETE&&!e.isContextLost())throw new V(`framebuffer incomplete (0x${o.toString(16)})`);return i}function W(e,t,n,r,i){let a=e.createRenderbuffer();return e.bindRenderbuffer(e.RENDERBUFFER,a),e.renderbufferStorageMultisample(e.RENDERBUFFER,t,n,r,i),a}var G=2048,K=1024,q=2048,Fe=7,Ie=16,J=5,Y=8,Le={gridMain:{vert:r,frag:i},gridPre:{vert:r,frag:i,defines:[`PREPASS`]},ssao:{vert:r,frag:a},blur:{vert:r,frag:a,defines:[`BLUR`]},composite:{vert:r,frag:o},compositeOit:{vert:r,frag:o,defines:[`OIT`]},lines:{vert:s,frag:c},text:{vert:l,frag:u}},Re={Main:[e,[]],Transparent:[e,[`OIT`]],Wire:[e,[`WIRE`]],Pre:[t,[]],Shadow:[n,[`SHADOW`]]},ze=[`rigidMain`,`rigidPre`,`rigidShadow`,`boxesMain`,`boxesPre`,`boxesShadow`,`gridMain`,`gridPre`,`ssao`,`blur`,`composite`,`text`],Be=[`rigidTransparent`,`boxesTransparent`,`compositeOit`,`rigidWire`,`boxesWire`,`lines`],X={mesh:[`meshMain`,`meshPre`,`meshShadow`],points:[`pointsMain`,`pointsPre`],curves:[`curvesMain`,`curvesPre`]};function Ve(e){if(Le[e])return Le[e];let[,t,n,r]=e.match(/^([a-z]+)([A-Z]\w+)(?::(\w+))?$/),i=r?[`STYLE_${r.toUpperCase()}`]:[];if(t===`points`||t===`curves`)return{vert:`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform bool sliced;
bool clipped(vec3 p) {
return sliced && dot(frame.slice.xyz, p) > frame.slice.w;
}
uniform uint first;
flat out uint v_index;
flat out vec2 v_values;
out vec3 v_proxy;
#ifdef POINTS
layout(location = 0) in vec4 a_point;
layout(location = 1) in float a_value;
flat out vec4 v_sphere;
void main() {
float r = a_point.w;
vec3 c = (frame.view * vec4(a_point.xyz, 1.0)).xyz;
int k = gl_VertexID % 6;
vec2 corner = vec2(k == 0 || k == 3 || k == 5 ? -1.0 : 1.0, k < 2 || k == 3 ? -1.0 : 1.0);
v_proxy = vec3(c.xy + corner * r * 1.3, c.z + r);
gl_Position = to_clip(frame.proj * vec4(v_proxy, 1.0));
if (clipped(a_point.xyz)) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
v_sphere = vec4(c, r);
v_values = vec2(a_value);
v_index = first + uint(gl_InstanceID);
}
#else
layout(location = 0) in vec3 a_from;
layout(location = 1) in vec3 a_to;
layout(location = 2) in vec2 a_values;
uniform float radius;
flat out vec3 v_from;
flat out vec3 v_to;
const int BOX[36] = int[36](0, 1, 3, 0, 3, 2,  4, 6, 7, 4, 7, 5,  0, 4, 5, 0, 5, 1,
2, 3, 7, 2, 7, 6,  0, 2, 6, 0, 6, 4,  1, 5, 7, 1, 7, 3);
void main() {
vec3 axis = a_to - a_from;
float len = length(axis);
vec3 dir = len > 1e-12 ? axis / len : vec3(0.0, 0.0, 1.0);
vec3 t = normalize(cross(dir, abs(dir.x) > 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
vec3 b = cross(dir, t);
int k = BOX[gl_VertexID];
vec3 f = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
v_proxy = a_from + dir * (f.z * (len + 2.0 * radius) - radius) + (t * (f.x * 2.0 - 1.0) + b * (f.y * 2.0 - 1.0)) * radius * 1.01;
gl_Position = to_clip(frame.view_proj * vec4(v_proxy, 1.0));
v_from = a_from;
v_to = a_to;
v_values = a_values;
v_index = first + uint(gl_InstanceID);
}
#endif
`,frag:`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform bool sliced;
bool clipped(vec3 p) {
return sliced && dot(frame.slice.xyz, p) > frame.slice.w;
}
#ifndef PREPASS
uniform sampler2DShadow shadow_map;
uniform sampler2D ao_tex;
uniform sampler2D matcap_tex;
uniform sampler2D colormaps;
uniform sampler2D env_tex;
struct Surface {
vec3 albedo;
vec3 n;
vec3 v;
vec3 p;
float ao;
float shadow;
float metallic;
float roughness;
};
vec3 value_color(float value, vec2 range, float row) {
float t = (value - range.x) / max(range.y - range.x, 1e-20);
vec2 uv = vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, (row + 0.5) / float(textureSize(colormaps, 0).y));
return textureLod(colormaps, uv, 0.0).rgb;
}
float sample_ao() {
return mix(1.0, texelFetch(ao_tex, ivec2(gl_FragCoord.xy), 0).r, frame.style.x);
}
float sample_shadow(vec3 p, vec3 n) {
if (frame.style.z < 0.5) return 1.0;
vec4 lp = frame.light_view_proj * vec4(p + n * 0.01, 1.0);
vec2 uv = lp.xy * 0.5 + 0.5;
if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || lp.z > 1.0) return 1.0;
vec2 texel = 1.0 / vec2(textureSize(shadow_map, 0));
float lit = 0.0;
for (int y = -1; y <= 1; y++)
for (int x = -1; x <= 1; x++)
lit += textureLod(shadow_map, vec3(uv + vec2(x, y) * texel, lp.z - 0.0015), 0.0);
return mix(1.0, lit / 9.0, frame.sun_dir.w);
}
vec2 env_uv(vec3 d) {
float phi = atan(d.y, d.x) + frame.env.x;
float theta = acos(clamp(d.z, -1.0, 1.0));
return vec2(phi / (2.0 * PI) + 0.5, theta / PI);
}
vec3 env_irradiance(vec3 n) {
float c = cos(frame.env.x);
float s = sin(frame.env.x);
vec3 d = vec3(c * n.x - s * n.y, s * n.x + c * n.y, n.z);
vec3 r = frame.sh[0].rgb * 0.886227;
r += frame.sh[1].rgb * (1.023328 * d.y) + frame.sh[2].rgb * (1.023328 * d.z) + frame.sh[3].rgb * (1.023328 * d.x);
r += frame.sh[4].rgb * (0.858086 * d.x * d.y) + frame.sh[5].rgb * (0.858086 * d.y * d.z);
r += frame.sh[6].rgb * (0.247708 * (3.0 * d.z * d.z - 1.0));
r += frame.sh[7].rgb * (0.858086 * d.x * d.z) + frame.sh[8].rgb * (0.429043 * (d.x * d.x - d.y * d.y));
return max(r, vec3(0.0));
}
#if defined(STYLE_MATCAP)
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
vec4 m = textureLod(matcap_tex, vec2(n.x, -n.y) * 0.485 + 0.5, 0.0);
vec3 tint = mix(vec3(1.0), s.albedo * 1.6, frame.style2.x);
float occlusion = s.ao * mix(0.6, 1.0, s.shadow);
return (m.rgb * tint + vec3(m.a)) * occlusion;
}
#elif defined(STYLE_PBR)
vec3 env_brdf(vec3 f0, float roughness, float n_dot_v) {
const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
vec4 r = roughness * c0 + c1;
float a004 = min(r.x * r.x, exp2(-9.28 * n_dot_v)) * r.x + r.y;
vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
return f0 * ab.x + ab.y;
}
vec3 shade(Surface s) {
float n_dot_v = max(dot(s.n, s.v), 1e-4);
vec3 f0 = mix(vec3(0.04), s.albedo, s.metallic);
vec3 diffuse = s.albedo * (1.0 - s.metallic) * env_irradiance(s.n);
float lod = sqrt(s.roughness) * frame.env.z;
vec3 reflected = textureLod(env_tex, env_uv(reflect(-s.v, s.n)), lod).rgb;
vec3 specular = reflected * env_brdf(f0, s.roughness, n_dot_v);
float occlusion = s.ao * mix(0.35, 1.0, s.shadow);
return (diffuse + specular) * occlusion * frame.env.y;
}
#elif defined(STYLE_TECHNICAL)
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
float t = dot(n, normalize(vec3(-0.40, 0.60, 0.70))) * 0.5 + 0.5;
float k = frame.style2.x;
float contrast = frame.style2.y;
vec3 cool = s.albedo * (1.0 - 0.45 * contrast) * pow(vec3(0.90, 0.96, 1.10), vec3(k));
vec3 warm = s.albedo * (1.0 + 0.10 * contrast) * pow(vec3(1.06, 1.02, 0.92), vec3(k));
float occlusion = mix(0.7, 1.0, s.ao) * mix(0.75, 1.0, s.shadow);
return mix(cool, warm, t) * occlusion;
}
#else
float wrap_diffuse(vec3 n, vec3 l, float wrap) {
return max((dot(n, l) + wrap) / (1.0 + wrap), 0.0);
}
vec3 shade(Surface s) {
vec3 n = to_view(s.n);
vec3 key = normalize(vec3(-0.45, 0.60, 0.66));
vec3 fill = normalize(vec3(0.80, 0.05, 0.60));
vec3 rim = normalize(vec3(0.10, 0.45, -0.89));
float wrap = frame.style2.y;
float diffuse = 0.80 * wrap_diffuse(n, key, wrap)
+ 0.30 * wrap_diffuse(n, fill, wrap)
+ 0.25 * max(dot(n, rim), 0.0);
float sky = s.n.z * 0.5 + 0.5;
float ambient = frame.style2.z * mix(0.55, 1.0, sky);
vec3 h = normalize(key + vec3(0.0, 0.0, 1.0));
float spec = pow(max(dot(n, h), 0.0), 60.0) * frame.style2.x;
float occlusion = s.ao * mix(0.55, 1.0, s.shadow);
return s.albedo * (ambient + diffuse) * occlusion + vec3(spec) * occlusion;
}
#endif
#endif
flat in uint v_index;
flat in vec2 v_values;
in vec3 v_proxy;
struct Hit {
vec3 pos;
vec3 normal;
vec3 view_normal;
float along;
float depth;
};
#ifdef POINTS
flat in vec4 v_sphere;
Hit trace() {
vec3 o = vec3(0.0);
vec3 d = normalize(v_proxy);
if (is_ortho()) {
o = v_proxy + vec3(0.0, 0.0, 1.0);
d = vec3(0.0, 0.0, -1.0);
}
vec3 oc = o - v_sphere.xyz;
float b = dot(oc, d);
float h = b * b - (dot(oc, oc) - v_sphere.w * v_sphere.w);
if (h < 0.0) discard;
vec3 p = o + d * (-b - sqrt(h));
Hit hit;
hit.view_normal = (p - v_sphere.xyz) / v_sphere.w;
hit.pos = (frame.inv_view * vec4(p, 1.0)).xyz;
hit.normal = normalize((frame.inv_view * vec4(hit.view_normal, 0.0)).xyz);
hit.along = 0.0;
vec4 clip = frame.proj * vec4(p, 1.0);
hit.depth = clip.z / clip.w;
return hit;
}
#else
flat in vec3 v_from;
flat in vec3 v_to;
uniform float radius;
float capsule_hit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float r) {
vec3 ba = pb - pa;
vec3 oa = ro - pa;
float baba = dot(ba, ba);
float bard = dot(ba, rd);
float baoa = dot(ba, oa);
float rdoa = dot(rd, oa);
float oaoa = dot(oa, oa);
float a = baba - bard * bard;
float b = baba * rdoa - baoa * bard;
float c = baba * oaoa - baoa * baoa - r * r * baba;
float h = b * b - a * c;
if (h >= 0.0 && abs(a) > 1e-12) {
float t = (-b - sqrt(h)) / a;
float y = baoa + t * bard;
if (y > 0.0 && y < baba) return t;
}
float best = -1.0;
for (int e = 0; e < 2; e++) {
vec3 oc = e == 0 ? oa : ro - pb;
float b2 = dot(rd, oc);
float h2 = b2 * b2 - (dot(oc, oc) - r * r);
if (h2 > 0.0) {
float t2 = -b2 - sqrt(h2);
if (t2 > 0.0 && (best < 0.0 || t2 < best)) best = t2;
}
}
return best;
}
Hit trace() {
vec3 ro = frame.camera_pos.xyz;
vec3 rd = normalize(v_proxy - ro);
if (is_ortho()) {
rd = -normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
ro = v_proxy - rd * (2.0 * (length(v_to - v_from) + 4.0 * radius));
}
float t = capsule_hit(ro, rd, v_from, v_to, radius);
if (t < 0.0) discard;
Hit hit;
hit.pos = ro + rd * t;
vec3 ba = v_to - v_from;
hit.along = clamp(dot(hit.pos - v_from, ba) / max(dot(ba, ba), 1e-20), 0.0, 1.0);
hit.normal = normalize(hit.pos - (v_from + ba * hit.along));
hit.view_normal = to_view(hit.normal);
vec4 clip = frame.view_proj * vec4(hit.pos, 1.0);
hit.depth = clip.z / clip.w;
if (clipped(hit.pos)) discard;
return hit;
}
#endif
#ifdef PREPASS
uniform uint object_id;
uniform bool selected;
layout(location = 0) out vec4 normal;
layout(location = 1) out uvec4 ids;
void main() {
Hit hit = trace();
normal = vec4(hit.view_normal, 1.0);
ids = uvec4(object_id, v_index, 0u, selected ? 1u : 0u);
gl_FragDepth = hit.depth;
}
#else
uniform vec4 material;
uniform uint color_mode;
uniform vec3 base_color;
uniform vec2 scalar_range;
uniform float cmap_row;
out vec4 color;
void main() {
Hit hit = trace();
Surface s;
s.p = hit.pos;
s.n = hit.normal;
s.v = view_dir(hit.pos);
s.albedo = color_mode == 0u ? base_color : value_color(mix(v_values.x, v_values.y, hit.along), scalar_range, cmap_row);
s.ao = sample_ao();
s.shadow = sample_shadow(s.p, s.n);
s.metallic = material.x;
s.roughness = material.y;
color = vec4(shade(s) * frame.style.y, 1.0);
gl_FragDepth = hit.depth;
}
#endif
`,defines:[t.toUpperCase(),...n===`Pre`?[`PREPASS`]:[],...i]};let[a,o]=Re[n];return{vert:`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
mat4 view;
mat4 proj;
mat4 view_proj;
mat4 inv_view_proj;
mat4 inv_proj;
mat4 inv_view;
mat4 light_view_proj;
vec4 camera_pos;
vec4 viewport;
vec4 sun_dir;
vec4 bg_top;
vec4 bg_bottom;
vec4 grid_minor;
vec4 grid_major;
vec4 grid_params;
vec4 grid_plane;
vec4 axis_u;
vec4 axis_v;
vec4 wire;
vec4 wire_mode;
vec4 select_color;
vec4 active_color;
vec4 outline_color;
vec4 style;
vec4 style2;
vec4 env;
vec4 ao;
vec4 post;
vec4 slice;
vec4 sh[9];
} frame;
const float PI = 3.14159265358979;
const uint GROUND_ID = 0xffffffffu;
vec4 to_clip(vec4 p) {
#ifdef CLIP_ZO
return p;
#else
return vec4(p.xy, 2.0 * p.z - p.w, p.w);
#endif
}
vec3 srgb_to_linear(vec3 c) {
return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 linear_to_srgb(vec3 c) {
vec3 x = clamp(c, 0.0, 1.0);
return mix(1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, x * 12.92, lessThanEqual(x, vec3(0.0031308)));
}
vec3 unpack_srgb(uint c) {
return srgb_to_linear(vec3(uvec3(c, c >> 8u, c >> 16u) & 255u) / 255.0);
}
bool is_ortho() {
return frame.camera_pos.w > 0.5;
}
vec3 view_dir(vec3 p) {
if (is_ortho()) return normalize(vec3(frame.view[0].z, frame.view[1].z, frame.view[2].z));
return normalize(frame.camera_pos.xyz - p);
}
float view_depth(float depth) {
vec4 v = frame.inv_proj * vec4(0.0, 0.0, max(depth, 1e-7), 1.0);
return -v.z / v.w;
}
bool occluded(float scene_depth, float depth) {
return view_depth(scene_depth) < view_depth(depth) * 0.997 - 1e-4;
}
vec3 to_view(vec3 n) {
return normalize((frame.view * vec4(n, 0.0)).xyz);
}
uniform uint object_id;
uniform uint box_flags;
uniform usampler2D faces;
ivec2 face_texel(uint i) {
return ivec2(i & 2047u, i >> 11u);
}
#if defined(RIGID) || defined(MESH)
ivec2 texel(uint i) {
return ivec2(i & 1023u, i >> 10u);
}
uniform uvec2 counts;
uniform usampler2D segments;
#endif
#if defined(MESH)
uniform highp sampler2D positions;
uniform highp sampler2D normals;
uniform highp sampler2D face_values;
uniform usampler2D triangles;
uniform bool smooth_normals;
uniform uint color_mode;
uniform vec3 base_color;
#elif defined(RIGID)
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in uvec2 a_ids;
layout(location = 3) in vec3 a_offset;
uniform sampler2D poses;
vec3 quat_rotate(vec4 q, vec3 v) {
vec3 u = 2.0 * cross(q.xyz, v);
return v + q.w * u + cross(q.xyz, u);
}
#else
layout(location = 0) in vec3 a_p0;
layout(location = 1) in vec3 a_p1;
layout(location = 2) in vec3 a_p2;
layout(location = 3) in vec3 a_lo;
layout(location = 4) in vec3 a_hi;
layout(location = 5) in uint a_color;
#endif
out vec3 v_world;
#ifndef SHADOW
out vec3 v_normal;
#ifdef MESH
out float v_value;
#endif
flat out vec3 v_color;
flat out uvec4 v_ids;
flat out uint v_face_flags;
out vec3 v_bary;
#endif
void main() {
uint inst = uint(gl_InstanceID);
#if defined(MESH)
uint s = inst;
uint t = uint(gl_VertexID / 3);
uvec3 v = texelFetch(triangles, texel(t), 0).xyz + inst * counts.x;
int corner = gl_VertexID % 3;
vec4 p0 = texelFetch(positions, texel(v.x), 0);
vec4 p1 = texelFetch(positions, texel(v.y), 0);
vec4 p2 = texelFetch(positions, texel(v.z), 0);
vec4 pv = corner == 0 ? p0 : corner == 1 ? p1 : p2;
vec3 p = pv.xyz;
uint face = inst * counts.y + t;
uint face_flags = texelFetch(faces, face_texel(face), 0).x;
uvec2 seg = texelFetch(segments, texel(s), 0).xy;
vec3 c = cross(p1.xyz - p0.xyz, p2.xyz - p0.xyz);
vec3 n = dot(c, c) > 1e-30 ? normalize(c) : vec3(0.0, 0.0, 1.0);
#ifndef SHADOW
if (smooth_normals) {
vec3 vn = texelFetch(normals, texel(corner == 0 ? v.x : corner == 1 ? v.y : v.z), 0).xyz;
if (dot(vn, vn) > 1e-30) n = normalize(vn);
}
v_value = color_mode == 3u ? texelFetch(face_values, texel(face), 0).x : pv.w;
#endif
#elif defined(RIGID)
uint s = inst * counts.x + a_ids.x;
vec4 q = texelFetch(poses, texel(2u * s + 1u), 0);
vec3 p = texelFetch(poses, texel(2u * s), 0).xyz + quat_rotate(q, a_pos) + a_offset;
vec3 n = quat_rotate(q, a_normal);
uvec2 seg = texelFetch(segments, texel(s), 0).xy;
uint face = inst * counts.y + a_ids.y;
uint face_flags = texelFetch(faces, face_texel(face), 0).x;
#else
uint s = 0u;
vec3 size = a_hi - a_lo;
vec3 p0 = a_lo + a_p0 * size, p1 = a_lo + a_p1 * size, p2 = a_lo + a_p2 * size;
int corner = gl_VertexID % 3;
vec3 p = corner == 0 ? p0 : corner == 1 ? p1 : p2;
vec3 c = cross(p1 - p0, p2 - p0);
vec3 n = dot(c, c) > 1e-30 ? normalize(c) : vec3(0.0, 0.0, 1.0);
uint face = inst * 12u + uint(gl_VertexID / 3);
uint face_flags = texelFetch(faces, face_texel(face), 0).x;
uvec2 seg = uvec2(a_color, box_flags | ((face_flags >> 5u) & 1u));
#endif
v_world = p;
#ifdef SHADOW
gl_Position = to_clip(frame.light_view_proj * vec4(p, 1.0));
#else
gl_Position = to_clip(frame.view_proj * vec4(p, 1.0));
v_normal = n;
#ifdef MESH
v_color = base_color;
#else
v_color = unpack_srgb(seg.x);
#endif
v_ids = uvec4(object_id, face, s, seg.y);
v_face_flags = face_flags;
int k = gl_VertexID % 3;
v_bary = vec3(k == 0, k == 1, k == 2);
#endif
if ((seg.y & 1u) != 0u) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}
`,frag:a,defines:[...o,t.toUpperCase(),...i]}}var He=e=>Math.max(1,Math.ceil(e/K)),Ue=class e extends Ae{ctx;backend=`WebGL2`;looks=null;programs=/* @__PURE__ */ new Map;jobs=/* @__PURE__ */ new Map;frame=new Float32Array(k.size);frameBuf;emptyVao;shadow;tex={};buf=[];fb={};oit=!1;boxTemplate;colormaps;lines;text=null;constructor(e,t){super(t),this.ctx=e;let{gl:n}=e;this.frameBuf=n.createBuffer(),n.bindBuffer(n.UNIFORM_BUFFER,this.frameBuf),n.bufferData(n.UNIFORM_BUFFER,k.size*4,n.DYNAMIC_DRAW),n.bindBufferBase(n.UNIFORM_BUFFER,0,this.frameBuf),this.emptyVao=n.createVertexArray();let r=H(n,n.DEPTH_COMPONENT24,G,G,n.LINEAR);n.texParameteri(n.TEXTURE_2D,n.TEXTURE_COMPARE_MODE,n.COMPARE_REF_TO_TEXTURE),n.texParameteri(n.TEXTURE_2D,n.TEXTURE_COMPARE_FUNC,n.LEQUAL),this.shadow={tex:r,fb:U(n,[],{attachment:n.DEPTH_ATTACHMENT,target:r})};let i=[];for(let e=0;e<36;e++)for(let t=0;t<3;t++)i.push(...L.slice(3*R[e-e%3+t],3*R[e-e%3+t]+3));this.boxTemplate=this.buffer(new Float32Array(i)),this.lines=this.instances(Ie),n.disable(n.CULL_FACE),n.disable(n.DITHER),n.pixelStorei(n.UNPACK_ALIGNMENT,1);let a=h();this.colormaps=H(n,n.SRGB8_ALPHA8,a.width,a.height,n.LINEAR),this.upload(this.colormaps,a.data,a.width,4,n.RGBA,n.UNSIGNED_BYTE)}static async create(t){let n=new e(je(t),t);n.warm(ze);for(let e of n.jobs.values())await Ne(n.ctx,e);for(let e of ze)n.program(e);return n}warm(e=Be){for(let t of e)!this.programs.has(t)&&!this.jobs.has(t)&&this.jobs.set(t,Me(this.ctx,Ve(t)))}program(e){let t=this.programs.get(e);return t||(this.warm([e]),this.programs.set(e,t=Pe(this.ctx,this.jobs.get(e),e)),this.jobs.delete(e)),t}destroy(){this.ctx.gl.getExtension(`WEBGL_lose_context`)?.loseContext()}setFont(e,t){let{gl:n}=this.ctx,r=H(n,n.RGBA8,e.width,e.height,n.LINEAR);n.texSubImage2D(n.TEXTURE_2D,0,0,0,e.width,e.height,n.RGBA,n.UNSIGNED_BYTE,t),this.text={atlas:r,...this.instances(24)},this.layout=new le(e)}buffer(e){let{gl:t}=this.ctx,n=t.createBuffer();return t.bindBuffer(t.ARRAY_BUFFER,n),t.bufferData(t.ARRAY_BUFFER,e,t.STATIC_DRAW),n}instances(e,t=Array(e/4).fill(4)){let{gl:n}=this.ctx,r=n.createVertexArray(),i=n.createBuffer();n.bindVertexArray(r),n.bindBuffer(n.ARRAY_BUFFER,i);let a=0;return t.forEach((t,n)=>{this.attribute(n,t,e*4,a,1),a+=4*t}),{vao:r,items:i}}attribute(e,t,n,r,i=0){let{gl:a}=this.ctx;a.enableVertexAttribArray(e),a.vertexAttribPointer(e,t,a.FLOAT,!1,n,r),a.vertexAttribDivisor(e,i)}intAttribute(e,t,n,r,i=0){let{gl:a}=this.ctx;a.enableVertexAttribArray(e),a.vertexAttribIPointer(e,t,a.UNSIGNED_INT,n,r),a.vertexAttribDivisor(e,i)}newRigid(e){let{gl:t}=this.ctx,n=new Float32Array(e.T*3*8),r=new Uint32Array(n.buffer),i=e.local,a=e.smooth?e.normals():null;for(let t=0;t<e.T;t++){let[o,s,c]=[0,1,2].map(n=>3*e.tris[3*t+n]),l=[0,1,2].map(e=>i[s+e]-i[o+e]),u=[0,1,2].map(e=>i[c+e]-i[o+e]),d=[l[1]*u[2]-l[2]*u[1],l[2]*u[0]-l[0]*u[2],l[0]*u[1]-l[1]*u[0]],f=Math.hypot(...d);d=f>1e-15?d.map(e=>e/f):[0,0,1],[o,s,c].forEach((o,s)=>{let c=(3*t+s)*8,l=a?.subarray(o,o+3),u=l?Math.hypot(...l):0;n.set([i[o],i[o+1],i[o+2],...l&&u>1e-15?l.map(e=>e/u):d],c),r[c+6]=e.vertexBody[o/3],r[c+7]=t})}let o=t.createVertexArray();t.bindVertexArray(o);let s=this.buffer(n);this.attribute(0,3,32,0),this.attribute(1,3,32,12),this.intAttribute(2,2,32,24);let c=this.buffer(e.offsets);this.attribute(3,3,16,0,1);let l=e.numSegments,u=Math.max(1,Math.ceil(2*l/K));return{vao:o,buffers:[s,c],faces:null,faceRows:0,rows:u,poses:H(t,t.RGBA32F,K,u),segments:H(t,t.RG32UI,K,Math.max(1,Math.ceil(l/K)))}}newBoxes(){let{gl:e}=this.ctx,t=e.createVertexArray();e.bindVertexArray(t),e.bindBuffer(e.ARRAY_BUFFER,this.boxTemplate);for(let e=0;e<3;e++)this.attribute(e,3,36,12*e);let n=e.createBuffer();return e.bindBuffer(e.ARRAY_BUFFER,n),this.attribute(3,3,28,0,1),this.attribute(4,3,28,12,1),this.intAttribute(5,1,28,24,1),{vao:t,buffers:[n],faces:null,faceRows:0,flags:0}}uploadPoses(e){this.upload(e.gpu.poses,e.poseData,K,4,this.ctx.gl.RGBA,this.ctx.gl.FLOAT)}uploadBoxes(e){let{gl:t}=this.ctx,n=e.geo.boxes,r=e.geo.pos,i=new Float32Array(n*Fe),a=new Uint32Array(i.buffer);for(let t=0;t<n;t++){let n=t*Fe;for(let e=0;e<3;e++)i[n+e]=r[24*t+e],i[n+3+e]=r[24*t+18+e];a[n+6]=e.colors[t]}t.bindBuffer(t.ARRAY_BUFFER,e.gpu.buffers[0]),t.bufferData(t.ARRAY_BUFFER,i,t.DYNAMIC_DRAW)}newMesh(e){this.warm(X.mesh);let{gl:t}=this.ctx,n=(e,n)=>H(t,e,K,He(n)),r={positions:n(t.RGBA32F,e.numVertices),triangles:n(t.RGB32UI,e.T),segments:n(t.RG32UI,e.instances)};return e.smooth&&(r.normals=n(t.RGB32F,e.numVertices)),e.values?.info.on===`face`&&(r.face_values=n(t.R32F,e.numFaces)),this.upload(r.triangles,e.tris,K,3,t.RGB_INTEGER,t.UNSIGNED_INT),{vao:this.emptyVao,buffers:[],faces:null,faceRows:0,tex:r,data:new Float32Array(4*e.numVertices)}}uploadMesh(e,t,n){let{gl:r}=this.ctx,{tex:i,data:a}=e.gpu,o=e.geo.pos,s=e.geo.values,c=s?.info.on===`vertex`?s.data:null;if(t||n&&c){for(let t=0;t<e.geo.numVertices;t++)a[4*t]=o[3*t],a[4*t+1]=o[3*t+1],a[4*t+2]=o[3*t+2],a[4*t+3]=c?c[t]:0;this.upload(i.positions,a,K,4,r.RGBA,r.FLOAT)}t&&i.normals&&this.upload(i.normals,e.geo.normals(),K,3,r.RGB,r.FLOAT),n&&i.face_values&&this.upload(i.face_values,s.data,K,1,r.RED,r.FLOAT)}newPoints(){return this.warm(X.points),this.instances(J,[4,1])}newCurves(){return this.warm(X.curves),this.instances(Y,[3,3,2])}uploadItems(e){let{gl:t}=this.ctx,n=e.geo.values?.data,r;if(e.kind===`points`){let t=e.geo;r=new Float32Array(J*t.count);for(let e=0;e<t.count;e++)r.set([...t.point(e),t.hidden[e]?1e-30:t.radius(e),n?.[e]??0],J*e)}else{let t=e.geo,[i,a]=t.shown(),o=t.values?.info.on===`vertex`;r=new Float32Array(Y*a);for(let e=0;e<a;e++){let a=i+e,[s,c]=t.edge(a);r.set([...t.node(s),...t.node(c),n?.[o?s:a]??0,n?.[o?c:a]??0],Y*e)}}t.bindBuffer(t.ARRAY_BUFFER,e.gpu.items),t.bufferData(t.ARRAY_BUFFER,r,t.DYNAMIC_DRAW)}uploadSegments(e,t){let{gl:n}=this.ctx;e.kind===`boxes`?e.gpu.flags=t[1]:this.upload(e.kind===`mesh`?e.gpu.tex.segments:e.gpu.segments,t,K,2,n.RG_INTEGER,n.UNSIGNED_INT)}uploadFaces(e,t){let{gl:n}=this.ctx,r=e.gpu,i=Math.max(1,Math.ceil(t.length/q));i>r.faceRows&&(n.deleteTexture(r.faces),r.faces=H(n,n.R8UI,q,i),r.faceRows=i),this.upload(r.faces,Uint8Array.from(t),q,1,n.RED_INTEGER,n.UNSIGNED_BYTE)}upload(e,t,n,r,i,a){let{gl:o}=this.ctx,s=t.length/r,c=Math.floor(s/n),l=s-c*n;o.bindTexture(o.TEXTURE_2D,e),c&&o.texSubImage2D(o.TEXTURE_2D,0,0,0,n,c,i,a,t),l&&o.texSubImage2D(o.TEXTURE_2D,0,0,c,l,1,i,a,t,c*n*r)}free(e){let{gl:t}=this.ctx,n=e.gpu;if(n.vao!==this.emptyVao&&t.deleteVertexArray(n.vao),`items`in n)return t.deleteBuffer(n.items);for(let e of n.buffers)t.deleteBuffer(e);t.deleteTexture(n.faces);for(let e of`tex`in n?Object.values(n.tex):`poses`in n?[n.poses,n.segments]:[])t.deleteTexture(e)}ensureTargets(e){let{gl:t,samples:n}=this.ctx,r=this.resize(),[i,a]=this.size;if(r||!this.fb.main){for(let e of Object.values(this.tex))t.deleteTexture(e);for(let e of this.buf)t.deleteRenderbuffer(e);for(let e of Object.values(this.fb))t.deleteFramebuffer(e);let e=this.tex={color:H(t,t.RGBA16F,i,a),normal:H(t,t.RGBA16F,i,a),ids:H(t,t.RGBA32UI,i,a),depth:H(t,t.DEPTH32F_STENCIL8,i,a),aoRaw:H(t,t.R8,i,a),ao:H(t,t.R8,i,a)};this.buf=[W(t,n,t.DEPTH_COMPONENT32F,i,a),W(t,n,t.RGBA16F,i,a)],this.fb={main:U(t,[this.buf[1]],{attachment:t.DEPTH_ATTACHMENT,target:this.buf[0]}),color:U(t,[e.color]),pre:U(t,[e.normal,e.ids],{attachment:t.DEPTH_STENCIL_ATTACHMENT,target:e.depth}),aoRaw:U(t,[e.aoRaw]),ao:U(t,[e.ao])},this.oit=!1}e&&!this.oit&&(this.oit=!0,this.tex.accum=H(t,t.RGBA16F,i,a),this.tex.weight=H(t,t.R16F,i,a),this.buf.push(W(t,n,t.RGBA16F,i,a),W(t,n,t.R16F,i,a)),this.fb.oit=U(t,this.buf.slice(2),{attachment:t.DEPTH_ATTACHMENT,target:this.buf[0]}),this.fb.accum=U(t,[this.tex.accum]),this.fb.weight=U(t,[this.tex.weight]))}use(e,t={}){let{gl:n}=this.ctx,r=this.program(e);n.useProgram(r.program);for(let[e,i]of Object.entries(r.units))n.activeTexture(n.TEXTURE0+i),n.bindTexture(n.TEXTURE_2D,t[e]??null);return n.activeTexture(n.TEXTURE0),r}fullscreen(e,t={}){let{gl:n}=this.ctx;this.use(e,t),n.bindVertexArray(this.emptyVao),n.drawArrays(n.TRIANGLES,0,3)}drawInstances(e,{vao:t,items:n},r,i,a){if(!r.length)return;let{gl:o}=this.ctx;o.bindBuffer(o.ARRAY_BUFFER,n),o.bufferData(o.ARRAY_BUFFER,r,o.STREAM_DRAW),this.use(e,a),o.bindVertexArray(t),o.drawArraysInstanced(o.TRIANGLES,0,6,r.length/i)}drawGeometry(e,t={},n=``){let{gl:r}=this.ctx,i=e===`Wire`||e===`Pre`&&this.wireMode,a=this.settings.slice.enabled;for(let o of this.objects.values()){if(o.kind===`labels`||B(o)||!this.shown(o.name)||!o.geo.numFaces||!i&&this.transparent(o)!==(e===`Transparent`)||o.kind===`mesh`&&!o.geo.ready)continue;let s=this.displayOf(o.name),{uniforms:c}=this.use(`${o.kind}${e}${n}`,{...t,faces:o.gpu.faces,...o.kind===`mesh`?o.gpu.tex:o.kind===`rigid`?{poses:o.gpu.poses,segments:o.gpu.segments}:{}});r.uniform1ui(c.object_id??null,o.id),r.uniform1i(c.sliced??null,a&&s.sliced?1:0),r.uniform4f(c.material??null,s.metallic,s.roughness,Math.min(Math.max(s.opacity,0),1),0),r.bindVertexArray(o.gpu.vao),o.kind===`rigid`?(r.uniform2ui(c.counts,o.geo.B,o.geo.T),r.drawArraysInstanced(r.TRIANGLES,0,3*o.geo.T,o.geo.instances)):o.kind===`mesh`?(r.uniform2ui(c.counts,o.geo.V,o.geo.T),r.uniform1i(c.smooth_normals??null,+!!o.geo.smooth),this.setColoring(c,o),r.drawArraysInstanced(r.TRIANGLES,0,3*o.geo.T,o.geo.instances)):(r.uniform1ui(c.box_flags,o.gpu.flags),r.drawArraysInstanced(r.TRIANGLES,0,36,o.geo.boxes))}}setColoring(e,t){let{gl:n}=this.ctx,r=this.coloring(t),[i,a,o]=t.color.map(A);n.uniform1ui(e.color_mode??null,r.mode),n.uniform3f(e.base_color??null,i,a,o),n.uniform2f(e.scalar_range??null,...r.range),n.uniform1f(e.cmap_row??null,r.row)}drawItems(e,t={},n=``){let{gl:r}=this.ctx;for(let i of this.objects.values()){if(i.kind===`labels`||!B(i)||!this.shown(i.name))continue;let[a,o]=i.kind===`points`?[0,i.geo.count]:i.geo.shown();if(!o)continue;let s=this.displayOf(i.name),{uniforms:c}=this.use(`${i.kind}${e}${n}`,t);r.uniform1ui(c.object_id??null,i.id),r.uniform1ui(c.first??null,a),r.uniform1i(c.sliced??null,this.settings.slice.enabled&&s.sliced?1:0),r.uniform1i(c.selected??null,+!!this.wholeSelected(i)),r.uniform4f(c.material??null,s.metallic,s.roughness,1,0),i.kind===`curves`&&r.uniform1f(c.radius??null,i.geo.radius),this.setColoring(c,i),r.bindVertexArray(i.gpu.vao),r.drawArraysInstanced(r.TRIANGLES,0,i.kind===`points`?6:36,o)}}target(e,[t,n]=this.size){let{gl:r}=this.ctx;for(let e=0;e<16;e++)r.activeTexture(r.TEXTURE0+e),r.bindTexture(r.TEXTURE_2D,null);r.activeTexture(r.TEXTURE0),r.bindFramebuffer(r.FRAMEBUFFER,e),r.viewport(0,0,t,n)}resolve(e,t,n){let{gl:r}=this.ctx,[i,a]=this.size;r.bindFramebuffer(r.READ_FRAMEBUFFER,e),r.readBuffer(r.COLOR_ATTACHMENT0+t),r.bindFramebuffer(r.DRAW_FRAMEBUFFER,n),r.blitFramebuffer(0,0,i,a,0,0,i,a,r.COLOR_BUFFER_BIT,r.NEAREST),r.invalidateFramebuffer(r.READ_FRAMEBUFFER,[r.COLOR_ATTACHMENT0+t])}render(){let{gl:e}=this.ctx,t=this.settings,n=this.wireMode,r=!n&&[...this.objects.values()].some(e=>e.kind!==`labels`&&this.shown(e.name)&&this.transparent(e));this.ensureTargets(r),this.syncFlags();let i=this.tex,a=t.grid||t.groundShadow,o=this.looks||t.style===`technical`?t.style:`studio`,s=o===`studio`?``:`:${o}`,c=o===`pbr`?this.looks.environment(t.environment):null,l={shadow_map:this.shadow.tex,ao_tex:i.ao,colormaps:this.colormaps};o===`matcap`&&(l.matcap_tex=this.looks.matcap(t.matcap)),c&&(l.env_tex=c.tex),ye(this.frame,{camera:this.camera,settings:o===t.style?t:{...t,style:o},size:this.size,bounds:this.bounds(),env:c}),e.bindBuffer(e.UNIFORM_BUFFER,this.frameBuf),e.bufferSubData(e.UNIFORM_BUFFER,0,this.frame);let{lines:u,glyphs:d}=this.overlays();e.disable(e.BLEND),e.enable(e.DEPTH_TEST),e.depthMask(!0),this.target(this.shadow.fb,[G,G]),e.clearBufferfv(e.DEPTH,0,[1]),e.depthFunc(e.LESS),t.shadows&&!n&&this.drawGeometry(`Shadow`),this.target(this.fb.pre),e.clearBufferfv(e.COLOR,0,[0,0,0,0]),e.clearBufferuiv(e.COLOR,1,[0,0,0,0]),e.clearBufferfi(e.DEPTH_STENCIL,0,0,0),e.depthFunc(e.GREATER),e.enable(e.STENCIL_TEST),e.stencilFunc(e.ALWAYS,1,255),e.stencilOp(e.KEEP,e.REPLACE,e.REPLACE),this.drawGeometry(`Pre`),this.drawItems(`Pre`),a&&(e.stencilFunc(e.NOTEQUAL,1,255),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),this.fullscreen(`gridPre`)),e.disable(e.STENCIL_TEST),e.disable(e.DEPTH_TEST),t.ssao&&t.aoStrength>0&&!n?(this.target(this.fb.aoRaw),this.fullscreen(`ssao`,{depth_tex:i.depth,normal_tex:i.normal}),this.target(this.fb.ao),this.fullscreen(`blur`,{depth_tex:i.depth,ao_raw:i.aoRaw})):(this.target(this.fb.ao),e.clearBufferfv(e.COLOR,0,[1,1,1,1])),e.enable(e.DEPTH_TEST),this.target(this.fb.main),e.clearBufferfv(e.COLOR,0,[0,0,0,0]),e.clearBufferfv(e.DEPTH,0,[0]),n||(this.drawGeometry(`Main`,l,s),this.drawItems(`Main`,l,s)),e.enable(e.BLEND),e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),e.depthMask(!1),a&&this.fullscreen(`gridMain`,l),n&&(e.disable(e.BLEND),e.depthMask(!0),this.drawItems(`Main`,l,s),e.enable(e.BLEND),e.depthMask(!1),e.disable(e.DEPTH_TEST),this.drawGeometry(`Wire`,l)),this.resolve(this.fb.main,0,this.fb.color),r&&(this.target(this.fb.oit),e.clearBufferfv(e.COLOR,0,[0,0,0,1]),e.clearBufferfv(e.COLOR,1,[0,0,0,0]),e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE_MINUS_SRC_ALPHA),this.drawGeometry(`Transparent`,l,s),e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),this.resolve(this.fb.oit,0,this.fb.accum),this.resolve(this.fb.oit,1,this.fb.weight)),e.invalidateFramebuffer(e.READ_FRAMEBUFFER,[e.DEPTH_ATTACHMENT]),this.target(null),e.disable(e.DEPTH_TEST),e.disable(e.BLEND),this.fullscreen(r?`compositeOit`:`composite`,{color_tex:i.color,id_tex:i.ids,depth_tex:i.depth,normal_tex:i.normal,accum_tex:i.accum,weight_tex:i.weight}),e.enable(e.BLEND),this.drawInstances(`lines`,this.lines,u,Ie,{depth_tex:i.depth}),this.text&&this.drawInstances(`text`,this.text,d,24,{depth_tex:i.depth,font_atlas:this.text.atlas})}async readIds(e,t,n,r){let{gl:i}=this.ctx,a=Array.from({length:n*r},()=>({object:0,element:0,segment:0,flags:0})),[o,s]=this.size,c=Math.max(e,0),l=Math.max(t,0),u=Math.min(e+n,o)-c,d=Math.min(t+r,s)-l;if(u<=0||d<=0||!this.fb.pre)return a;let f=new Uint32Array(4*u*d),p=i.createBuffer();i.bindBuffer(i.PIXEL_PACK_BUFFER,p),i.bufferData(i.PIXEL_PACK_BUFFER,f.byteLength,i.STREAM_READ),i.bindFramebuffer(i.READ_FRAMEBUFFER,this.fb.pre),i.readBuffer(i.COLOR_ATTACHMENT1),i.readPixels(c,s-l-d,u,d,i.RGBA_INTEGER,i.UNSIGNED_INT,0),i.bindBuffer(i.PIXEL_PACK_BUFFER,null);let m=i.fenceSync(i.SYNC_GPU_COMMANDS_COMPLETE,0);for(i.flush();m&&!i.isContextLost()&&i.clientWaitSync(m,0,0)===i.TIMEOUT_EXPIRED;)await new Promise(e=>setTimeout(e,1));i.deleteSync(m),i.bindBuffer(i.PIXEL_PACK_BUFFER,p),i.getBufferSubData(i.PIXEL_PACK_BUFFER,0,f),i.bindBuffer(i.PIXEL_PACK_BUFFER,null),i.deleteBuffer(p);for(let r=0;r<d;r++)for(let i=0;i<u;i++){let o=4*((d-1-r)*u+i);a[(r+l-t)*n+(i+c-e)]={object:f[o],element:f[o+1],segment:f[o+2],flags:f[o+3]}}return a}},We=class{root;key=``;constructor(e){this.root=e,e.hidden=!0}update(e){let t=JSON.stringify(e);t!==this.key&&(this.key=t,this.root.hidden=!e.length,this.root.replaceChildren(...e.map(({title:e,colormap:t,range:[n,r]})=>{let i=document.createElement(`div`),a=Object.assign(document.createElement(`div`),{textContent:e}),o=Object.assign(document.createElement(`div`),{className:`ramp`});o.style.background=v(t);let s=Object.assign(document.createElement(`div`),{className:`ticks`});for(let e of[n,(n+r)/2,r]){let t=me(Math.abs(e)<1e-4*(r-n)?0:e,3);s.append(Object.assign(document.createElement(`span`),{textContent:t}))}return i.append(a,o,s),i})))}},Ge={float32:Float32Array,int32:Int32Array,uint32:Uint32Array,int16:Int16Array,uint16:Uint16Array,uint8:Uint8Array};function Ke(e){let t=new Uint8Array(e,0,4);if(String.fromCharCode(...t)!==`AVZ1`)throw Error(`bad message magic`);let n=new DataView(e).getUint32(4,!0),r=JSON.parse(new TextDecoder().decode(new Uint8Array(e,8,n))),i=r.$buffers??[];delete r.$buffers;let a=i.map(t=>{let n=Ge[t.dtype];return{data:new n(e,t.offset,t.nbytes/n.BYTES_PER_ELEMENT),shape:t.shape}}),o=e=>{if(Array.isArray(e))return e.map(o);if(e&&typeof e==`object`){let t=e,n=Object.keys(t);if(n.length===1&&n[0]===`$b`)return a[t.$b];for(let e of n)t[e]=o(t[e])}return e};return o(r)}var qe=async e=>new Response(new Blob([e.data.data]).stream().pipeThrough(new DecompressionStream(`deflate`))).arrayBuffer(),Je=class{info;loaded=0;q;out;row;constructor(e){this.info=e,this.row=e.shape.reduce((e,t)=>e*t,1),this.q=new Uint16Array(e.samples*this.row),this.out=new Float32Array(this.row),e.chunks===0&&(this.loaded=e.samples)}async addChunk(e){let t=new Uint8Array(await qe(e)),{q:n,row:r}=this,i=this.info.shape[2],a=r/i,o=t.length/2,s=0;for(let c=e.start;c<e.start+e.count;c++)for(let l=0;l<i;l++){let u=0;for(let d=0;d<a;d++,s++){let a=t[s]|t[o+s]<<8;u+=a>>1^-(a&1);let f=c*r+i*d+l;n[f]=(c>e.start?n[f-r]:0)+u}}this.loaded=Math.max(this.loaded,e.start+e.count)}sample(e,t){let{q:n,out:r,row:i}=this,{lo:a,span:o,bits:s,shape:c}=this.info,l=c[2],u=o/(2**s-1),d=e*i,f=Math.min(e+1,this.loaded-1)*i;for(let e=0;e<i;e++)r[e]=(n[d+e]+(n[f+e]-n[d+e])*t)*u+a.data[e%l];return r}get shape(){return this.info.shape[2]===1?this.info.shape.slice(0,2):this.info.shape}},Ye=class{info;n;B;dyn=[];q;loaded=0;out;a=/* @__PURE__ */ new Float32Array(7);b=/* @__PURE__ */ new Float32Array(7);constructor(e){this.info=e,this.n=e.envs,this.B=e.bodies;for(let t=0;t<this.B;t++)e.static_mask.data[t]||this.dyn.push(t);this.q=new Int16Array(e.samples*this.n*this.dyn.length*7),this.out=new Float32Array(this.n*this.B*7);let t=e.static_poses.data;for(let n=0;n<this.n;n++){let r=0;for(let i=0;i<this.B;i++){if(!e.static_mask.data[i])continue;let a=e.static_poses.shape[1];for(let e=0;e<7;e++)this.out[(n*this.B+i)*7+e]=t[(n*a+r)*7+e];r++}}e.chunks===0&&(this.loaded=e.samples)}get shape(){return[this.n,this.B,7]}async addChunk(e){let t=new Int16Array(await qe(e)),n=this.n*this.dyn.length*7,r=this.q.subarray(e.start*n,(e.start+e.count)*n);r.set(t.subarray(0,n));for(let i=1;i<e.count;i++)for(let e=0;e<n;e++)r[i*n+e]=r[(i-1)*n+e]+t[i*n+e];this.loaded=Math.max(this.loaded,e.start+e.count)}dequant(e,t,n,r){let i=this.dyn.length,a=((e*this.n+t)*i+n)*7,o=this.info.pos_lo.data,s=this.info.pos_span.data;for(let e=0;e<3;e++)r[e]=(this.q[a+e]+32768)/65535*s[e]+o[e];for(let e=3;e<7;e++)r[e]=this.q[a+e]/32767}sample(e,t){let n=Math.min(e+1,this.loaded-1);n<=e&&(t=0);let r=this.out,i=this.a,a=this.b;for(let o=0;o<this.n;o++)for(let s=0;s<this.dyn.length;s++){this.dequant(e,o,s,i);let c=(o*this.B+this.dyn[s])*7;if(t>0){this.dequant(n,o,s,a);for(let e=0;e<3;e++)r[c+e]=i[e]+(a[e]-i[e])*t;Ze(i,a,t,r,c+3)}else{for(let e=0;e<3;e++)r[c+e]=i[e];Xe(i,r,c+3)}}return r}};function Xe(e,t,n){let r=Math.hypot(e[3],e[4],e[5],e[6])||1;for(let i=0;i<4;i++)t[n+i]=e[3+i]/r}function Ze(e,t,n,r,i){let a=e[3]*t[3]+e[4]*t[4]+e[5]*t[5]+e[6]*t[6],o=a<0?-1:1;a*=o;let s,c;if(a>.9995)s=1-n,c=n;else{let e=Math.acos(Math.min(1,a)),t=Math.sin(e);s=Math.sin((1-n)*e)/t,c=Math.sin(n*e)/t}let l=0;for(let n=0;n<4;n++){let a=s*e[3+n]+c*o*t[3+n];r[i+n]=a,l+=a*a}l=Math.sqrt(l)||1;for(let e=0;e<4;e++)r[i+e]/=l}function Z(e,t,n=e.length){let r=0,i=n-1;if(n===0||t<e[0])return 0;for(;r<i;){let n=r+i+1>>1;e[n]<=t?r=n:i=n-1}return r}var Qe=class{t;sheets=[];constructor(e){this.t=e}get samples(){return this.t.length}add(e){let t=e.data.data,n=0;for(let r=0;r<e.sizes.data.length;r++){let i=e.sizes.data[r];this.sheets[e.start+r]=t.subarray(n,n+i),n+=i}}},$e=class{msg;numEnvs;endStep;moving=/* @__PURE__ */ new Map;cache=/* @__PURE__ */ new Map;chain=Promise.resolve();images=null;chunksDone=0;chunksTotal;onChunk=()=>{};constructor(e){this.msg=e;let t=t=>e.scene.objects.find(t),n=t(e=>e.kind===`rigid_mesh`)??t(e=>e.kind===`mesh`||e.kind===`curves`&&e.attrs.instances>1);this.numEnvs=n?n.attrs.instances:0,this.endStep=Array.from({length:this.numEnvs},(t,n)=>e.summary.envs?.[n]?.end_step??e.duration);let r=0;e.tracks.forEach((e,t)=>{e.pose&&(this.moving.set(t,new Ye(e.pose)),r+=e.pose.chunks),e.quant&&(this.moving.set(t,new Je(e.quant)),r+=e.quant.chunks),e.images&&(this.images=new Qe(e.t.data))}),this.chunksTotal=r}get id(){return this.msg.id}get duration(){return this.msg.duration}get physTicks(){let e=this.msg.meta.dt,t=this.msg.tick_seconds;return e&&t?e/t:1}get ctrlTicks(){return this.physTicks*(this.msg.meta.decimation??1)}get loadedUntil(){let e=this.duration;for(let[t,n]of this.moving){let r=this.msg.tracks[t].t.data;e=Math.min(e,n.loaded?r[n.loaded-1]:0)}return e}addChunk(e){return this.chain=this.chain.then(async()=>{await this.moving.get(e.track)?.addChunk(e),this.chunksDone++,this.onChunk()}),this.chain}imageAt(e){let t=this.images;if(!t)return null;let n=Z(t.t,e),r=t.sheets[n];return r?{index:n,bytes:r}:null}channel(e){return this.msg.tracks.find(t=>t.object===`channels`&&t.field===e)?.values??null}channelTimes(e){let t=this.msg.tracks.find(t=>t.object===`channels`&&t.field===e);return t?t.t.data:null}perEnvChannels(){return this.msg.tracks.filter(e=>e.object===`channels`&&e.values&&e.values.shape.length===2&&e.values.shape[1]===this.numEnvs).map(e=>e.field)}sample(e,t=!1){let n={},r={},i=this.numEnvs;return this.msg.tracks.forEach((a,o)=>{if(a.images)return;let s=a.t.data,c=this.moving.get(o);if(c){if(!c.loaded)return;let t=Z(s,e,c.loaded),r=t+1<c.loaded?s[t+1]-s[t]:0,i=r>0?Math.max(0,Math.min(1,(e-s[t])/r)):0;(n[a.object]??={})[a.field]={data:c.sample(t,i),shape:c.shape};return}let l=a.values,u=l.shape.slice(1),d=u.reduce((e,t)=>e*t,1);if(a.object===`channels`){if(u.length===0)r[a.field]=l.data[Z(s,e)];else if(u.length===1&&u[0]===i){let t=new Float32Array(i);for(let n=0;n<i;n++){let r=Z(s,Math.min(e,this.endStep[n]));t[n]=l.data[r*i+n]}r[a.field]={data:t,shape:[i]}}else{let t=Z(s,e);r[a.field]={data:l.data.subarray(t*d,(t+1)*d),shape:u}}return}let f=Z(s,e);(t||this.cache.get(o)!==f)&&(this.cache.set(o,f),(n[a.object]??={})[a.field]={data:l.data.subarray(f*d,(f+1)*d),shape:u})}),{objects:n,channels:r}}resetCache(){this.cache.clear()}series(e){let t=e=>this.msg.tracks.find(t=>t.object===`channels`&&t.field===e&&t.values);return{scalar:n=>{let r=t(n);return!r||r.values.shape.length!==1?null:{data:r.values.data,cursor:Z(r.t.data,e)}},perEnv:(n,r)=>{let i=t(n),a=this.numEnvs;if(!i||i.values.shape.length!==2||i.values.shape[1]!==a)return null;let o=`${n}/${r}`,s=this.columns.get(o);if(!s){let e=Z(i.t.data,this.endStep[r])+1,t=new Float32Array(e);for(let n=0;n<e;n++)t[n]=i.values.data[n*a+r];this.columns.set(o,s={data:t,cursor:null})}return{data:s.data,cursor:Z(i.t.data,Math.min(e,this.endStep[r]))}}}}columns=/* @__PURE__ */ new Map};async function et(e){let t=await fetch(e);if(!t.ok||!t.body)throw Error(`${e}: HTTP ${t.status}`);let n=Ke(await new Response(t.body.pipeThrough(new DecompressionStream(`gzip`))).arrayBuffer());if(n.type!==`clip`||n.version!==1)throw Error(`${e}: not a version 1 clip`);let r=new $e(n.replay);for(let e of n.chunks)await r.addChunk(e);return r}var tt=.002,nt=5,rt=300,it=12,at=class{el;camera;onChange=()=>{};onReset=()=>{};onBlockedWheel=()=>{};pointers=/* @__PURE__ */ new Map;mode=`orbit`;down={x:0,y:0,moved:!1,yaw:0,pitch:0};lastTap={t:-1/0,x:0,y:0};isExclusive=!1;constructor(e,t){this.el=e,this.camera=t,e.style.touchAction=`pan-y`,e.addEventListener(`pointerdown`,e=>this.press(e)),e.addEventListener(`pointermove`,e=>this.move(e));for(let t of[`pointerup`,`pointercancel`])e.addEventListener(t,e=>this.release(e));e.addEventListener(`contextmenu`,e=>e.preventDefault()),e.addEventListener(`wheel`,e=>this.wheel(e),{passive:!1}),e.addEventListener(`keydown`,e=>this.key(e))}set exclusive(e){this.isExclusive=e,this.el.style.touchAction=e?`none`:`pan-y`}turn(e,t){let n=2*Math.PI/this.el.clientHeight/T;this.camera()?.orbit(e*n,t*n)}zoom(e){let t=this.camera();t&&t.dolly(Math.log(e)/Math.log(1.15))}press(e){if(e.button===1&&e.preventDefault(),this.el.setPointerCapture(e.pointerId),this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY}),this.pointers.size===1){let t=this.camera();this.down={x:e.clientX,y:e.clientY,moved:!1,yaw:t?.yaw??0,pitch:t?.pitch??0},this.mode=e.button===1?`zoom`:e.button===2||e.shiftKey||e.ctrlKey||e.metaKey?`pan`:`orbit`}else this.down.moved=!0}move(e){let t=this.pointers.get(e.pointerId),n=this.camera();if(!t||!n)return;let r=e.clientX-t.x,i=e.clientY-t.y;if(Math.hypot(e.clientX-this.down.x,e.clientY-this.down.y)>it&&(this.down.moved=!0),this.pointers.size===1&&(this.down.moved||e.pointerType!==`touch`))this.mode===`orbit`?this.turn(r,i):this.mode===`pan`?n.pan(r,i,this.el.clientHeight):this.zoom(Math.exp(-i*.01));else if(this.pointers.size===2){let a=[...this.pointers].find(([t])=>t!==e.pointerId)[1];n.pan(r/2,i/2,this.el.clientHeight);let o=Math.hypot(t.x-a.x,t.y-a.y),s=Math.hypot(e.clientX-a.x,e.clientY-a.y);o>1&&s>1&&this.zoom(s/o)}t.x=e.clientX,t.y=e.clientY,this.onChange()}release(e){if(!this.pointers.delete(e.pointerId)||this.pointers.size)return;let t=this.camera();if(e.type===`pointercancel`&&this.mode===`orbit`&&t&&(t.yaw=this.down.yaw,t.pitch=this.down.pitch,this.onChange()),e.type===`pointercancel`||this.down.moved||e.button!==0)return;let n=this.lastTap;e.timeStamp-n.t<rt&&Math.hypot(e.clientX-n.x,e.clientY-n.y)<it?(this.lastTap={t:-1/0,x:0,y:0},this.onReset()):this.lastTap={t:e.timeStamp,x:e.clientX,y:e.clientY}}wheel(e){if(!(e.ctrlKey||e.metaKey)&&!this.isExclusive)return this.onBlockedWheel();e.preventDefault();let t=e.deltaY*(e.deltaMode===1?33:e.deltaMode===2?400:1),n=e.ctrlKey&&Math.abs(t)<20?nt:1;this.zoom(Math.exp(-t*n*tt)),this.onChange()}key(e){if(e.ctrlKey||e.metaKey||e.altKey||!(this.isExclusive||this.el.matches(`:focus-visible`)))return;let t=this.el.clientHeight/24,n={ArrowLeft:[t,0],ArrowRight:[-t,0],ArrowUp:[0,t],ArrowDown:[0,-t]};if(n[e.key])this.turn(...n[e.key]);else if(e.key===`+`||e.key===`=`)this.zoom(1.2);else if(e.key===`-`)this.zoom(1/1.2);else if(e.key===`0`)this.onReset();else return;e.preventDefault(),this.onChange()}},ot=`600px`,st=.7,ct=40*Math.PI/180,lt=4/3,Q=e=>`<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${e}"/></svg>`,ut=Q(`M4 2.5v11l9-5.5z`),dt=Q(`M4 3h3v10H4zM9 3h3v10H9z`),ft=Q(`M2 2h5v2H4v3H2zM9 2h5v5h-2V4H9zM2 9h2v3h3v2H2zM12 9h2v5H9v-2h3z`),pt=Q(`M5 2h2v5H2V5h3zM9 2h2v3h3v2H9zM2 9h5v5H5v-3H2zM9 9h5v2h-3v3H9z`),mt=null,ht=()=>mt??=ce(import.meta.url.replace(/[^/]*$/,``),globalThis.rillfacetFont);function gt(e){for(let t=e.parentElement;t;t=t.parentElement){let e=getComputedStyle(t).backgroundColor.match(/[\d.]+/g)?.map(Number);if(e&&(e[3]??1)>.5)return .299*e[0]+.587*e[1]+.114*e[2]<128}return getComputedStyle(document.documentElement).colorScheme===`dark`}var $=class extends HTMLElement{static observedAttributes=[`src`,`theme`];renderer=null;replay=null;wrap;stage;canvas;playButton;fullButton;filling=!1;scrub;time;hint;legend;hintTimer=0;orbit;camera=new E;t=0;hold=0;playing=!1;userPaused=!1;near=!1;visible=!1;loading=null;generation=0;lost=0;stale=!0;raf=0;last=0;cleanup=[];constructor(){super();let e=this.attachShadow({mode:`open`});e.innerHTML=`<style>.legend{pointer-events:none;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:8px;flex-direction:column;gap:6px;padding:5px 10px 4px;display:flex}.legend[hidden]{display:none}.legend .ramp{border-radius:2px;height:10px;margin:3px 0 2px}.legend .ticks{color:var(--muted);font-variant-numeric:tabular-nums;justify-content:space-between;display:flex}:host{aspect-ratio:16/9;border-radius:6px;font:12px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;display:block;position:relative;overflow:hidden}:host([hidden]){display:none}.stage{--panel:#1c1d21d1;--text:#e4e6ea;--muted:#9aa0a8;--line:#34363c;--accent:#4d8fd6;color:var(--text);background:linear-gradient(#3c3e42,#1d1e21);position:absolute;inset:0}.stage.light{--panel:#ffffffdb;--text:#24262b;--muted:#626873;--line:#cfd4dc;--accent:#2a6fbb;background:linear-gradient(#f6f7f9,#d1d5db)}.stage.filling{z-index:2147483647;touch-action:none;border:0;width:auto;height:auto;margin:0;padding:0;position:fixed;overflow:hidden}.filling .bar{bottom:max(8px, env(safe-area-inset-bottom))}canvas{cursor:grab;-webkit-user-select:none;user-select:none;outline:none;width:100%;height:100%;display:block;position:absolute;inset:0}canvas:active{cursor:grabbing}canvas:focus-visible{box-shadow:inset 0 0 0 2px var(--accent)}.bar{background:var(--panel);border:1px solid var(--line);border-radius:8px;align-items:center;gap:8px;padding:2px 6px;transition:opacity .2s;display:flex;position:absolute;bottom:8px;left:8px;right:8px}.still .bar{left:auto}.still .play,.still input,.still .time{display:none}@media (hover:hover){.playing .bar{opacity:0}.stage:hover .bar,.bar:focus-within{opacity:1}}button{all:unset;box-sizing:border-box;cursor:pointer;border-radius:5px;flex:none;place-items:center;width:28px;height:28px;display:grid}button:hover{background:color-mix(in srgb, var(--text) 12%, transparent)}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:1px}svg{fill:currentColor;width:16px;height:16px}input{min-width:0;height:20px;accent-color:var(--accent);cursor:pointer;flex:1;margin:0}.time{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}.legend{width:min(180px,45%);position:absolute;top:8px;left:8px}.hint{pointer-events:none;background:var(--panel);border:1px solid var(--line);opacity:0;border-radius:8px;padding:6px 12px;transition:opacity .25s;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.hint.on{opacity:1}slot,.failed .stage{display:none}.failed slot{display:block}.failed p{margin:0;padding:12px}@media (prefers-reduced-motion:reduce){.bar,.hint{transition:none}}</style><div class="wrap"><div class="stage"><div class="legend"></div><div class="hint"></div>
      <div class="bar"><button class="play"></button><input type="range" min="0" step="any" value="0" aria-label="Time">
      <span class="time"></span><button class="full"></button></div></div>
      <slot></slot></div>`;let t=t=>e.querySelector(t);this.wrap=t(`.wrap`),this.stage=t(`.stage`),this.hint=t(`.hint`),this.legend=new We(t(`.legend`)),this.playButton=t(`.play`),this.scrub=t(`input`),this.time=t(`.time`),this.newCanvas(),this.playButton.onclick=()=>this.playing?this.pause():this.play(),this.scrub.oninput=()=>this.seek(Number(this.scrub.value)),this.fullButton=t(`.full`),this.fullButton.onclick=()=>void this.toggleFullscreen(),this.updateFullscreen(),this.updateBar()}play(){this.userPaused=!1,this.t>=this.duration&&(this.t=0),this.setPlaying(!0)}pause(){this.userPaused=!0,this.setPlaying(!1)}get paused(){return!this.playing}get duration(){return this.replay?this.replay.duration*this.replay.msg.tick_seconds:0}get currentTime(){return this.t}set currentTime(e){this.seek(e)}connectedCallback(){this.userPaused=this.hasAttribute(`paused`)||matchMedia(`(prefers-reduced-motion: reduce)`).matches;let e=(e,t)=>{let n=new IntersectionObserver(e=>t(e[e.length-1].isIntersecting),{rootMargin:e});n.observe(this.stage),this.cleanup.push(()=>n.disconnect())};e(ot,e=>this.setNear(e)),e(`0px`,e=>{this.visible=e,this.wake()});let t=new ResizeObserver(()=>this.redraw());t.observe(this.stage);let n=()=>this.updateTheme(),r=new MutationObserver(n);for(let e of[document.documentElement,document.body])r.observe(e,{attributes:!0});let i=matchMedia(`(prefers-color-scheme: dark)`);i.addEventListener(`change`,n);let a=()=>this.updateFullscreen();document.addEventListener(`fullscreenchange`,a);let o=e=>e.key===`Escape`&&this.filling&&this.fillWindow(!1);document.addEventListener(`keydown`,o),this.cleanup.push(()=>t.disconnect(),()=>r.disconnect(),()=>i.removeEventListener(`change`,n),()=>document.removeEventListener(`fullscreenchange`,a),()=>document.removeEventListener(`keydown`,o)),n()}disconnectedCallback(){for(let e of this.cleanup.splice(0))e();this.filling&&this.fillWindow(!1),this.setNear(!1)}attributeChangedCallback(e){if(e===`theme`)return this.updateTheme();this.free(),this.replay=this.loading=null,this.t=0,this.wrap.classList.remove(`failed`),this.near&&this.start()}setNear(e){this.near=e,e?this.start():this.free()}newCanvas(){let e=document.createElement(`canvas`);e.tabIndex=0,e.setAttribute(`role`,`img`),this.canvas?.remove(),this.canvas=e,this.stage.prepend(e),this.orbit=new at(e,()=>this.replay?this.camera:null),this.orbit.exclusive=this.isFullscreen,this.orbit.onChange=()=>this.redraw(),this.orbit.onReset=()=>this.resetView(!0),this.orbit.onBlockedWheel=()=>this.showHint(`${/Mac|iP/.test(navigator.platform)?`⌘`:`Ctrl`} + scroll to zoom`),e.addEventListener(`webglcontextlost`,t=>{t.preventDefault(),e===this.canvas&&this.renderer&&(this.free(),this.near&&this.lost++<3&&setTimeout(()=>this.near&&void this.start(),500))})}free(){if(this.generation++,!this.renderer)return;let e=this.renderer;this.renderer=null,e.destroy(),this.newCanvas()}async start(){let e=this.getAttribute(`src`);if(!e||this.renderer)return;let t=++this.generation;try{this.loading??=et(new URL(e,document.baseURI).href);let[n,r]=await Promise.all([Ue.create(this.canvas),this.loading]);if(t!==this.generation)return n.destroy();let i=!this.replay;this.replay=r,this.renderer=n,n.maxPixelRatio=2,n.camera=this.camera,n.setScene(r.msg.scene.objects),r.resetCache(),this.stale=!0,this.updateTheme(),this.canvas.setAttribute(`aria-label`,this.getAttribute(`label`)??`3D view of a simulation`),this.scrub.max=String(this.duration),i&&(this.applyState(),this.resetView(!1)),this.stage.classList.toggle(`still`,this.duration===0),!this.userPaused&&this.duration>0&&this.setPlaying(!0),this.redraw(),this.dispatchEvent(new Event(`ready`)),ht().then(({info:e,image:t})=>{this.renderer===n&&(n.setFont(e,t),this.redraw())}).catch(e=>console.warn(`rillfacet-clip: no label font:`,e))}catch(e){if(t!==this.generation)return;console.error(`rillfacet-clip:`,e),this.wrap.classList.add(`failed`),this.childElementCount||this.append(Object.assign(document.createElement(`p`),{textContent:`3D view unavailable: ${e.message}`}))}}get isFullscreen(){return this.filling||!!this.shadowRoot.fullscreenElement}async toggleFullscreen(){if(this.filling)return this.fillWindow(!1);if(this.isFullscreen)return document.exitFullscreen();try{await this.stage.requestFullscreen()}catch{this.fillWindow(!0)}}fillWindow(e){this.filling=e,this.stage.classList.toggle(`filling`,e),this.stage.popover=e?`manual`:null,e&&this.stage.showPopover?.(),this.updateFullscreen()}updateFullscreen(){let e=this.isFullscreen;this.orbit.exclusive=e,this.fullButton.innerHTML=e?pt:ft,this.fullButton.title=e?`Exit fullscreen`:`Fullscreen`,this.fullButton.setAttribute(`aria-label`,this.fullButton.title)}updateTheme(){let e=this.getAttribute(`theme`),t=e===`dark`||e!==`light`&&gt(this);this.stage.classList.toggle(`light`,!t),this.renderer&&(this.renderer.settings.theme=t?`dark`:`light`),this.redraw()}resetView(e){let t=this.replay?.msg.scene.camera,n=new E;if(t)n.lookAt(...t);else{let e=this.renderer?.bounds();e&&n.frameBounds(...e,!1)}this.camera.animateTo(n.target,n.distance,n.yaw,n.pitch,e?.3:0),this.redraw()}seek(e){this.t=Math.max(0,Math.min(e,this.duration)),this.hold=0,this.stale=!0,this.redraw()}setPlaying(e){this.playing=e,this.updateBar(),this.wake()}showHint(e){this.hint.textContent=e,this.hint.classList.add(`on`),clearTimeout(this.hintTimer),this.hintTimer=window.setTimeout(()=>this.hint.classList.remove(`on`),1200)}updateBar(){this.stage.classList.toggle(`playing`,this.playing);let e=this.playing?`Pause`:`Play`;this.playButton.title!==e&&(this.playButton.innerHTML=this.playing?dt:ut,this.playButton.title=e,this.playButton.setAttribute(`aria-label`,e)),this.scrub.value=String(this.t),this.time.textContent=`${this.t.toFixed(1)} / ${this.duration.toFixed(1)} s`}redraw(){this.dirty=!0,this.wake()}dirty=!0;wake(){!this.raf&&this.renderer&&this.visible&&(this.last=0,this.raf=requestAnimationFrame(e=>this.tick(e)))}applyState(){this.renderer.applyFrame(this.replay.sample(this.t/this.replay.msg.tick_seconds).objects),this.stale=!1}tick(e){this.raf=0;let t=this.renderer;if(!t||!this.visible)return;let n=this.last?Math.min((e-this.last)/1e3,.1):0;if(this.last=e,this.playing&&this.advance(n*(Number(this.getAttribute(`speed`))||1)),this.camera.update(n)&&(this.dirty=!0),this.stale&&(this.applyState(),this.updateBar(),this.dirty=!0),this.dirty){this.dirty=!1;let e=this.canvas.clientWidth/Math.max(this.canvas.clientHeight,1);this.camera.fovy=2*Math.atan(Math.tan(ct/2)*Math.max(1,Math.min(lt/e,3))),t.render(),this.legend.update(t.legends())}(this.playing||this.camera.animating||this.dirty)&&(this.raf=requestAnimationFrame(e=>this.tick(e)))}advance(e){if(this.t<this.duration)this.t=Math.min(this.t+e,this.duration);else if((this.hold+=e)>=st)this.t=this.hold=0;else return;this.stale=!0}};customElements.get(`rillfacet-clip`)||customElements.define(`rillfacet-clip`,$);export{$ as ClipElement};