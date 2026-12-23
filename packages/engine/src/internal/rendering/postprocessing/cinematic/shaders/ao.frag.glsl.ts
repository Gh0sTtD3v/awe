import common from "./common.glsl.ts";

// Half resolution ambient occlusion (scalable ambient obscurance) plus
// screen space contact shadows marched towards the sun.
// Output: r = ambient visibility (1 = open), g = contact shadow (1 = shadowed).
export default /* glsl */ `
${common}

varying vec2 vUv;

uniform mat4 uProj;
uniform float uIsOrtho;
uniform float uRadius;
uniform float uIntensity;
uniform vec3 uSunDirView;
uniform float uSunActive;
uniform float uContactLength;

vec3 reconstructNormal( vec2 uv, vec3 P ) {
    vec2 t = 1.0 / uResolution;
    vec3 pr = viewPosFromDepth( uv + vec2( t.x, 0.0 ), sampleDepth( uv + vec2( t.x, 0.0 ) ) );
    vec3 pl = viewPosFromDepth( uv - vec2( t.x, 0.0 ), sampleDepth( uv - vec2( t.x, 0.0 ) ) );
    vec3 pu = viewPosFromDepth( uv + vec2( 0.0, t.y ), sampleDepth( uv + vec2( 0.0, t.y ) ) );
    vec3 pd = viewPosFromDepth( uv - vec2( 0.0, t.y ), sampleDepth( uv - vec2( 0.0, t.y ) ) );
    // pick the neighbour on the same surface to avoid normals bleeding across edges
    vec3 dx = abs( pr.z - P.z ) < abs( P.z - pl.z ) ? pr - P : P - pl;
    vec3 dy = abs( pu.z - P.z ) < abs( P.z - pd.z ) ? pu - P : P - pd;
    return normalize( cross( dx, dy ) );
}

vec2 projectToUV( vec3 v ) {
    vec4 clip = uProj * vec4( v, 1.0 );
    return ( clip.xy / clip.w ) * 0.5 + 0.5;
}

void main() {
    float depth = sampleDepth( vUv );

    if ( depth >= 1.0 ) {
        gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
        return;
    }

    vec3 P = viewPosFromDepth( vUv, depth );
    vec3 N = reconstructNormal( vUv, P );
    float viewDist = -P.z;

    // rotate the sample pattern every frame: TAA integrates the noise
    float noise = interleavedGradientNoise( gl_FragCoord.xy + mod( uFrame, 64.0 ) * 5.588238 );

    float visibility = 1.0;

    #ifdef USE_AO
    {
        float pxPerUnit = uProj[ 1 ][ 1 ] * 0.5 * uResolution.y;
        float radiusPx = uRadius * pxPerUnit / ( uIsOrtho > 0.5 ? 1.0 : max( viewDist, 1e-3 ) );
        radiusPx = min( radiusPx, 0.25 * uResolution.y );

        if ( radiusPx > 1.5 ) {
            float r2 = uRadius * uRadius;
            float bias = 0.004 + 0.0006 * viewDist;
            float sum = 0.0;

            for ( int i = 0; i < AO_SAMPLES; i++ ) {
                float fi = float( i );
                float alpha = ( fi + 0.5 ) / float( AO_SAMPLES );
                float angle = fi * 2.39996323 + noise * 6.28318530;
                vec2 suv = vUv + vec2( cos( angle ), sin( angle ) ) * ( alpha * radiusPx ) / uResolution;

                if ( suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0 ) continue;

                vec3 Q = viewPosFromDepth( suv, sampleDepth( suv ) );
                vec3 v = Q - P;
                float vv = dot( v, v );
                float vn = dot( v, N );
                float f = max( r2 - vv, 0.0 );
                sum += f * f * f * max( ( vn - bias ) / ( 0.01 + vv ), 0.0 );
            }

            visibility = max( 0.0, 1.0 - sum * uIntensity * 5.0 / ( r2 * r2 * r2 * float( AO_SAMPLES ) ) );
            // fade out with distance: far geometry is too coarse for reliable AO
            visibility = mix( visibility, 1.0, smoothstep( 120.0, 220.0, viewDist ) );
        }
    }
    #endif

    float contact = 0.0;

    #ifdef USE_CONTACT
    {
        float NdotL = dot( N, uSunDirView );

        if ( uSunActive > 0.5 && NdotL > 0.0 && viewDist < 80.0 ) {
            float stepLen = uContactLength / float( CONTACT_STEPS );
            float thickness = 0.15 + 0.01 * viewDist;
            vec3 ray = P + N * ( 0.01 + 0.0015 * viewDist ) + uSunDirView * stepLen * noise;

            for ( int i = 0; i < CONTACT_STEPS; i++ ) {
                ray += uSunDirView * stepLen;
                vec2 suv = projectToUV( ray );

                if ( suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0 ) break;

                float sceneZ = viewPosFromDepth( suv, sampleDepth( suv ) ).z;
                // > 0: the visible surface is in front of the ray, i.e. it blocks the sun
                float delta = sceneZ - ray.z;

                if ( delta > 0.02 && delta < thickness ) {
                    contact = 1.0 - float( i ) / float( CONTACT_STEPS );
                    break;
                }
            }

            contact *= smoothstep( 0.0, 0.25, NdotL );
            contact *= 1.0 - smoothstep( 50.0, 80.0, viewDist );
        }
    }
    #endif

    gl_FragColor = vec4( visibility, contact, 0.0, 1.0 );
}
`;
