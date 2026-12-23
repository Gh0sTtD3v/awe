import common from "./common.glsl.ts";

// Temporal anti-aliasing resolve: camera reprojection with closest-depth
// dilation, Catmull-Rom history sampling, variance clipping in YCoCg and
// HDR-safe (luminance weighted) blending.
export default /* glsl */ `
${common}

varying vec2 vUv;

uniform sampler2D tCurrent;
uniform sampler2D tHistory;
uniform float uHistoryValid;
uniform float uFeedbackMin;
uniform float uFeedbackMax;

vec3 RGBToYCoCg( vec3 c ) {
    return vec3(
        0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
        0.5 * c.r - 0.5 * c.b,
        -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
    );
}

vec3 YCoCgToRGB( vec3 c ) {
    return vec3( c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z );
}

// reversible tonemap: keeps very bright pixels from dominating the blend
vec3 tonemapTAA( vec3 c ) {
    return c / ( 1.0 + max( max( c.r, c.g ), c.b ) );
}

vec3 untonemapTAA( vec3 c ) {
    return c / max( 1.0 - max( max( c.r, c.g ), c.b ), 1e-4 );
}

vec3 sampleCurrent( vec2 uv ) {
    vec3 c = texture2D( tCurrent, uv ).rgb;
    // NaN / negative guard: a single bad pixel would otherwise live in the history forever
    if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );
    return max( c, vec3( 0.0 ) );
}

vec3 sampleHistoryCatmullRom( vec2 uv ) {
    vec2 samplePos = uv * uResolution;
    vec2 texPos1 = floor( samplePos - 0.5 ) + 0.5;
    vec2 f = samplePos - texPos1;

    vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) );
    vec2 w1 = 1.0 + f * f * ( -2.5 + 1.5 * f );
    vec2 w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) );
    vec2 w3 = f * f * ( -0.5 + 0.5 * f );

    vec2 w12 = w1 + w2;
    vec2 offset12 = w2 / w12;

    vec2 texPos0 = ( texPos1 - 1.0 ) / uResolution;
    vec2 texPos3 = ( texPos1 + 2.0 ) / uResolution;
    vec2 texPos12 = ( texPos1 + offset12 ) / uResolution;

    vec3 result = vec3( 0.0 );
    result += texture2D( tHistory, vec2( texPos12.x, texPos0.y ) ).rgb * w12.x * w0.y;
    result += texture2D( tHistory, vec2( texPos0.x, texPos12.y ) ).rgb * w0.x * w12.y;
    result += texture2D( tHistory, vec2( texPos12.x, texPos12.y ) ).rgb * w12.x * w12.y;
    result += texture2D( tHistory, vec2( texPos3.x, texPos12.y ) ).rgb * w3.x * w12.y;
    result += texture2D( tHistory, vec2( texPos12.x, texPos3.y ) ).rgb * w12.x * w3.y;

    float wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;

    return max( result / wsum, vec3( 0.0 ) );
}

vec3 clipAABB( vec3 aabbMin, vec3 aabbMax, vec3 q ) {
    vec3 center = 0.5 * ( aabbMax + aabbMin );
    vec3 extents = 0.5 * ( aabbMax - aabbMin ) + 1e-5;
    vec3 v = q - center;
    vec3 a = abs( v / extents );
    float m = max( a.x, max( a.y, a.z ) );
    return m > 1.0 ? center + v / m : q;
}

void main() {
    vec2 texel = 1.0 / uResolution;

    vec3 current = sampleCurrent( vUv );
    vec3 currentT = RGBToYCoCg( tonemapTAA( current ) );

    vec3 m1 = vec3( 0.0 );
    vec3 m2 = vec3( 0.0 );
    float closestDepth = 1.0;
    vec2 closestUV = vUv;

    for ( int x = -1; x <= 1; x++ ) {
        for ( int y = -1; y <= 1; y++ ) {
            vec2 uv = vUv + vec2( float( x ), float( y ) ) * texel;
            vec3 s = RGBToYCoCg( tonemapTAA( sampleCurrent( uv ) ) );
            m1 += s;
            m2 += s * s;

            float d = sampleDepth( uv );
            if ( d < closestDepth ) {
                closestDepth = d;
                closestUV = uv;
            }
        }
    }

    vec3 mean = m1 / 9.0;
    vec3 sigma = sqrt( max( m2 / 9.0 - mean * mean, vec3( 0.0 ) ) );

    vec2 velocity = computeVelocity( closestUV, closestDepth );
    float dynamicPixel = dynamicMask( closestUV, closestDepth );

    // dynamic objects (avatars) mostly move with the camera: no reprojection,
    // a tighter clip box and a faster response keep them free of ghosting
    if ( dynamicPixel > 0.5 ) velocity = vec2( 0.0 );

    vec2 prevUV = vUv - velocity;

    if ( uHistoryValid < 0.5 || prevUV.x < 0.0 || prevUV.x > 1.0 || prevUV.y < 0.0 || prevUV.y > 1.0 ) {
        gl_FragColor = vec4( current, 1.0 );
        return;
    }

    float gamma = dynamicPixel > 0.5 ? 0.75 : 1.25;
    vec3 boxMin = mean - gamma * sigma;
    vec3 boxMax = mean + gamma * sigma;

    vec3 history = RGBToYCoCg( tonemapTAA( sampleHistoryCatmullRom( prevUV ) ) );
    history = clipAABB( boxMin, boxMax, history );

    float motionPx = length( velocity * uResolution );
    float feedback = mix( uFeedbackMax, uFeedbackMin, clamp( motionPx / 6.0, 0.0, 1.0 ) );
    if ( dynamicPixel > 0.5 ) feedback = min( feedback, 0.8 );

    vec3 resolved = YCoCgToRGB( mix( currentT, history, feedback ) );
    // the YCoCg clip box corners can map slightly outside [0, 1) in RGB
    resolved = untonemapTAA( clamp( resolved, vec3( 0.0 ), vec3( 0.995 ) ) );

    if ( any( isnan( resolved ) ) ) resolved = current;

    gl_FragColor = vec4( resolved, 1.0 );
}
`;
