import {
    WebGLRenderTarget,
    HalfFloatType,
    RGBAFormat,
    LinearFilter,
    NearestFilter,
    DepthTexture,
    UnsignedIntType,
    DepthFormat,
    LinearSRGBColorSpace,
    ShaderMaterial,
    Mesh,
    Scene,
    OrthographicCamera,
    Matrix4,
    Vector2,
    Vector3,
    Color,
    MeshDepthMaterial,
    BasicDepthPacking,
    DataTexture,
    NoBlending,
    AlwaysDepth,
} from "three";

import Renderer from "../../../renderer";
import Shared from "../../../utils/globals/shared";
import Triangle from "../../../utils/globals/geometries/triangle";
import { CAMERA_LAYERS, IS_MOBILE } from "../../../constants";

import {
    CINEMATIC_DEFAULTS,
    QUALITY_TIERS,
    TIER_ORDER,
    mergeOptions,
} from "./settings";

import FullscreenVert from "./shaders/fullscreen.vert.glsl.ts";
import AOFrag from "./shaders/ao.frag.glsl.ts";
import AOBlurFrag from "./shaders/ao-blur.frag.glsl.ts";
import ComposeFrag from "./shaders/compose.frag.glsl.ts";
import TAAFrag from "./shaders/taa.frag.glsl.ts";
import MotionBlurFrag from "./shaders/motion-blur.frag.glsl.ts";
import { bloomDownFrag, bloomUpFrag } from "./shaders/bloom.frag.glsl.ts";
import FinalFrag from "./shaders/final.frag.glsl.ts";

/*
Cinematic HDR pipeline

  scene (HDR, linear, jittered)  ──►  AO + contact shadows (½ res, bilateral blur)
        │                                   │
        └──────────►  compose: AO, contact shadows, atmospheric height fog
                                │
                       TAA resolve (history ping-pong)
                                │
                       motion blur (camera velocity, avatars masked out)
                                │
                       bloom mip chain (13-tap down / tent up)
                                │
                       final: sharpen, CA, bloom, exposure, white balance,
                              tone mapping, grading, vignette, grain ──► output
                                │
                       overlay layer (UI sprites: not tone mapped, not TAA'd)
*/

const TONE_MAPPING = { none: 0, agx: 1, aces: 2, neutral: 3 };

const SUN_TINT = new Color(1.0, 0.95, 0.88);

function halton(index, base) {
    let f = 1;
    let r = 0;
    let i = index;

    while (i > 0) {
        f /= base;
        r += f * (i % base);
        i = Math.floor(i / base);
    }

    return r;
}

// 8 sample Halton(2, 3) sub-pixel jitter sequence, centred on the pixel
const JITTER = [];
for (let i = 1; i <= 8; i++) {
    JITTER.push([halton(i, 2) - 0.5, halton(i, 3) - 0.5]);
}

function createTarget(w, h, opts = {}) {
    const rt = new WebGLRenderTarget(w, h, {
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: opts.depth === true,
        stencilBuffer: false,
        generateMipmaps: false,
        colorSpace: LinearSRGBColorSpace,
        samples: opts.samples || 0,
    });

    if (opts.depthTexture) {
        const depthTexture = new DepthTexture(w, h);
        depthTexture.type = UnsignedIntType;
        depthTexture.format = DepthFormat;
        depthTexture.minFilter = NearestFilter;
        depthTexture.magFilter = NearestFilter;
        rt.depthTexture = depthTexture;
    }

    return rt;
}

function setDefine(material, name, value) {
    if (value === false || value == null) {
        if (name in material.defines) {
            delete material.defines[name];
            material.needsUpdate = true;
        }
        return;
    }

    const v = value === true ? "" : String(value);

    if (material.defines[name] !== v) {
        material.defines[name] = v;
        material.needsUpdate = true;
    }
}

