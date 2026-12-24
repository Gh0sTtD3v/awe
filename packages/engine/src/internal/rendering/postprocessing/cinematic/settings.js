// @ts-check

/**
 * Defaults for the cinematic (HDR) render pipeline. Every value can be
 * overridden per space through `PostProcessingComponentData.cinematic`.
 */
export const CINEMATIC_DEFAULTS = {
    enabled: true,

    /** "auto" | "ultra" | "high" | "medium" | "low" */
    quality: "auto",

    /** When quality is "auto", step down a tier while the frame rate stays below `minFps`. */
    adaptiveQuality: true,

    minFps: 45,

    exposure: 1.0,

    /**
     * "neutral" | "agx" | "aces" | "none". "neutral" leaves colours below the
     * highlight shoulder untouched (shadows and mid-tones match the engine's
     * untonemapped look) and rolls off HDR highlights like Khronos PBR Neutral;
     * AgX / ACES are more filmic but darken shadows and desaturate bright colours.
     */
    toneMapping: "neutral",

    /**
     * "neutral" only: how much the darkest tones are deepened, 0..1. 0 matches
     * the untonemapped renderer, 1 is Khronos PBR Neutral's full toe.
     */
    toe: 0.6,

    /** AgX look: "punchy" (contrast + saturation) or "base". */
    agxLook: "punchy",

    /** Scales image based lighting (scene.environment) on every PBR material. */
    environmentIntensity: 1.0,

    bloom: {
        enabled: true,
        /** Energy conserving mix factor with the blurred image (threshold 0) or additive gain (threshold > 0). */
        intensity: 0.04,
        /** 0 = physically based lens scatter (no threshold). > 0 = classic thresholded bloom. */
        threshold: 0,
        knee: 0.5,
        /** How much each wider mip contributes (0..1). */
        scatter: 0.7,
    },

    ao: {
        enabled: true,
        /** World space sampling radius in metres. */
        radius: 0.9,
        intensity: 1.0,
        contactShadows: true,
        /** Length of the screen space ray marched towards the sun, in metres. */
        contactShadowLength: 0.45,
        // multiplies all light, so near an object's base it also darkens its cast shadow
        contactShadowStrength: 0.35,
    },

    atmosphere: {
        enabled: true,
        /** Extinction at `baseHeight`, per metre. Adds to the fog component's fog. */
        density: 0.0004,
        /** Exponential density falloff with height, per metre. */
        heightFalloff: 0.06,
        baseHeight: 0,
        /** Forward (Mie) scattering of sunlight in the haze. */
        sunScattering: 0.5,
        maxOpacity: 0.85,
        /** CSS colour; null uses the fog component colour. */
        color: null,
    },

    taa: {
        enabled: true,
        /** Post TAA sharpening (0..1). */
        sharpness: 0.35,
    },

    motionBlur: {
        enabled: true,
        /** Shutter fraction of the frame (0.5 = 180 degree shutter). */
        intensity: 0.5,
        /** Maximum blur length in pixels. */
        maxBlur: 32,
    },

    grading: {
        contrast: 1.0,
        saturation: 1.04,
        /** -1 (cool) .. 1 (warm) */
        temperature: 0.06,
        /** -1 (magenta) .. 1 (green) */
        tint: 0,
        /** Darkening in the corners; the inner half of the frame is untouched. */
        vignette: 0.15,
        grain: 0.025,
        chromaticAberration: 0.0012,
    },

    /** Camera moves farther than this (metres) in one frame count as a cut (teleport): history is reset. */
    cutDistance: 6,
};

/**
 * Feature tiers. "auto" picks "high" on desktop and "low" on touch devices,
 * then steps down while the frame rate is below `minFps`.
 */
export const QUALITY_TIERS = {
    ultra: {
        taa: true,
        motionBlur: true,
        motionBlurSamples: 12,
        ao: true,
        aoSamples: 16,
        contactShadows: true,
        contactSteps: 12,
        atmosphere: true,
        bloom: true,
        msaa: 0,
    },
    high: {
        taa: true,
        motionBlur: true,
        motionBlurSamples: 8,
        ao: true,
        aoSamples: 10,
        contactShadows: true,
        contactSteps: 8,
        atmosphere: true,
        bloom: true,
        msaa: 0,
    },
    medium: {
        taa: true,
        motionBlur: false,
        motionBlurSamples: 6,
        ao: true,
        aoSamples: 6,
        contactShadows: false,
        contactSteps: 6,
        atmosphere: true,
        bloom: true,
        msaa: 0,
    },
    // TAA (one full screen pass) is far cheaper than 4x MSAA on an HDR target
    // in dense scenes, so even the lowest tier anti-aliases temporally.
    low: {
        taa: true,
        motionBlur: false,
        motionBlurSamples: 4,
        ao: false,
        aoSamples: 4,
        contactShadows: false,
        contactSteps: 4,
        atmosphere: true,
        bloom: true,
        msaa: 0,
    },
};

export const TIER_ORDER = ["ultra", "high", "medium", "low"];

function isObject(v) {
    return v != null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Deep merge of plain option objects. `null`/`undefined` values in `src`
 * keep the default.
 */
export function mergeOptions(base, src) {
    const out = {};

    for (const key in base) {
        const b = base[key];
        const s = src?.[key];

        if (isObject(b)) {
            out[key] = mergeOptions(b, isObject(s) ? s : {});
        } else {
            out[key] = s === undefined || (s === null && b !== null) ? b : s;
        }
    }

    return out;
}
