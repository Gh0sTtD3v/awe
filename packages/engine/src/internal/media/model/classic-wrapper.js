import {
  Object3D,
  AnimationMixer,
  LoopOnce,
  LoopPingPong,
  LoopRepeat,
  DoubleSide,
  Sphere,
  Vector3,
} from "three";
import { DEBUG_PHYSICS, FPS_FLAGS } from "../../constants";
import emitter from "../../engine-emitter";
import { EngineEvents } from "../../engine-events";
import { disposeThreeResources } from "../../utils/dispose";
import { buildCollisionMeshFromScene } from "./build-collision-mesh";
import Scene from "../../scene";
import Camera from "../../../camera";
import Renderer from "../../renderer";

const _cullCamPos = new Vector3();

function measureCullSphere(item) {
  const { mesh, sphere } = item;

  if (mesh.isSkinnedMesh && mesh.skeleton) {
    mesh.computeBoundingSphere();
    sphere.copy(mesh.boundingSphere);
  } else {
    if (mesh.geometry.boundingSphere == null) {
      mesh.geometry.computeBoundingSphere();
    }
    sphere.copy(mesh.geometry.boundingSphere);
  }

  sphere.applyMatrix4(mesh.matrixWorld);
  // the part's own size, for the on-screen size test
  item.size = sphere.radius;
  // animated parts move a little around their measured pose
  sphere.radius += 2;
}

/** Below this on-screen size (px) every visible part counts as "small". */
const ANIM_SMALL_PIXELS = 80;
/** While all visible parts are small, animate on every Nth frame only. */
const ANIM_SMALL_EVERY = 3;

/**
 * three.js draws a transparent DoubleSide material in two passes (back faces,
 * then front faces) and sets `material.needsUpdate = true` before EACH pass,
 * so every such material re-runs getProgram() (parameters + custom program
 * cache key strings) twice per render, every frame. The XION world has ~285
 * of these (animated models) => ~20 ms CPU per frame and ~770 extra draws.
 * forceSinglePass draws them in one pass with no program refresh.
 */
export function singlePassDoubleSided(root) {
  root.traverse((child) => {
    const mats = Array.isArray(child.material)
      ? child.material
      : child.material
        ? [child.material]
        : null;
    if (mats == null) return;
    for (let i = 0; i < mats.length; i++) {
      if (mats[i].side === DoubleSide) mats[i].forceSinglePass = true;
    }
  });
}

/**
 * GLTFLoader (and the skeleton-aware clone) give every skinned primitive its
 * own Skeleton, even when they are driven by the same bones with the same
 * inverse bind matrices. three updates every Skeleton each render (bone
 * matrix loop + a float-texture upload). XION: 459 skeletons / ~97,000 bone
 * matrices / 459 texture uploads per frame collapse to 16 / ~2,200 / 16.
 * Sharing is exact: Skeleton.update() only depends on bones + boneInverses.
 */
export function shareSkeletons(root) {
  const byBones = new Map();
  root.traverse((child) => {
    if (!child.isSkinnedMesh || child.skeleton == null) return;
    const skeleton = child.skeleton;
    let key = "";
    for (let i = 0; i < skeleton.bones.length; i++) {
      key += (skeleton.bones[i] ? skeleton.bones[i].id : -1) + ",";
    }
    let candidates = byBones.get(key);
    if (candidates == null) byBones.set(key, (candidates = []));
    for (let c = 0; c < candidates.length; c++) {
      const shared = candidates[c];
      if (shared === skeleton) return;
      let same = true;
      for (let i = 0; i < skeleton.boneInverses.length && same; i++) {
        same = skeleton.boneInverses[i].equals(shared.boneInverses[i]);
      }
      if (same) {
        child.skeleton = shared;
        return;
      }
    }
    candidates.push(skeleton);
  });
}