class CinematicPipeline {
    constructor() {
        this.options = mergeOptions(CINEMATIC_DEFAULTS, {});

        this.tierName = null;
        this.tier = null;

        this._initialized = false;
        this._supported = null;

        this._targets = null;
        this._aux = null;

        this._frame = 0;
        this._historyValid = false;
        this._historyIndex = 0;
        this._lastCamera = null;

        this._viewProj = new Matrix4();
        this._prevViewProj = new Matrix4();
        this._savedProj = new Matrix4();
        this._savedProjInv = new Matrix4();

        this._camPos = new Vector3();
        this._prevCamPos = new Vector3();
        this._sunDir = new Vector3();
        this._size = new Vector2();
        this._clearColor = new Color();
        this._fogColor = new Color();
        this._whiteBalance = new Vector3(1, 1, 1);

        this._perf = {
            last: 0,
            ema: 0,
            slowTime: 0,
            fastTime: 0,
            cooldownUntil: 0,
            trial: null,
            raisedAt: 0,
            upBlockedUntil: 0,
        };

        // scene lights, refreshed periodically (see _beginExtraRender)
        this._lightCache = { scene: null, lights: [], masks: [], uses: 0 };

        this._resolveTier();

        globalThis.__cinematic = this;
    }

    // ------------------------------------------------------------------
    // Public
    // ------------------------------------------------------------------

    /** Replaces the options (missing values fall back to the defaults). */
    setOptions(opts) {
        const prevQuality = this.options.quality;

        this.options = mergeOptions(CINEMATIC_DEFAULTS, opts || {});

        if (this.options.quality !== prevQuality) {
            this._resolveTier();
        }
    }

    isActive() {
        return this.options.enabled === true && Renderer != null && this._isSupported();
    }

    resetHistory() {
        this._historyValid = false;
    }

    /** Debug / telemetry snapshot. */
    getStats() {
        return {
            active: this.isActive(),
            tier: this.tierName,
            fps: this._perf.ema > 0 ? Math.round(1000 / this._perf.ema) : null,
            size: this._targets ? [this._targets.w, this._targets.h] : null,
        };
    }

    /**
     * Renders `scene` through the pipeline into `output` (null = screen).
     * `isMain` is the per-frame view: it gets temporal effects (TAA, motion
     * blur). Other renders (screenshots, editor cameras) get a single-frame
     * path: HDR scene, tone mapping and grading.
     */
    render(scene, camera, output, isMain) {
        this._init();

        if (scene.isScene) {
            scene.environmentIntensity = this.options.environmentIntensity;
        }

        let w;
        let h;

        if (output) {
            w = output.width;
            h = output.height;
        } else {
            Renderer.getDrawingBufferSize(this._size);
            w = this._size.x;
            h = this._size.y;
        }

        w = Math.max(1, Math.floor(w));
        h = Math.max(1, Math.floor(h));

        if (isMain) {
            this._trackPerformance();
            this._renderMain(scene, camera, output, w, h);
        } else {
            this._renderSingle(scene, camera, output, w, h);
        }
    }

    // ------------------------------------------------------------------
    // Setup
    // ------------------------------------------------------------------

    _isSupported() {
        if (this._supported == null) {
            const ext = Renderer.extensions;
            this._supported =
                ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");

            if (!this._supported) {
                console.warn("[render] HDR render targets unsupported: cinematic pipeline disabled");
            }
        }

        return this._supported;
    }

    _resolveTier() {
        let name = this.options.quality;

        if (QUALITY_TIERS[name] == null) {
            name = IS_MOBILE ? "low" : "high";
        }

        // adaptive quality moves between this tier and "low"
        this._baseTier = name;

        // a pending "did lowering help" check belongs to the old tier
        this._perf.trial = null;

        this._setTier(name);
    }

    _setTier(name) {
        const prevMsaa = this.tier?.msaa;

        this.tierName = name;
        this.tier = QUALITY_TIERS[name];

        if (this._targets && prevMsaa !== this.tier.msaa) {
            this._disposeTargets();
        }

        this._historyValid = false;
    }

    _material(fragmentShader, uniforms, final = false) {
        return new ShaderMaterial({
            vertexShader: FullscreenVert,
            fragmentShader,
            uniforms,
            defines: {},
            blending: NoBlending,
            depthTest: final,
            depthWrite: final,
            depthFunc: AlwaysDepth,
            toneMapped: false,
            fog: false,
        });
    }

