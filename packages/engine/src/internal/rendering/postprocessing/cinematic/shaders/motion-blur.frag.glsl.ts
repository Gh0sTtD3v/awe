import common from "./common.glsl.ts";

// Velocity based motion blur. Velocity comes from camera reprojection of the
// depth buffer; dynamic objects (avatars) are excluded so the player that the
// camera follows stays sharp and does not smear into the background.
export default /* glsl */ `
${common}

varying vec2 vUv;

uniform sampler2D tColor;
uniform float uIntensity;
uniform float uMaxBlur; // pixels

void main() {
    vec3 color = texture2D( tColor, vUv ).rgb;
    float depth = sampleDepth( vUv );

    if ( dynamicMask( vUv, depth ) > 0.5 ) {
        gl_FragColor = vec4( color, 1.0 );
        return;
    }

    vec2 velocity = computeVelocity( vUv, depth ) * uIntensity;
    float lengthPx = length( velocity * uResolution );

    if ( lengthPx < 0.75 ) {
        gl_FragColor = vec4( color, 1.0 );
        return;
    }

    if ( lengthPx > uMaxBlur ) velocity *= uMaxBlur / lengthPx;

    float noise = interleavedGradientNoise( gl_FragCoord.xy + mod( uFrame, 64.0 ) * 5.588238 ) - 0.5;

    vec3 sum = color;
    float wsum = 1.0;

    for ( int i = 0; i < MB_SAMPLES; i++ ) {
        float t = ( float( i ) + 0.5 + noise ) / float( MB_SAMPLES ) - 0.5;
        vec2 uv = vUv + velocity * t;

        if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) continue;

        // do not pull avatar pixels into the blurred background
        float w = 1.0 - dynamicMask( uv, sampleDepth( uv ) );

        sum += texture2D( tColor, uv ).rgb * w;
        wsum += w;
    }

    gl_FragColor = vec4( sum / wsum, 1.0 );
}
`;
