import { Component3DData } from "../../abstract/component-3d-data";

/**
 * @public
 *
 * Data specification for {@link PostProcessingComponent}. Configures full-screen post-processing
 * visual effects (filters) applied to the entire rendered scene.
 *
 * This is a singleton component — only one post-processing configuration can exist per space.
 *
 * The {@link PostProcessingComponentData.postProType | postProType} property selects which effect
 * is active. Only the options object corresponding to the active effect type is used:
 * - `"Bloom"` — uses {@link PostProcessingComponentData.bloomOpts | bloomOpts}
 * - `"LookUpTable"` — uses {@link PostProcessingComponentData.lutOpts | lutOpts}
 * - `"TV"` — uses {@link PostProcessingComponentData.tvOpts | tvOpts}
 * - `"Trippy"` — uses {@link PostProcessingComponentData.trippyOpts | trippyOpts}
 *
 * See {@link ComponentManager.create} on how to create a component.
 */
export interface PostProcessingComponentData extends Component3DData {
    /**
     * The component type identifier. Must be `"postprocessing"`.
     */
    type: "postprocessing";

    /**
     * Optional identifier for the component. If not provided, an auto-generated id will be assigned.
     */
    id?: string;

    /**
     * Display name for the component. Defaults to `""`.
     */
    name?: string;

    /**
     * Whether the post-processing effect is active. When `false`, no effect is rendered.
     * Defaults to `true`.
     */
    enabled?: boolean;

    /**
     * Selects which post-processing effect to apply. Only the corresponding options object
     * (e.g. `bloomOpts` for `"Bloom"`) is used.
     *
     * Allowed values:
     * - `"Bloom"` — Adds a glow/bloom around bright areas of the scene.
     * - `"LookUpTable"` — Applies color grading using a LUT texture.
     * - `"Trippy"` — Applies a psychedelic distortion effect.
     * - `"TV"` — Applies a retro television glitch/static effect.
     *
     * Defaults to `"Bloom"`.
     */
    postProType?: string;

    /**
     * Options for the Bloom effect. Only used when {@link PostProcessingComponentData.postProType | postProType}
     * is `"Bloom"`.
     *
     * Bloom adds a soft glow around bright areas of the scene.
     */
    bloomOpts?: {
        /**
         * Brightness threshold for the bloom effect. Pixels brighter than this value
         * will glow. Range: 0–1. Defaults to `0.75`.
         */
        threshold?: number;
        /**
         * Smoothing factor for the bloom transition between glowing and non-glowing areas.
         * Range: 0–1. Defaults to `0.29`.
         */
        smoothing?: number;
        /**
         * Overall intensity (brightness) of the bloom glow. Range: 0–1. Defaults to `0.6`.
         */
        intensity?: number;
        /**
         * Radius (spread) of the bloom glow. Higher values produce a wider glow.
         * Range: 0–1. Defaults to `0.7`.
         */
        radius?: number;
        /**
         * Tint color for the bloom glow, as a CSS hex color string (e.g. `"#ffffff"`).
         * Defaults to `"#ffffff"` (white / no tint).
         */
        color?: string;
    };

    /**
     * Options for the LookUpTable (LUT) color grading effect. Only used when
     * {@link PostProcessingComponentData.postProType | postProType} is `"LookUpTable"`.
     *
     * LUT color grading remaps scene colors using a lookup texture to achieve
     * cinematic or stylized color tones.
     */
    lutOpts?: {
        /**
         * The LUT image preset or custom LUT configuration.
         *
         * Built-in presets available by id:
         * - `"hudson"` — A cool-toned color grade.
         * - `"kodak"` — A warm, film-like color grade.
         * - `"sunset"` — A warm orange/pink color grade.
         * - `"custom"` — Use a custom uploaded LUT texture (provide your own `path`).
         */
        image?: {
            /**
             * Identifier for the LUT preset. Use `"hudson"`, `"kodak"`, `"sunset"` for
             * built-in presets, or `"custom"` for a custom uploaded LUT texture.
             */
            id: string;
            /**
             * Display name of the LUT preset.
             */
            name: string;
            /**
             * URL or path to a preview thumbnail image of the LUT preset.
             */
            image: string;
            /**
             * URL or path to the actual LUT texture file used for color grading.
             */
            path: string;
            /**
             * Optional alternative URL for the LUT texture. Used as a fallback if `path`
             * is not available.
             */
            url?: string;
        };
    };