    _init() {
        if (this._initialized) return;

        this._initialized = true;

        const black = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
        black.needsUpdate = true;
        this._black = black;

        const c = (this._common = {
            tDepth: { value: null },
            tMask: { value: black },
            uHasMask: { value: 0 },
            uProjInv: { value: new Matrix4() },
            uViewInv: { value: new Matrix4() },
            uPrevViewProj: { value: new Matrix4() },
            uCurViewProj: { value: new Matrix4() },
            uResolution: { value: new Vector2(1, 1) },
            uFrame: { value: 0 },
        });

        this._aoMaterial = this._material(AOFrag, {
            ...c,
            uProj: { value: new Matrix4() },
            uIsOrtho: { value: 0 },
            uRadius: { value: 1 },
            uIntensity: { value: 1 },
            uSunDirView: { value: new Vector3(0, 1, 0) },
            uSunActive: { value: 0 },
            uContactLength: { value: 0.4 },
        });

        this._aoBlurMaterial = this._material(AOBlurFrag, {
            ...c,
            tAO: { value: null },
            uDirection: { value: new Vector2() },
        });

        this._composeMaterial = this._material(ComposeFrag, {
            ...c,
            tScene: { value: null },
            tAO: { value: black },
            uAOIntensity: { value: 1 },
            uContactStrength: { value: 0 },
            uCamPos: { value: new Vector3() },
            uFogColor: { value: new Color() },
            uFogDensity: { value: 0 },
            uFogHeightFalloff: { value: 0.05 },
            uFogBaseHeight: { value: 0 },
            uFogMaxOpacity: { value: 1 },
            uSunDirWorld: { value: new Vector3(0, 1, 0) },
            uSunColor: { value: new Color() },
            uSunScattering: { value: 0 },
        });

        this._taaMaterial = this._material(TAAFrag, {
            ...c,
            tCurrent: { value: null },
            tHistory: { value: null },
            uHistoryValid: { value: 0 },
            uFeedbackMin: { value: 0.8 },
            uFeedbackMax: { value: 0.93 },
        });

        this._motionBlurMaterial = this._material(MotionBlurFrag, {
            ...c,
            tColor: { value: null },
            uIntensity: { value: 0.5 },
            uMaxBlur: { value: 32 },
        });

        this._bloomDownMaterial = this._material(bloomDownFrag, {
            tInput: { value: null },
            uTexel: { value: new Vector2() },
            uFirst: { value: 1 },
            uThreshold: { value: 0 },
            uKnee: { value: 0.5 },
        });

        this._bloomUpMaterial = this._material(bloomUpFrag, {
            tLow: { value: null },
            tHigh: { value: null },
            uTexel: { value: new Vector2() },
            uScatter: { value: 0.7 },
        });

        this._finalMaterial = this._material(
            FinalFrag,
            {
                tColor: { value: null },
                tBloom: { value: black },
                tDepth: { value: null },
                uTexel: { value: new Vector2() },
                uAspect: { value: 1 },
                uFrame: c.uFrame,
                uBloomIntensity: { value: 0 },
                uBloomAdditive: { value: 0 },
                uExposure: { value: 1 },
                uToe: { value: 0 },
                uWhiteBalance: { value: this._whiteBalance },
                uContrast: { value: 1 },
                uSaturation: { value: 1 },
                uVignette: { value: 0 },
                uGrain: { value: 0 },
                uChromaticAberration: { value: 0 },
                uSharpness: { value: 0 },
            },
            true
        );

        // motion mask (skinned meshes): stores 1 - depth (0 = none)
        this._maskMaterial = new MeshDepthMaterial({ depthPacking: BasicDepthPacking });

        this._quadScene = new Scene();
        this._quadScene.matrixWorldAutoUpdate = false;

        this._quad = new Mesh(Triangle, this._finalMaterial);
        this._quad.frustumCulled = false;
        this._quad.matrixAutoUpdate = false;
        this._quadScene.add(this._quad);

        this._quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this._quadCamera.matrixWorldAutoUpdate = false;
    }

    // ------------------------------------------------------------------
    // Targets
    // ------------------------------------------------------------------

    _ensureTargets(w, h) {
        let t = this._targets;
        const msaa = this.tier.msaa;

        if (t && (t.w !== w || t.h !== h || t.msaa !== msaa)) {
            this._disposeTargets();
            t = null;
        }

        if (t == null) {
            t = this._targets = { w, h, msaa, map: {}, bloom: null };

            t.scene = createTarget(w, h, { depth: true, depthTexture: true, samples: msaa });

            this._historyValid = false;
        }

        return t;
    }

