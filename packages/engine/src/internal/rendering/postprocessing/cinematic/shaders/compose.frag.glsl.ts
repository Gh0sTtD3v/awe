import common from "./common.glsl.ts";

// Applies ambient occlusion, contact shadows and atmospheric depth (exponential
// height fog with forward sun scattering) to the HDR scene colour. Runs before
// TAA so the AO noise and fog edges are resolved temporally.
export default /* glsl */ `
${common}

varying vec2 vUv;

uniform sampler2D tScene;
uniform sampler2D tAO;
uniform float uAOIntensity;
uniform float uContactStrength;

uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFogHeightFalloff;
uniform float uFogBaseHeight;
uniform float uFogMaxOpacity;
uniform vec3 uSunDirWorld; // towards the sun
uniform vec3 uSunColor;
uniform float uSunScattering;

void main() {
    vec4 color = texture2D( tScene, vUv );
    float depth = sampleDepth( vUv );

    if ( depth < 1.0 ) {

        #ifdef USE_AO
        {
            vec2 ao = texture2D( tAO, vUv ).rg;
            float visibility = mix( 1.0, ao.r, uAOIntensity );
            float contact = 1.0 - ao.g * uContactStrength;
            color.rgb *= visibility * contact;
        }
        #endif

        #ifdef USE_ATMOSPHERE
        {
            vec3 world = worldFromView( viewPosFromDepth( vUv, depth ) );
            vec3 ray = world - uCamPos;
            float dist = length( ray );
            float k = max( uFogHeightFalloff, 1e-5 );
            float h = uCamPos.y - uFogBaseHeight;
            float kdy = k * ray.y;

            // optical depth of an exponential height fog integrated along the view ray
            float integral = abs( kdy ) > 1e-4 ? ( 1.0 - exp( -kdy ) ) / kdy : 1.0;
            float opticalDepth = uFogDensity * exp( -k * h ) * dist * integral;
            float amount = min( 1.0 - exp( -opticalDepth ), uFogMaxOpacity );

            // Henyey-Greenstein (Mie) forward scattering of sunlight in the haze:
            // ~2.4 looking into the sun, ~0.02 at 90 degrees
            vec3 V = ray / max( dist, 1e-4 );
            float g = 0.76;
            float cosT = dot( V, uSunDirWorld );
            float phase = ( 1.0 - g * g ) / ( 12.5663706 * pow( max( 1.0 + g * g - 2.0 * g * cosT, 1e-4 ), 1.5 ) );

            vec3 inscatter = uFogColor + uSunColor * uSunScattering * phase;

            color.rgb = mix( color.rgb, inscatter, amount );
        }
        #endif
    }

    gl_FragColor = color;
}
`;