    /**
     * Options for the TV (television glitch) effect. Only used when
     * {@link PostProcessingComponentData.postProType | postProType} is `"TV"`.
     *
     * Simulates a retro CRT television with static, glitch artifacts, and vignetting.
     */
    tvOpts?: {
        /**
         * Overall amount/opacity of the TV effect. Range: 0–1. Defaults to `1.0`.
         */
        amount?: number;
        /**
         * Strength of the TV distortion. Range: 0–1. Defaults to `1.0`.
         */
        strength?: number;
        /**
         * Frequency of glitch artifacts. Higher values produce more frequent glitches.
         * Range: 0–1. Defaults to `0.2`.
         */
        glitchRatio?: number;
        /**
         * Animation speed of the TV static and glitch effects. Range: 0–1. Defaults to `1.0`.
         */
        speed?: number;
        /**
         * Controls how quickly the vignette fades from the edges. Range: 0–1. Defaults to `0`.
         */
        vignetteFallOff?: number;
        /**
         * Intensity of the vignette darkness at the edges. Range: 0–1. Defaults to `1`.
         */
        vignetteStrength?: number;
    };

    /**
     * Options for the Trippy effect. Only used when
     * {@link PostProcessingComponentData.postProType | postProType} is `"Trippy"`.
     *
     * Applies a psychedelic color and distortion animation to the scene.
     */
    trippyOpts?: {
        /**
         * Animation speed of the trippy distortion effect. Range: 0–1. Defaults to `0.1`.
         */
        speed?: number;
    };

    /**
     * Settings of the cinematic HDR render pipeline. It is independent of the
     * filter selected by {@link PostProcessingComponentData.postProType | postProType}
     * (which, when enabled, runs on the pipeline's tone mapped output) and is
     * on by default, also in spaces without a post-processing component.
     *
     * Every field is optional; missing fields use the defaults listed below.
     */
    cinematic?: CinematicOptions;

    /**
     * @internal
     */
    customOpts?: Record<string, any>;

    /**
     * @internal
     */
    customUpload?: {
        path?: string;
    };
}

/**
 * @public
 *
 * Cinematic HDR render pipeline settings (see {@link PostProcessingComponentData.cinematic}).
 *
 * The scene renders into a linear HDR buffer, then: ambient occlusion and
 * contact shadows, atmospheric height fog, temporal anti-aliasing, motion blur,
 * bloom, exposure, white balance, filmic tone mapping and colour grading.
 * Objects on the overlay render layer (`RenderLayers.OVERLAY`) are drawn after
 * all of it, untouched.
 */
export interface CinematicOptions {
    /** Turns the pipeline on or off. Defaults to `true`. */
    enabled?: boolean;

    /**
     * Feature tier: `"ultra"`, `"high"`, `"medium"`, `"low"` or `"auto"`.
     * `"auto"` starts at `"high"` on desktop and `"low"` on touch devices.
     * Defaults to `"auto"`.
     */
    quality?: "auto" | "ultra" | "high" | "medium" | "low";

    /** With `quality: "auto"`, lower the tier while the frame rate stays under `minFps`. Defaults to `true`. */
    adaptiveQuality?: boolean;

    /** Frame rate the adaptive quality defends. Defaults to `45`. */
    minFps?: number;

    /** Linear exposure multiplier applied before tone mapping. Defaults to `1`. */
    exposure?: number;

    /**
     * Tone mapping curve. `"neutral"` only rolls off highlights (Khronos PBR Neutral's
     * shoulder, without its toe), so shadows and mid-tones match the untonemapped look;
     * `"agx"` / `"aces"` are more filmic, with darker shadows and less saturated highlights.
     * Defaults to `"neutral"`.
     */
    toneMapping?: "neutral" | "agx" | "aces" | "none";