    // lazily created so lower tiers never allocate what they do not use
    _get(name, scale = 1, opts = {}) {
        const t = this._targets;
        let rt = t.map[name];

        if (rt == null) {
            rt = createTarget(
                Math.max(1, Math.floor(t.w * scale)),
                Math.max(1, Math.floor(t.h * scale)),
                opts
            );
            t.map[name] = rt;
        }

        return rt;
    }

    _bloomChain() {
        const t = this._targets;

        if (t.bloom == null) {
            const down = [];
            const up = [];

            let w = Math.max(1, Math.floor(t.w / 2));
            let h = Math.max(1, Math.floor(t.h / 2));

            for (let i = 0; i < 6 && Math.min(w, h) >= 4; i++) {
                down.push(createTarget(w, h));
                up.push(createTarget(w, h));
                w = Math.max(1, Math.floor(w / 2));
                h = Math.max(1, Math.floor(h / 2));
            }

            t.bloom = { down, up };
        }

        return t.bloom;
    }

    _disposeTargets() {
        const t = this._targets;

        if (t == null) return;

        t.scene.depthTexture?.dispose();
        t.scene.dispose();

        for (const key in t.map) t.map[key].dispose();

        if (t.bloom) {
            t.bloom.down.forEach((rt) => rt.dispose());
            t.bloom.up.forEach((rt) => rt.dispose());
        }

        this._targets = null;
        this._historyValid = false;
    }

    _ensureAux(w, h) {
        let aux = this._aux;

        if (aux && (aux.width !== w || aux.height !== h)) {
            aux.depthTexture?.dispose();
            aux.dispose();
            aux = null;
        }

        if (aux == null) {
            aux = this._aux = createTarget(w, h, { depth: true, depthTexture: true, samples: 4 });
        }

        return aux;
    }

    // ------------------------------------------------------------------
    // Frame
    // ------------------------------------------------------------------

    _pass(material, target) {
        this._quad.material = material;
        Renderer.setRenderTarget(target);
        Renderer.render(this._quadScene, this._quadCamera);
    }

