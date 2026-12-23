import {
  WebGLRenderTarget,
  LinearFilter,
  SRGBColorSpace,
  FloatType,
  HalfFloatType,
  DepthFormat,
  UnsignedShortType,
  Vector3,
  Color,
} from "three";

import Renderer from "../../renderer";

import Camera from "../../../camera";

import { FBO_DEBUG, DPI, CAMERA_LAYERS } from "../../constants";

import Quad from "./quad";

import Cinematic from "./cinematic";

import emitter from "../../engine-emitter";
import { EngineEvents } from "../../engine-events";

import FBOHelper from "../../utils/globals/fbo-helper";

import Shared from "../../utils/globals/shared";

import { POST_TYPES } from "./constants";

import { incrementFrame } from "../../utils/frame-counter";

let temp = new Color();

class PostProcessing {
  constructor() {
    this.settings = {
      minFilter: LinearFilter,

      magFilter: LinearFilter,

      type: HalfFloatType,

      // stencilBuffer: true,
      stencilBuffer: false,

      colorSpace: SRGBColorSpace,

      // depthBuffer: true,

      generateMipmaps: false,
    };

    if (typeof window !== "undefined") {
      this.target = new WebGLRenderTarget(1, 1, this.settings);

      // this.target.depthTexture = new DepthTexture()

      // this.target.depthTexture.format = DepthFormat

      // this.target.depthTexture.needsUpdate = true

      this.occlusion = new WebGLRenderTarget(1, 1, this.settings);

      if (FBO_DEBUG) {
        FBOHelper.attach(this.target, "color");

        FBOHelper.attach(this.occlusion, "occlusion");
      }

      this.quad = new Quad();

      this.addEvents();

      this.oldClearColor = new Color();

      this.resize(window.innerWidth, window.innerHeight);

      this.previousLightingRenderSetting = null;
    }

    this.options = {
      enabled: false,
      type: null,
    };

    // HDR pipeline, configured by PostProcessingComponentData.cinematic
    this.cinematic = Cinematic;

    globalThis.setupLights = true;
  }

  render(scene, camera, target) {
    // keep this until we finis migration to official three
    if (Renderer.info.render.manualFrame != null) {
      // @ts-ignore
      Renderer.info.render.manualFrame++;
    }
    incrementFrame();

    // FPS: cull with the frustum of the pose actually rendered this frame
    Camera.refreshFrustumForRender(camera);

    emitter.emit(EngineEvents.BEFORE_SCENE_RENDER, scene, camera);

    let oldRenderTarget = Renderer.getRenderTarget();

    const filterEnabled =
      this.options.enabled == true &&
      this.options.value != null &&
      (this.options.value.amount != null ? this.options.value.amount > 0 : true);

    if (Cinematic.isActive()) {
      this.renderCinematic(scene, camera, target, oldRenderTarget, filterEnabled);

      return;
    }

    // overlay-layer objects render with everything else on the legacy path
    const oldLayers = camera.layers.mask;
    camera.layers.enable(CAMERA_LAYERS.OVERLAY);

    if (filterEnabled) {
      Shared.isDynamicRendering.value = 0.0;

      const type = this.options.type;

      let oldAutoClear = Renderer.autoClear;

      Renderer.getClearColor(temp);

      Renderer.autoClear = false;

      // diffuse

      Renderer.setRenderTarget(this.target);

      Renderer.clear(true, true, false);

      Renderer.render(scene, camera);

      if (type == "custom" && this.options?.value?.useOcclusion == true) {
        this.renderOcclusionTarget(scene, camera);
      }

      Renderer.sortObjects = false;

      this.quad.render(this.target, this.occlusion, this.options, target);

      Renderer.sortObjects = true;

      if (oldRenderTarget != Renderer.getRenderTarget()) {
        Renderer.setRenderTarget(oldRenderTarget);
      }

      Renderer.autoClear = oldAutoClear;
    } else {
      if (target != null) {
        Renderer.setRenderTarget(target);
      }

      // Renderer.clear();

      Renderer.render(scene, camera);

      if (target != null) {
        Renderer.setRenderTarget(oldRenderTarget);
      }
    }

    camera.layers.mask = oldLayers;
  }

  /**
   * HDR path: the cinematic pipeline renders the scene, applies AO, contact
   * shadows, atmosphere, TAA, motion blur, bloom, tone mapping and grading.
   * A legacy filter (TV, LUT, Trippy, custom), when enabled, then runs on the
   * tone mapped result. The legacy Bloom filter is skipped while the
   * cinematic bloom is on (it would bloom twice).
   */
  renderCinematic(scene, camera, target, oldRenderTarget, filterEnabled) {
    const type = this.options.type;

    const legacyFilter =
      filterEnabled &&
      !(type == POST_TYPES.BLOOM && Cinematic.options.bloom.enabled);

    const oldAutoClear = Renderer.autoClear;

    Renderer.autoClear = false;

    // only the per-frame view gets temporal effects (TAA, motion blur)
    const isMain = target == null;

    if (legacyFilter) {
      Shared.isDynamicRendering.value = 0.0;

      Cinematic.render(scene, camera, this.target, isMain);

      if (type == "custom" && this.options?.value?.useOcclusion == true) {
        this.renderOcclusionTarget(scene, camera);
      }

      Renderer.sortObjects = false;

      this.quad.render(this.target, this.occlusion, this.options, target);

      Renderer.sortObjects = true;
    } else {
      Cinematic.render(scene, camera, target, isMain);
    }

    if (oldRenderTarget != Renderer.getRenderTarget()) {
      Renderer.setRenderTarget(oldRenderTarget);
    }

    Renderer.autoClear = oldAutoClear;
  }

  renderOcclusionTarget(scene, camera) {
    // let oldRenderTarget = Renderer.getRenderTarget()

    Renderer.getClearColor(this.oldClearColor);

    Renderer.setClearColor(0x000000, 1);

    Renderer.setRenderTarget(this.occlusion);

    Renderer.clear(true, true, false);

    emitter.emit(EngineEvents.OCCLUSION, true);

    let oldAutoUpdate = scene.matrixWorldAutoUpdate;

    let oldCameraAutoUpdate = camera.matrixWorldAutoUpdate;

    scene.matrixWorldAutoUpdate = false;

    camera.matrixWorldAutoUpdate = false;

    let oldResolution = {
      x: Shared.resolution.value.x,

      y: Shared.resolution.value.y,
    };

    Shared.resize(oldResolution.x * 0.5, oldResolution.y * 0.5);

    Renderer.render(scene, camera);

    scene.matrixWorldAutoUpdate = oldAutoUpdate;

    camera.matrixWorldAutoUpdate = oldCameraAutoUpdate;

    emitter.emit(EngineEvents.OCCLUSION, false);

    Renderer.setClearColor(this.oldClearColor, 1);

    Shared.resize(oldResolution.x, oldResolution.y);
  }

  resize(w, h, forceDPI = null) {
    this.width = w;

    this.height = h;

    const calcDPI = forceDPI == null ? DPI : forceDPI;

    this.target.setSize(Math.floor(w * calcDPI), Math.floor(h * calcDPI));

    this.occlusion.setSize(
      Math.floor(w * calcDPI * 0.5),
      Math.floor(h * calcDPI * 0.5)
    );

    // console.log( this.quad )

    this.quad.resize(w * 0.5, h * 0.5, calcDPI);
  }

  addEvents() {
    emitter.on(EngineEvents.RESIZE, this.resize.bind(this));
  }
}

export default new PostProcessing();