    /**
     * `"neutral"` only: how much the darkest tones are deepened, 0..1. `0` matches the
     * untonemapped renderer, `1` is Khronos PBR Neutral's full toe. Defaults to `0.6`.
     */
    toe?: number;

    /** AgX look: `"punchy"` (more contrast and saturation) or `"base"`. Defaults to `"punchy"`. */
    agxLook?: "punchy" | "base";

    /** Multiplier of the image based lighting from the environment map on every PBR material. Defaults to `1`. */
    environmentIntensity?: number;

    bloom?: {
        /** Defaults to `true`. */
        enabled?: boolean;
        /**
         * With `threshold` 0: mix factor with the blurred image (physically based lens
         * scatter). With a threshold: additive gain. Defaults to `0.04`.
         */
        intensity?: number;
        /** 0 = no threshold (physically based). Defaults to `0`. */
        threshold?: number;
        /** Soft knee of the threshold. Defaults to `0.5`. */
        knee?: number;
        /** Contribution of the wider blur levels, 0..1. Defaults to `0.7`. */
        scatter?: number;
    };

    ao?: {
        /** Screen space ambient occlusion. Defaults to `true`. */
        enabled?: boolean;
        /** Sampling radius in metres. Defaults to `0.9`. */
        radius?: number;
        /** Defaults to `1`. */
        intensity?: number;
        /** Screen space contact shadows towards the sun of the lighting component. Defaults to `true`. */
        contactShadows?: boolean;
        /** Ray length in metres. Defaults to `0.45`. */
        contactShadowLength?: number;
        /** 0..1. Defaults to `0.35`. */
        contactShadowStrength?: number;
    };

    atmosphere?: {
        /** Exponential height fog with forward sun scattering. Defaults to `true`. */
        enabled?: boolean;
        /** Extinction per metre at `baseHeight` (adds to the fog component). Defaults to `0.0004`. */
        density?: number;
        /** Density falloff per metre of height. Defaults to `0.06`. */
        heightFalloff?: number;
        /** Height (world Y) of the densest fog. Defaults to `0`. */
        baseHeight?: number;
        /** Strength of the sun's forward scattering glow in the haze. Defaults to `0.5`. */
        sunScattering?: number;
        /** Maximum fog opacity, 0..1. Defaults to `0.85`. */
        maxOpacity?: number;
        /** CSS colour of the haze; `null` uses the fog component colour. Defaults to `null`. */
        color?: string | null;
    };

    taa?: {
        /** Temporal anti-aliasing. Defaults to `true`. */
        enabled?: boolean;
        /** Sharpening after TAA, 0..1. Defaults to `0.35`. */
        sharpness?: number;
    };

    motionBlur?: {
        /** Velocity based (camera) motion blur. Avatars are excluded. Defaults to `true`. */
        enabled?: boolean;
        /** Shutter as a fraction of the frame (0.5 = 180 degrees). Defaults to `0.5`. */
        intensity?: number;
        /** Maximum blur length in pixels at 1080p width. Defaults to `32`. */
        maxBlur?: number;
    };

    grading?: {
        /** Defaults to `1`. */
        contrast?: number;
        /** Defaults to `1.04`. */
        saturation?: number;
        /** -1 (cool) .. 1 (warm). Defaults to `0.06`. */
        temperature?: number;
        /** -1 (magenta) .. 1 (green). Defaults to `0`. */
        tint?: number;
        /** Corner darkening, 0..1; the inner half of the frame is untouched. Defaults to `0.15`. */
        vignette?: number;
        /** Film grain amount. Defaults to `0.025`. */
        grain?: number;
        /** Lens chromatic aberration at the screen edges. Defaults to `0.0012`. */
        chromaticAberration?: number;
    };

    /** Camera jumps longer than this (metres) in one frame reset the temporal history. Defaults to `6`. */
    cutDistance?: number;
}