    _renderMain(scene, camera, output, w, h) {
        const r = Renderer;
        const o = this.options;
        const tier = this.tier;
        const c = this._common;

        const t = this._ensureTargets(w, h);

        const sunActive = Shared.sunIntensity.value > 0;

        const useTAA = tier.taa && o.taa.enabled;
        const useMotionBlur = tier.motionBlur && o.motionBlur.enabled && o.motionBlur.intensity > 0;
        const useAO = tier.ao && o.ao.enabled && o.ao.intensity > 0;
        const useContact =
            tier.contactShadows && o.ao.contactShadows && sunActive && o.ao.contactShadowStrength > 0;
        const useAtmosphere = tier.atmosphere && o.atmosphere.enabled && o.atmosphere.density > 0;
        const useBloom = tier.bloom && o.bloom.enabled && o.bloom.intensity > 0;
        const useMask = useTAA || useMotionBlur;

        // ---- camera state, cut detection

        camera.updateMatrixWorld();

        this._camPos.setFromMatrixPosition(camera.matrixWorld);

        if (camera !== this._lastCamera || this._camPos.distanceTo(this._prevCamPos) > o.cutDistance) {
            this._historyValid = false;
        }

        this._viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

        if (!this._historyValid) {
            this._prevViewProj.copy(this._viewProj);
        }

        c.uCurViewProj.value.copy(this._viewProj);
        c.uPrevViewProj.value.copy(this._prevViewProj);
        c.uViewInv.value.copy(camera.matrixWorld);
        c.uResolution.value.set(w, h);
        c.uFrame.value = this._frame;

        // ---- HDR scene (jittered for TAA)

        const jittered = useTAA && this._applyJitter(camera, w, h);

        c.uProjInv.value.copy(camera.projectionMatrixInverse);
        this._aoMaterial.uniforms.uProj.value.copy(camera.projectionMatrix);

        this._renderScene(scene, camera, t.scene);

        if (useMask) {
            const mask = this._renderMask(scene, camera);
            c.tMask.value = mask.texture;
            c.uHasMask.value = 1;
        } else {
            c.tMask.value = this._black;
            c.uHasMask.value = 0;
        }

        if (jittered) this._removeJitter(camera);

        c.tDepth.value = t.scene.depthTexture;

        let color = t.scene.texture;

        // ---- ambient occlusion + contact shadows

        if (useAO || useContact) {
            this._renderAO(camera, useAO, useContact);
        }

        // ---- compose AO / atmosphere

        if (useAO || useContact || useAtmosphere) {
            const lit = this._get("lit");
            this._compose(camera, t.scene.texture, useAO || useContact, useContact, useAtmosphere, sunActive);
            this._pass(this._composeMaterial, lit);
            color = lit.texture;
        }

        // ---- temporal anti-aliasing

        if (useTAA) {
            const read = this._get(`history${this._historyIndex}`);
            const write = this._get(`history${1 - this._historyIndex}`);
            const u = this._taaMaterial.uniforms;

            u.tCurrent.value = color;
            u.tHistory.value = read.texture;
            u.uHistoryValid.value = this._historyValid ? 1 : 0;

            this._pass(this._taaMaterial, write);

            this._historyIndex = 1 - this._historyIndex;
            this._historyValid = true;
            color = write.texture;
        } else {
            this._historyValid = false;
        }

        // ---- motion blur

        if (useMotionBlur) {
            const mb = this._get("motionBlur");
            const u = this._motionBlurMaterial.uniforms;

            setDefine(this._motionBlurMaterial, "MB_SAMPLES", tier.motionBlurSamples);

            u.tColor.value = color;
            u.uIntensity.value = o.motionBlur.intensity;
            u.uMaxBlur.value = o.motionBlur.maxBlur * (w / 1920);

            this._pass(this._motionBlurMaterial, mb);
            color = mb.texture;
        }

        // ---- bloom

        const bloom = useBloom ? this._renderBloom(color, w, h) : this._black;

        // ---- final composite + overlay

        this._renderFinal(color, bloom, t.scene.depthTexture, w, h, output, {
            sharpness: useTAA ? o.taa.sharpness : 0,
            bloom: useBloom,
        });

        this._renderOverlay(scene, camera, output);

        this._prevViewProj.copy(this._viewProj);
        this._prevCamPos.copy(this._camPos);
        this._lastCamera = camera;
        this._frame++;
    }

    _renderSingle(scene, camera, output, w, h) {
        const aux = this._ensureAux(w, h);

        camera.updateMatrixWorld();

        this._renderScene(scene, camera, aux);

        this._renderFinal(aux.texture, this._black, aux.depthTexture, w, h, output, {
            sharpness: 0,
            bloom: false,
        });

        this._renderOverlay(scene, camera, output);
    }

    _renderScene(scene, camera, target) {
        const r = Renderer;
        const prevLayers = camera.layers.mask;

        // overlay objects are drawn after post processing
        camera.layers.disable(CAMERA_LAYERS.OVERLAY);

        r.setRenderTarget(target);
        r.clear(true, true, false);
        r.render(scene, camera);

        camera.layers.mask = prevLayers;
    }

    _sceneLights(scene) {
        const cache = this._lightCache;

        // 2 extra renders a frame: refreshed about every second at 60 fps
        if (cache.scene !== scene || ++cache.uses > 120) {
            cache.scene = scene;
            cache.uses = 0;
            cache.lights.length = 0;
            scene.traverse((o) => {
                if (o.isLight) cache.lights.push(o);
            });
        }

        return cache.lights;
    }

