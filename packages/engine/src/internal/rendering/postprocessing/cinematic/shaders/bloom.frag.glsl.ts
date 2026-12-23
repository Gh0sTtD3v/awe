// Physically based bloom: a mip chain of 13-tap downsamples (with a Karis
// average on the first level against fireflies) and 3x3 tent upsamples.

export const bloomDownFrag = /* glsl */ `
varying vec2 vUv;

uniform sampler2D tInput;
uniform vec2 uTexel; // texel size of tInput
uniform float uFirst;
uniform float uThreshold;
uniform float uKnee;

float bloomLuma( vec3 c ) {
    return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
}

vec3 sampleInput( vec2 uv ) {
    vec3 c = texture2D( tInput, uv ).rgb;
    if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );
    return min( max( c, vec3( 0.0 ) ), vec3( 6.0e4 ) );
}

// soft knee threshold (only when uThreshold > 0)
vec3 prefilter( vec3 c ) {
    if ( uThreshold <= 0.0 ) return c;
    float br = max( c.r, max( c.g, c.b ) );
    float rq = clamp( br - uThreshold + uKnee, 0.0, 2.0 * uKnee );
    rq = ( rq * rq ) / ( 4.0 * uKnee + 1e-4 );
    return c * ( max( rq, br - uThreshold ) / max( br, 1e-4 ) );
}

vec3 karis( vec3 c ) {
    return c / ( 1.0 + bloomLuma( c ) );
}

void main() {
    vec2 t = uTexel;

    vec3 a = sampleInput( vUv + t * vec2( -2.0, 2.0 ) );
    vec3 b = sampleInput( vUv + t * vec2( 0.0, 2.0 ) );
    vec3 c = sampleInput( vUv + t * vec2( 2.0, 2.0 ) );
    vec3 d = sampleInput( vUv + t * vec2( -2.0, 0.0 ) );
    vec3 e = sampleInput( vUv );
    vec3 f = sampleInput( vUv + t * vec2( 2.0, 0.0 ) );
    vec3 g = sampleInput( vUv + t * vec2( -2.0, -2.0 ) );
    vec3 h = sampleInput( vUv + t * vec2( 0.0, -2.0 ) );
    vec3 i = sampleInput( vUv + t * vec2( 2.0, -2.0 ) );
    vec3 j = sampleInput( vUv + t * vec2( -1.0, 1.0 ) );
    vec3 k = sampleInput( vUv + t * vec2( 1.0, 1.0 ) );
    vec3 l = sampleInput( vUv + t * vec2( -1.0, -1.0 ) );
    vec3 m = sampleInput( vUv + t * vec2( 1.0, -1.0 ) );

    vec3 result;

    if ( uFirst > 0.5 ) {
        vec3 g0 = ( j + k + l + m ) * 0.25;
        vec3 g1 = ( a + b + d + e ) * 0.25;
        vec3 g2 = ( b + c + e + f ) * 0.25;
        vec3 g3 = ( d + e + g + h ) * 0.25;
        vec3 g4 = ( e + f + h + i ) * 0.25;

        float w0 = 0.5 / ( 1.0 + bloomLuma( g0 ) );
        float w1 = 0.125 / ( 1.0 + bloomLuma( g1 ) );
        float w2 = 0.125 / ( 1.0 + bloomLuma( g2 ) );
        float w3 = 0.125 / ( 1.0 + bloomLuma( g3 ) );
        float w4 = 0.125 / ( 1.0 + bloomLuma( g4 ) );

        result = ( g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 );
        result = prefilter( result );
    } else {
        result = e * 0.125;
        result += ( a + c + g + i ) * 0.03125;
        result += ( b + d + f + h ) * 0.0625;
        result += ( j + k + l + m ) * 0.125;
    }

    gl_FragColor = vec4( result, 1.0 );
}
`;

export const bloomUpFrag = /* glsl */ `
varying vec2 vUv;

uniform sampler2D tLow;   // previous (smaller) upsample level
uniform sampler2D tHigh;  // downsample at this level
uniform vec2 uTexel;      // texel size of tLow
uniform float uScatter;

void main() {
    vec2 t = uTexel;

    vec3 s = texture2D( tLow, vUv + vec2( -t.x, t.y ) ).rgb;
    s += texture2D( tLow, vUv + vec2( 0.0, t.y ) ).rgb * 2.0;
    s += texture2D( tLow, vUv + vec2( t.x, t.y ) ).rgb;
    s += texture2D( tLow, vUv + vec2( -t.x, 0.0 ) ).rgb * 2.0;
    s += texture2D( tLow, vUv ).rgb * 4.0;
    s += texture2D( tLow, vUv + vec2( t.x, 0.0 ) ).rgb * 2.0;
    s += texture2D( tLow, vUv + vec2( -t.x, -t.y ) ).rgb;
    s += texture2D( tLow, vUv + vec2( 0.0, -t.y ) ).rgb * 2.0;
    s += texture2D( tLow, vUv + vec2( t.x, -t.y ) ).rgb;
    s /= 16.0;

    gl_FragColor = vec4( mix( texture2D( tHigh, vUv ).rgb, s, uScatter ), 1.0 );
}
`;