export default class ClassicWrapper extends Object3D {
  constructor(gltf, data) {
    super();

    this.isClassic = true;

    /** @type {string|null} */
    this.__cacheKey = null;

    /**
     * @type {import("three/examples/jsm/loaders/GLTFLoader.js").GLTF}
     */
    this.gltf = gltf;

    /**
     * @type {Object}
     */
    this.opts = data;

    this._hasActiveAnimations = false;

    this.add(gltf.scene);

    if (data.position) {
      this.position.copy(data.position);
    }

    if (data.scale) {
      this.scale.copy(data.scale);
    }

    if (data.rotation) {
      this.rotation.set(data.rotation.x, data.rotation.y, data.rotation.z);
    }

    this.paused = true;

    this.actions = {};

    this.activeAnimations = data.animations ?? {};

    this._opacity = data.opacity ?? 1;

    this.animations = this.gltf.animations.slice();

    this.useTransparency = data.useTransparency ?? false;

    this.opacity = this._opacity;

    singlePassDoubleSided(this.gltf.scene);
    shareSkeletons(this.gltf.scene);

    this._distanceCullEvent = this._distanceCull.bind(this);
    emitter.on(EngineEvents.BEFORE_SCENE_RENDER, this._distanceCullEvent);
  }

  /**
   * FPS: culling for the meshes of animated models, with the main camera.
   * - distance (FPS_FLAGS.animMaxDistance, Infinity = off)
   * - on-screen size (FPS_FLAGS.animMinPixels, 0 = off)
   * - and it notes whether any part is on screen, so update() can pause the
   *   animation while none is (FPS_FLAGS.animOffscreenPause).
   * Each mesh gets a world bounding sphere measured once with its current
   * pose (skinned meshes include the bones), plus a 2 m margin for the
   * animation; moving the model measures again.
   */
  _distanceCull(scene, camera) {
    const maxDistance = FPS_FLAGS.animMaxDistance;
    const minPixels = FPS_FLAGS.animMinPixels > 0 ? FPS_FLAGS.animMinPixels : 0;
    const pause = FPS_FLAGS.animOffscreenPause === true;
    const active = maxDistance !== Infinity || minPixels > 0 || pause;

    // Only the main view decides (not envmap / reflection captures).
    if (camera == null || camera !== Camera.current) return;

    if (this._cullMeshes == null) {
      if (!active) return;

      this._cullMeshes = [];
      this.gltf.scene.traverse((child) => {
        if (child.isMesh) {
          this._cullMeshes.push({ mesh: child, sphere: new Sphere(), hidden: false });
        }
      });
      this._cullStamp = -Infinity;
    }

    const list = this._cullMeshes;

    if (!active) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].hidden) {
          list[i].mesh.visible = true;
          list[i].hidden = false;
        }
      }
      this._onScreen = true;
      this._small = false;
      this._catchUp();
      return;
    }

    if (this.parent == null) return;

    // measure the spheres once, on the first frame the flag is on. A per-frame
    // refresh (skinned computeBoundingSphere walks every vertex through its
    // bones) cost more CPU than the culling saved and caused hitches.
    if (this._cullStamp === -Infinity) {
      this._cullStamp = 0;
      for (let i = 0; i < list.length; i++) measureCullSphere(list[i]);
    }

    _cullCamPos.setFromMatrixPosition(camera.matrixWorld);

    const frustum = Camera._frustum;
    let pixelScale = 0;
    if (minPixels > 0 && camera.isPerspectiveCamera && Renderer.domElement) {
      pixelScale =
        (Renderer.domElement.height * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
    }

    let onScreen = false;
    let small = true;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const distance = item.sphere.center.distanceTo(_cullCamPos);
      const far = distance - item.sphere.radius > maxDistance;
      let px = Infinity;
      if (pixelScale > 0 && distance > item.sphere.radius) {
        px = (item.size / distance) * pixelScale;
      }
      const hide = far || px < minPixels;

      if (hide && item.mesh.visible) {
        item.mesh.visible = false;
        item.hidden = true;
      } else if (!hide && item.hidden) {
        item.mesh.visible = true;
        item.hidden = false;
      }

      if (!hide && item.mesh.visible && frustum.intersectsSphere(item.sphere)) {
        onScreen = true;
        if (px >= ANIM_SMALL_PIXELS) small = false;
      }
    }

    this._onScreen = onScreen || !pause;
    this._small = pause && onScreen && small;

    // Coming back on screen: bring the pose up to date before this render.
    if (this._onScreen) this._catchUp();
  }

  /** Applies the animation time skipped while paused or throttled. */
  _catchUp() {
    if (this._pendingDelta > 0 && this.mixer) {
      const delta = this._pendingDelta;
      this._pendingDelta = 0;
      this._skipped = 0;
      this.mixer.update(delta);
    }
  }

  set opacity(value) {
    const apply = (m) => {
      if (m._originalOpacity == null) {
        m._originalOpacity = m.opacity;
      }
      m.opacity = value * m._originalOpacity;

      // FPS: upgradeObject keeps blending only on materials that
      // need it; turn it on while faded (opacity < 1), off again when opaque.
      if (m._originalTransparent != null) {
        const needs =
          m._originalTransparent || this.useTransparency === true || m.opacity < 1;
        if (m.transparent !== needs) {
          m.transparent = needs;
          m.needsUpdate = true;
        }
      }
    };

    this.gltf.scene.traverse((child) => {
      // I'm a mesh
      if (child.material != null) {
        if (Array.isArray(child.material)) {
          for (var i = 0; i < child.material.length; i++) apply(child.material[i]);
        } else {
          apply(child.material);
        }
      }
    });

    this._opacity = value;
  }

  get opacity() {
    return this._opacity;
  }

  updateCoords(position, quaternion, scale) {
    // the culling spheres were measured where the model was
    if (
      this._cullMeshes != null &&
      !(
        this.position.equals(position) &&
        this.quaternion.equals(quaternion) &&
        this.scale.equals(scale)
      )
    ) {
      this._cullStamp = -Infinity;
    }

    this.position.copy(position);

    this.quaternion.copy(quaternion);

    this.scale.copy(scale);

    if (this.collisionMesh) {
      this.collisionMesh.position.copy(position);

      this.collisionMesh.quaternion.copy(quaternion);

      this.collisionMesh.scale.copy(scale);
    }
  }

  update(delta) {
    // FPS: off screen, the animation waits (and catches up when it comes
    // back); while every visible part is small it runs on every Nth frame.
    if (this._onScreen === false) {
      this._pendingDelta = (this._pendingDelta ?? 0) + delta;
      return;
    }
    if (this._small === true) {
      this._pendingDelta = (this._pendingDelta ?? 0) + delta;
      this._skipped = (this._skipped ?? 0) + 1;
      if (this._skipped < ANIM_SMALL_EVERY) return;
      delta = this._pendingDelta;
      this._pendingDelta = 0;
      this._skipped = 0;
      this.mixer.update(delta);
      return;
    }
    if (this._pendingDelta > 0) {
      delta += this._pendingDelta;
      this._pendingDelta = 0;
      this._skipped = 0;
    }
    this.mixer.update(delta);
  }

  stopAllAnimations = ({ fadeOut = 0.1 }) => {
    Object.keys(this.activeAnimations).forEach((key) => {
      this.stop(key, { fadeOut });
    });
  };

  play = (name, opts = {}) => {
    let i = 0;

    let exists = false;

    while (i < this.animations.length) {
      if (this.animations[i].name == name) {
        exists = true;
      }
      i++;
    }

    if (exists) {
      // INIT
      this.addEvents();

      if (this.mixer == null) {
        this.mixer = new AnimationMixer(this.gltf.scene);
      }
      // INIT

      const animation = this.animations.find(
        (anim) => anim.name.toUpperCase() == name.toUpperCase()
      );

      var action = this.mixer.existingAction(animation);

      if (action == null) {
        action = this.mixer.clipAction(animation);
      }

      if (!opts.reset && action.isRunning()) return;

      if (opts.stopAll) {
        this.stopAllAnimations(opts);
      }

      let loopMode = null;

      if (opts.callback != null) {
        if (action.__funcListener != null) {
          this.mixer.removeEventListener("loop", action.__funcListener);

          this.mixer.removeEventListener("finished", action.__funcListener);

          action.__funcListener = null;
        }

        action.__funcListener = (e) => {
          if (e.action == action) {
            if (e.type == "finished") {
              this.mixer.removeEventListener("loop", action.__funcListener);

              this.mixer.removeEventListener("finished", action.__funcListener);

              action.__funcListener = null;
            }

            opts.callback(e);
          }
        };

        this.mixer.addEventListener("loop", action.__funcListener);

        this.mixer.addEventListener("finished", action.__funcListener);
      }

      if (opts.loop != null) {
        if (opts.loop == "once") {
          loopMode = LoopOnce;
        }
        if (opts.loop == "repeat") {
          loopMode = LoopRepeat;
        }

        if (opts.loop == "pingpong") {
          loopMode = LoopPingPong;
        }
      }

      if (opts.repetitions != null) {
        action.repetitions = opts.repetitions;
      }

      action.clampWhenFinished = opts.clampWhenFinished ?? false;

      action
        .reset()
        .setEffectiveTimeScale(opts.timeScale ?? 1)
        .setEffectiveWeight(opts.weight ?? 1)
        .fadeIn(opts.fadeIn || 0)
        .setLoop(loopMode ?? LoopRepeat, opts.repetitions ?? Infinity)
        .play();

      this.activeAnimations[name] = true;
    } else {
      console.error("animation not found", name);
    }
  };

  stop = (name = null, opts = {}) => {
    if (!this.activeAnimations[name]) {
      console.error("STOP Animation not found", name);
      return;
    }

    delete this.activeAnimations[name];

    const animation = this.animations.find(
      (anim) => anim.name.toUpperCase() == name.toUpperCase()
    );

    const action = this.mixer.existingAction(animation);

    if (action == null) return;

    if (!opts.fadeOut) {
      action.stop();
    } else {
      action.fadeOut(opts.fadeOut ?? 0);
    }

    if (action.__funcListener) {
      action.__funcListener({ type: "finished", action });
    }
  };

  stopAll(removeEvents = true) {
    this.activeAnimations = {};

    this.mixer?.setTime(0);

    this.mixer?.stopAllAction();

    if (removeEvents == true) {
      this.removeEvents();
    }
  }

  setAnimationAtTime(animation, val) {
    let clipAnim = this.animations.find((anim) => anim.name == animation);

    var action = this.mixer.existingAction(clipAnim);

    if (action == null) {
      action = this.mixer.clipAction(clipAnim);
    }

    action.play();

    action.time = val;

    action._mixer?.update(0);
  }

  getAnimationData() {
    let anims = {};

    this.gltf.animations.forEach((anim) => {
      anims[anim.name] = anim;
    });

    return anims;
  }

  buildCollisionMesh() {
    const mesh = buildCollisionMeshFromScene(this.gltf.scene, this.parent);

    if (!mesh) return;

    this.collisionMesh = mesh;

    if (DEBUG_PHYSICS) {
      Scene.add(mesh);
    }

    return mesh;
  }

  addEvents() {
    if (this.updateEvent == null) {
      this.updateEvent = this.update.bind(this);

      emitter.on(EngineEvents.PRE_RENDER, this.updateEvent);
    }
  }

  removeEvents() {
    if (this.updateEvent != null) {
      emitter.off(EngineEvents.PRE_RENDER, this.updateEvent);

      this.updateEvent = null;
    }
  }

  dispose(force = false) {
    if (this._distanceCullEvent != null) {
      emitter.off(EngineEvents.BEFORE_SCENE_RENDER, this._distanceCullEvent);
      this._distanceCullEvent = null;
    }

    if (this.mixer) {
      this.mixer = null;
    }

    this.removeEvents();

    this.gltf.scene.traverse((child) => {
      if (child.dispose != null) {
        child.dispose();
      }
    });

    if (force == true) {
      disposeThreeResources(this.gltf.scene);
    }
  }
}