    // Extra scene renders (mask, overlay) must not redo the world matrix
    // update or the shadow maps, and must not draw the background.
    //
    // They must also collect exactly the lights the main render did. three.js
    // keys its lights state by scene, so a pass whose camera layers drop a
    // light changes that state, and every lit material then rebuilds its
    // program parameters on the next main render: about +10 us per draw call,
    // which doubled the frame time in dense scenes.
    _beginExtraRender(scene, camera, layerMask) {
        const sm = Renderer.shadowMap;

        const state = {
            layers: camera.layers.mask,
            sceneAuto: scene.matrixWorldAutoUpdate,
            cameraAuto: camera.matrixWorldAutoUpdate,
            background: scene.background,
            shadowAuto: sm.autoUpdate,
            shadowNeeds: sm.needsUpdate,
        };

        // layers the main render used (_renderScene drops OVERLAY)
        const mainMask = camera.layers.mask & ~(1 << CAMERA_LAYERS.OVERLAY);
        const lights = this._sceneLights(scene);
        const masks = this._lightCache.masks;

        masks.length = lights.length;

        for (let i = 0; i < lights.length; i++) {
            const l = lights[i].layers;
            masks[i] = l.mask;
            l.mask = (l.mask & mainMask) !== 0 ? l.mask | layerMask : l.mask & ~layerMask;
        }

        camera.layers.mask = layerMask;
        scene.matrixWorldAutoUpdate = false;
        camera.matrixWorldAutoUpdate = false;
        scene.background = null;
        sm.autoUpdate = false;
        sm.needsUpdate = false;

        return state;
    }

    _endExtraRender(scene, camera, state) {
        const sm = Renderer.shadowMap;

        camera.layers.mask = state.layers;
        scene.matrixWorldAutoUpdate = state.sceneAuto;
        camera.matrixWorldAutoUpdate = state.cameraAuto;
        scene.background = state.background;
        sm.autoUpdate = state.shadowAuto;
        sm.needsUpdate = state.shadowNeeds;

        const lights = this._lightCache.lights;
        const masks = this._lightCache.masks;

        for (let i = 0; i < lights.length; i++) lights[i].layers.mask = masks[i];
    }

    // Pixels whose motion camera reprojection does not describe: skinned
    // meshes (avatars, characters). The DYNAMIC layer is not enough on its
    // own: it also holds every model with real-time shadows, static or not.
    _renderMask(scene, camera) {
        const r = Renderer;
        const mask = this._get("mask", 0.5, { depth: true });

        const state = this._beginExtraRender(scene, camera, 1 << CAMERA_LAYERS.DYNAMIC);
        const prevOverride = scene.overrideMaterial;
        const renderBufferDirect = r.renderBufferDirect;

        scene.overrideMaterial = this._maskMaterial;

        r.renderBufferDirect = function (cam, s, geometry, material, object, group) {
            if (object.isSkinnedMesh !== true) return;
            renderBufferDirect.call(this, cam, s, geometry, material, object, group);
        };

        r.getClearColor(this._clearColor);
        const clearAlpha = r.getClearAlpha();

        r.setClearColor(0x000000, 0);
        r.setRenderTarget(mask);
        r.clear(true, true, false);

        try {
            r.render(scene, camera);
        } finally {
            r.renderBufferDirect = renderBufferDirect;
        }

        r.setClearColor(this._clearColor, clearAlpha);

        scene.overrideMaterial = prevOverride;

        this._endExtraRender(scene, camera, state);

        return mask;
    }

    _renderOverlay(scene, camera, output) {
        if (!scene.isScene) return;

        const state = this._beginExtraRender(scene, camera, 1 << CAMERA_LAYERS.OVERLAY);

        Renderer.setRenderTarget(output || null);
        Renderer.render(scene, camera);

        this._endExtraRender(scene, camera, state);
    }

    _applyJitter(camera, w, h) {
        if (!camera.isPerspectiveCamera && !camera.isOrthographicCamera) return false;

        const j = JITTER[this._frame % JITTER.length];
        const jx = (j[0] * 2) / w;
        const jy = (j[1] * 2) / h;

        this._savedProj.copy(camera.projectionMatrix);
        this._savedProjInv.copy(camera.projectionMatrixInverse);

        const e = camera.projectionMatrix.elements;

        if (camera.isPerspectiveCamera) {
            e[8] += jx;
            e[9] += jy;
        } else {
            e[12] += jx;
            e[13] += jy;
        }

        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

        return true;
    }

    _removeJitter(camera) {
        camera.projectionMatrix.copy(this._savedProj);
        camera.projectionMatrixInverse.copy(this._savedProjInv);
    }

