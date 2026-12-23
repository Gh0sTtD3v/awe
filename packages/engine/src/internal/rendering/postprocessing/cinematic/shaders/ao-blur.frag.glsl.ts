import common from "./common.glsl.ts";

// Separable depth aware (bilateral) blur of the AO / contact shadow buffer.
export default /* glsl */ `
${common}

varying vec2 vUv;

uniform sampler2D tAO;
uniform vec2 uDirection; // one texel of the AO buffer along the blur axis

float linearDepth( vec2 uv ) {
    return -viewPosFromDepth( uv, sampleDepth( uv ) ).z;
}

void main() {
    float z0 = linearDepth( vUv );
    vec2 center = texture2D( tAO, vUv ).rg;

    vec2 sum = center;
    float wsum = 1.0;
    float tolerance = 0.04 * z0 + 0.05;

    for ( int i = -3; i <= 3; i++ ) {
        if ( i == 0 ) continue;

        float fi = float( i );
        vec2 uv = vUv + uDirection * fi;
        float z = linearDepth( uv );
        float w = exp( -fi * fi / 8.0 ) * max( 0.0, 1.0 - abs( z - z0 ) / tolerance );

        sum += texture2D( tAO, uv ).rg * w;
        wsum += w;
    }

    gl_FragColor = vec4( sum / wsum, 0.0, 1.0 );
}
`;
