// Shared helpers for the cinematic passes: depth reconstruction, camera
// reprojection (velocity), the dynamic-object mask and noise.
export default /* glsl */ `
uniform sampler2D tDepth;
uniform sampler2D tMask;
uniform float uHasMask;
uniform mat4 uProjInv;
uniform mat4 uViewInv;
uniform mat4 uPrevViewProj; // previous frame, unjittered
uniform mat4 uCurViewProj;  // this frame, unjittered
uniform vec2 uResolution;
uniform float uFrame;

float sampleDepth( vec2 uv ) {
    return texture2D( tDepth, uv ).r;
}

vec3 viewPosFromDepth( vec2 uv, float depth ) {
    vec4 ndc = vec4( uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0 );
    vec4 v = uProjInv * ndc;
    return v.xyz / v.w;
}

vec3 worldFromView( vec3 v ) {
    return ( uViewInv * vec4( v, 1.0 ) ).xyz;
}

// Screen space (uv units) motion of the surface seen at uv since last frame,
// from camera motion only. Both projections are unjittered, so the TAA jitter
// does not leak into the velocity (a static view has exactly zero velocity).
vec2 computeVelocity( vec2 uv, float depth ) {
    vec4 w = vec4( worldFromView( viewPosFromDepth( uv, depth ) ), 1.0 );
    vec4 c = uCurViewProj * w;
    vec4 p = uPrevViewProj * w;
    return ( c.xy / c.w - p.xy / p.w ) * 0.5;
}

// 1 when the pixel belongs to a skinned mesh (avatars, characters), whose
// motion is not described by camera reprojection. The mask stores 1 - depth
// of those meshes; it only counts where it matches the scene depth (so an
// avatar hidden behind a wall does not mask the wall).
float dynamicMask( vec2 uv, float depth ) {
    if ( uHasMask < 0.5 ) return 0.0;
    float m = texture2D( tMask, uv ).r;
    if ( m <= 0.0 ) return 0.0;
    float zMask = viewPosFromDepth( uv, 1.0 - m ).z;
    float zScene = viewPosFromDepth( uv, depth ).z;
    return step( abs( zMask - zScene ), 0.08 + 0.03 * abs( zScene ) );
}

float interleavedGradientNoise( vec2 px ) {
    return fract( 52.9829189 * fract( dot( px, vec2( 0.06711056, 0.00583715 ) ) ) );
}

float luma( vec3 c ) {
    return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
}
`;