    _renderAO(camera, useAO, useContact) {
        const o = this.options;
        const tier = this.tier;
        const ao = this._get("ao", 0.5);
        const aoBlur = this._get("aoBlur", 0.5);

        const mat = this._aoMaterial;
        const u = mat.uniforms;

        setDefine(mat, "USE_AO", useAO);
        setDefine(mat, "USE_CONTACT", useContact);
        setDefine(mat, "AO_SAMPLES", tier.aoSamples);
        setDefine(mat, "CONTACT_STEPS", tier.contactSteps);

        u.uIsOrtho.value = camera.isOrthographicCamera ? 1 : 0;
        u.uRadius.value = o.ao.radius;
        u.uIntensity.value = o.ao.intensity;
        u.uSunActive.value = useContact ? 1 : 0;
        u.uContactLength.value = o.ao.contactShadowLength;

        // direction towards the sun, in view space
        u.uSunDirView.value
            .copy(Shared.sunDirection.value)
            .negate()
            .transformDirection(camera.matrixWorldInverse);

        this._pass(mat, ao);

        const blur = this._aoBlurMaterial.uniforms;

        blur.tAO.value = ao.texture;
        blur.uDirection.value.set(1 / ao.width, 0);
        this._pass(this._aoBlurMaterial, aoBlur);

        blur.tAO.value = aoBlur.texture;
        blur.uDirection.value.set(0, 1 / ao.height);
        this._pass(this._aoBlurMaterial, ao);
    }

    _compose(camera, sceneTexture, useAO, useContact, useAtmosphere, sunActive) {
        const o = this.options;
        const mat = this._composeMaterial;
        const u = mat.uniforms;

        setDefine(mat, "USE_AO", useAO);
        setDefine(mat, "USE_ATMOSPHERE", useAtmosphere);

        u.tScene.value = sceneTexture;
        u.tAO.value = useAO ? this._targets.map.ao.texture : this._black;
        u.uAOIntensity.value = 1;
        u.uContactStrength.value = useContact ? o.ao.contactShadowStrength : 0;

        if (useAtmosphere) {
            const a = o.atmosphere;

            u.uCamPos.value.copy(this._camPos);

            if (a.color) {
                u.uFogColor.value.set(a.color);
            } else {
                u.uFogColor.value.copy(Shared.fogFadeColor.value);
            }

            u.uFogDensity.value = a.density;
            u.uFogHeightFalloff.value = a.heightFalloff;
            u.uFogBaseHeight.value = a.baseHeight;
            u.uFogMaxOpacity.value = a.maxOpacity;
            u.uSunScattering.value = sunActive ? a.sunScattering : 0;
            u.uSunDirWorld.value.copy(Shared.sunDirection.value).negate().normalize();
            u.uSunColor.value.copy(SUN_TINT).multiplyScalar(Shared.sunIntensity.value);
        }
    }

    _renderBloom(input, w, h) {
        const o = this.options;
        const { down, up } = this._bloomChain();

        if (down.length === 0) return this._black;

        const d = this._bloomDownMaterial.uniforms;

        d.uThreshold.value = o.bloom.threshold;
        d.uKnee.value = Math.max(o.bloom.knee, 1e-3);

        d.tInput.value = input;
        d.uTexel.value.set(1 / w, 1 / h);
        d.uFirst.value = 1;
        this._pass(this._bloomDownMaterial, down[0]);

        d.uFirst.value = 0;

        for (let i = 1; i < down.length; i++) {
            d.tInput.value = down[i - 1].texture;
            d.uTexel.value.set(1 / down[i - 1].width, 1 / down[i - 1].height);
            this._pass(this._bloomDownMaterial, down[i]);
        }

        const u = this._bloomUpMaterial.uniforms;
        u.uScatter.value = Math.min(Math.max(o.bloom.scatter, 0), 1);

        let low = down[down.length - 1];

        for (let i = down.length - 2; i >= 0; i--) {
            u.tLow.value = low.texture;
            u.tHigh.value = down[i].texture;
            u.uTexel.value.set(1 / low.width, 1 / low.height);
            this._pass(this._bloomUpMaterial, up[i]);
            low = up[i];
        }

        return low.texture;
    }

