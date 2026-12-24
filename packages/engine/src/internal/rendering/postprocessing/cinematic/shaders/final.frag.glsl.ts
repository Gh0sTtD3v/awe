// Final composite: TAA sharpening, chromatic aberration, bloom, exposure,
// white balance, filmic tone mapping (AgX / ACES / Khronos neutral), colour
// grading, vignette and film grain, then output encoding.
//
// TONE_MAPPING: 0 none, 1 AgX, 2 ACES, 3 neutral
export default /* glsl */ `
varying vec2 vUv;

uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uAspect;
uniform float uFrame;

uniform float uBloomIntensity;
uniform float uBloomAdditive;
uniform float uExposure;
uniform float uToe;
uniform vec3 uWhiteBalance;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
uniform float uGrain;
uniform float uChromaticAberration;
uniform float uSharpness;

float gradeLuma( vec3 c ) {
    return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
}

// --- AgX (Troy Sobotka), matching three.js plus the Blender "punchy" look ---

const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(
    vec3( 1.6605, -0.1246, -0.0182 ),
    vec3( -0.5876, 1.1329, -0.1006 ),
    vec3( -0.0728, -0.0083, 1.1187 )
);

const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(
    vec3( 0.6274, 0.0691, 0.0164 ),
    vec3( 0.3293, 0.9195, 0.0880 ),
    vec3( 0.0433, 0.0113, 0.8956 )
);

vec3 agxDefaultContrastApprox( vec3 x ) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

vec3 agx( vec3 color ) {
    const mat3 AgXInsetMatrix = mat3(
        vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
        vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
        vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
    );
    const mat3 AgXOutsetMatrix = mat3(
        vec3( 1.1271005818144368, -0.1413297634984383, -0.14132976349843826 ),
        vec3( -0.11060664309660323, 1.157823702216272, -0.11060664309660294 ),
        vec3( -0.016493938717834573, -0.016493938717834257, 1.2519364065950405 )
    );
    const float AgxMinEv = -12.47393;
    const float AgxMaxEv = 4.026069;

    color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
    color = AgXInsetMatrix * color;
    color = max( color, 1e-10 );
    color = log2( color );
    color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
    color = clamp( color, 0.0, 1.0 );
    color = agxDefaultContrastApprox( color );

    #ifdef AGX_PUNCHY
    color = pow( max( color, vec3( 0.0 ) ), vec3( 1.35 ) );
    float l = gradeLuma( color );
    color = l + 1.4 * ( color - l );
    #endif

    color = AgXOutsetMatrix * color;
    color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
    color = LINEAR_REC2020_TO_LINEAR_SRGB * color;

    return clamp( color, 0.0, 1.0 );
}

// --- ACES filmic (Stephen Hill fit), matching three.js ---

vec3 RRTAndODTFit( vec3 v ) {
    vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
    vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
    return a / b;
}

vec3 aces( vec3 color ) {
    const mat3 ACESInputMat = mat3(
        vec3( 0.59719, 0.07600, 0.02840 ),
        vec3( 0.35458, 0.90834, 0.13383 ),
        vec3( 0.04823, 0.01566, 0.83777 )
    );
    const mat3 ACESOutputMat = mat3(
        vec3( 1.60475, -0.10208, -0.00327 ),
        vec3( -0.53108, 1.10813, -0.07276 ),
        vec3( -0.07367, -0.00605, 1.07602 )
    );

    color /= 0.6;
    color = ACESInputMat * color;
    color = RRTAndODTFit( color );
    color = ACESOutputMat * color;

    return clamp( color, 0.0, 1.0 );
}

// --- neutral: Khronos PBR Neutral with an adjustable toe ---
// uToe scales the toe, which subtracts up to 0.04 from dark colours: 1 is the
// Khronos curve, 0 leaves everything below the highlight shoulder as the
// engine's untonemapped renderer had it.

vec3 neutral( vec3 color ) {
    float StartCompression = 0.8 - 0.04 * uToe;
    const float Desaturation = 0.15;

    float x = min( color.r, min( color.g, color.b ) );
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset * uToe;

    float peak = max( color.r, max( color.g, color.b ) );
    if ( peak < StartCompression ) return color;

    float d = 1.0 - StartCompression;
    float newPeak = 1.0 - d * d / ( peak + d - StartCompression );
    color *= newPeak / peak;

    float g = 1.0 - 1.0 / ( Desaturation * ( peak - newPeak ) + 1.0 );
    return mix( color, vec3( newPeak ), g );
}

vec3 toneMap( vec3 c ) {
    #if TONE_MAPPING == 1
    return agx( c );
    #elif TONE_MAPPING == 2
    return aces( c );
    #elif TONE_MAPPING == 3
    return neutral( c );
    #else
    return clamp( c, 0.0, 1.0 );
    #endif
}

float hash12( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}

vec3 fetch( vec2 uv ) {
    return max( texture2D( tColor, uv ).rgb, vec3( 0.0 ) );
}

void main() {
    vec3 center = fetch( vUv );
    vec3 color = center;

    // contrast-limited sharpening (restores detail softened by TAA)
    if ( uSharpness > 0.0 ) {
        vec3 n = fetch( vUv + vec2( 0.0, uTexel.y ) );
        vec3 s = fetch( vUv - vec2( 0.0, uTexel.y ) );
        vec3 e = fetch( vUv + vec2( uTexel.x, 0.0 ) );
        vec3 w = fetch( vUv - vec2( uTexel.x, 0.0 ) );
        vec3 mn = min( center, min( min( n, s ), min( e, w ) ) );
        vec3 mx = max( center, max( max( n, s ), max( e, w ) ) );
        vec3 sharp = center + ( center * 4.0 - ( n + s + e + w ) ) * uSharpness * 0.25;
        color = clamp( sharp, mn, mx );
    }

    // lens chromatic aberration, radial and strongest at the edges
    if ( uChromaticAberration > 0.0 ) {
        vec2 dir = ( vUv - 0.5 ) * uChromaticAberration * length( vUv - 0.5 ) * 2.0;
        color.r += fetch( vUv - dir ).r - center.r;
        color.b += fetch( vUv + dir ).b - center.b;
        color = max( color, vec3( 0.0 ) );
    }

    #ifdef USE_BLOOM
    {
        vec3 bloom = texture2D( tBloom, vUv ).rgb;
        color = uBloomAdditive > 0.5 ? color + bloom * uBloomIntensity : mix( color, bloom, uBloomIntensity );
    }
    #endif

    color *= uExposure * uWhiteBalance;

    color = toneMap( color );

    // grading in a perceptual (gamma 2.2) space
    vec3 g = pow( max( color, vec3( 0.0 ) ), vec3( 1.0 / 2.2 ) );
    g = ( g - 0.5 ) * uContrast + 0.5;
    float l = gradeLuma( g );
    g = mix( vec3( l ), g, uSaturation );

    // 0 at the centre, 1 in the corners whatever the aspect ratio; the inner
    // half of the frame is untouched
    vec2 vc = ( vUv - 0.5 ) * vec2( uAspect, 1.0 );
    float vr = length( vc ) / length( vec2( uAspect, 1.0 ) * 0.5 );
    g *= 1.0 - uVignette * smoothstep( 0.55, 1.0, vr );

    // film grain (also dithers away banding)
    float noise = hash12( gl_FragCoord.xy + fract( uFrame * 0.6180339 ) * 1000.0 ) - 0.5;
    g += noise * ( uGrain * ( 1.0 - 0.6 * clamp( l, 0.0, 1.0 ) ) + 1.0 / 255.0 );

    color = pow( clamp( g, 0.0, 1.0 ), vec3( 2.2 ) );

    gl_FragColor = linearToOutputTexel( vec4( color, 1.0 ) );

    // hand the scene depth to the overlay pass (UI sprites that skip post)
    gl_FragDepth = texture2D( tDepth, vUv ).r;
}
`;