    _renderFinal(color, bloom, depth, w, h, output, opts) {
        const o = this.options;
        const g = o.grading;
        const mat = this._finalMaterial;
        const u = mat.uniforms;

        setDefine(mat, "TONE_MAPPING", TONE_MAPPING[o.toneMapping] ?? TONE_MAPPING.agx);
        setDefine(mat, "AGX_PUNCHY", o.agxLook === "punchy");
        setDefine(mat, "USE_BLOOM", opts.bloom);

        u.tColor.value = color;
        u.tBloom.value = bloom;
        u.tDepth.value = depth;
        u.uTexel.value.set(1 / w, 1 / h);
        u.uAspect.value = w / h;

        u.uBloomIntensity.value = o.bloom.intensity;
        u.uBloomAdditive.value = o.bloom.threshold > 0 ? 1 : 0;
        u.uExposure.value = o.exposure;
        u.uToe.value = o.toe;
        u.uContrast.value = g.contrast;
        u.uSaturation.value = g.saturation;
        u.uVignette.value = g.vignette;
        u.uGrain.value = g.grain;
        u.uChromaticAberration.value = g.chromaticAberration;
        u.uSharpness.value = opts.sharpness;

        // simple white balance: warm/cool along blue-orange, tint along green-magenta,
        // normalised so luminance is preserved
        const temperature = Math.min(Math.max(g.temperature, -1), 1);
        const tint = Math.min(Math.max(g.tint, -1), 1);
        const wb = this._whiteBalance.set(1 + 0.12 * temperature, 1 + 0.06 * tint, 1 - 0.12 * temperature);
        wb.divideScalar(0.2126 * wb.x + 0.7152 * wb.y + 0.0722 * wb.z);

        this._pass(mat, output || null);
    }

    _trackPerformance() {
        const p = this._perf;
        const now = performance.now();

        if (p.last === 0) {
            // ignore the loading phase (asset streaming, shader compiles)
            p.cooldownUntil = now + 15000;
        }

        const dt = p.last ? now - p.last : 0;
        p.last = now;

        // hidden tab, breakpoint or a long hitch: not representative
        if (dt <= 0 || dt > 250) return;

        p.ema = p.ema ? p.ema * 0.95 + dt * 0.05 : dt;

        const o = this.options;

        if (o.quality !== "auto" || !o.adaptiveQuality) return;

        // A step down is kept only if it bought frame time. When the scene
        // itself is the bottleneck (draw calls, game logic, assets streaming
        // in) lower post quality just looks worse at the same frame rate.
        const trial = p.trial;

        if (trial && now >= trial.checkAt) {
            p.trial = null;

            if (p.ema > trial.ema * 0.9) {
                this._setTier(trial.from);

                console.info(
                    `[render] lowering quality did not help (${Math.round(1000 / trial.ema)} -> ` +
                        `${Math.round(1000 / p.ema)} fps): back to "${this.tierName}"`
                );

                p.slowTime = 0;
                p.fastTime = 0;
                p.cooldownUntil = now + 60000;
                return;
            }
        }

        if (now < p.cooldownUntil) return;

        const budget = 1000 / Math.max(1, o.minFps);
        const index = TIER_ORDER.indexOf(this.tierName);
        const baseIndex = TIER_ORDER.indexOf(this._baseTier);

        p.slowTime = p.ema > budget ? p.slowTime + dt : Math.max(0, p.slowTime - dt);

        // inside the budget: room to climb back (never above the starting tier)
        p.fastTime = p.ema < budget * 0.75 && now >= p.upBlockedUntil ? p.fastTime + dt : 0;

        if (p.slowTime > 6000 && index >= 0 && index < TIER_ORDER.length - 1) {
            const from = this.tierName;

            // too slow right after a step up: that tier is too heavy here
            if (now - p.raisedAt < 15000) p.upBlockedUntil = now + 120000;

            this._setTier(TIER_ORDER[index + 1]);

            console.info(`[render] sustained ${Math.round(1000 / p.ema)} fps: quality lowered to "${this.tierName}"`);

            p.trial = { from, ema: p.ema, checkAt: now + 3000 };
            p.slowTime = 0;
            p.fastTime = 0;
            p.cooldownUntil = now + 5000;
        } else if (p.fastTime > 10000 && index > baseIndex && baseIndex >= 0) {
            this._setTier(TIER_ORDER[index - 1]);

            console.info(`[render] sustained ${Math.round(1000 / p.ema)} fps: quality raised to "${this.tierName}"`);

            p.raisedAt = now;
            p.slowTime = 0;
            p.fastTime = 0;
            p.cooldownUntil = now + 5000;
        }
    }
}

export default new CinematicPipeline();
