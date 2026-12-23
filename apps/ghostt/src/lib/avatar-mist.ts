/**
 * Swirling smoke around the avatar picker's preview: soft camera-facing puffs
 * that rise and drift in a column around the player, with a low layer that
 * hugs the ground. Everything moves in the shader; the CPU only ticks a clock
 * and eases the opacity.
 */

import {
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  type Object3D,
} from "three";

const PUFF_COUNT = 72;
/** Share of the puffs that stay low, as ground mist. */
const LOW_SHARE = 0.4;
/** Seconds to fade in and out. */
const FADE_IN_S = 0.6;
const FADE_OUT_S = 0.45;
/** Density at rest, and while a model is loading (thicker, to hide the swap). */
const DENSITY_IDLE = 0.6;
const DENSITY_LOADING = 1;
/** How fast the density follows its target, per second. */
const DENSITY_RATE = 2.5;

const VERT = /* glsl */ `
  attribute vec4 aSeed;   // start angle, radius share, life phase, puff size
  attribute vec2 aMotion; // life speed, height share
  uniform float uTime;
  uniform float uHeight;
  uniform float uRadius;
  uniform float uScale;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;
  varying float vCover;

  void main() {
    float life = fract(aSeed.z + uTime * aMotion.x);
    float angle = aSeed.x + uTime * (0.25 + aMotion.x * 2.0) + life * 1.8;
    float radius = uRadius * aSeed.y * (0.7 + 0.6 * life);
    vec3 center = vec3(cos(angle) * radius, life * uHeight * aMotion.y, sin(angle) * radius);

    vec4 mv = modelViewMatrix * vec4(center, 1.0);

    // How much this puff sits between the camera and the avatar's body:
    // nearer than the column's axis, and above the ground mist.
    vec4 axis = modelViewMatrix * vec4(0.0, center.y, 0.0, 1.0);
    float front = clamp((mv.z - axis.z) / max(uRadius, 0.001), 0.0, 1.0);
    vCover = front * smoothstep(0.12, 0.3, center.y / max(uHeight, 0.001));
    float size = aSeed.w * uScale * (0.55 + 0.9 * life);
    float spin = aSeed.x * 3.0 + uTime * 0.15;
    vec2 corner = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy;
    mv.xy += corner * size;

    gl_Position = projectionMatrix * mv;
    vUv = uv;
    vLife = life;
    vSeed = aSeed.x;
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDensity;
  uniform vec3 uColor;
  uniform vec3 uShade;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;
  varying float vCover;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p *= 2.1;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float puff = smoothstep(1.0, 0.0, d);
    float n = fbm(vUv * 3.0 + vSeed * 7.0 + uTime * 0.12);
    float lifeFade = smoothstep(0.0, 0.18, vLife) * smoothstep(1.0, 0.5, vLife);
    float alpha = puff * puff * (0.35 + 0.8 * n) * lifeFade * uOpacity * uDensity;
    // Thin in front of the body, so the smoke wraps the avatar instead of
    // covering it (worst on narrow portrait screens).
    alpha *= 1.0 - 0.8 * vCover;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(mix(uShade, uColor, n), alpha);
  }
`;

export class AvatarMist {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private time = 0;
  private opacity = 0;
  private opacityTarget = 1;
  private density = DENSITY_LOADING;
  private densityTarget = DENSITY_IDLE;

  /**
   * @param height Column height (m), about the avatar's height.
   * @param radius How far from the centre the puffs swirl (m).
   */
  constructor(height = 2.1, radius = 0.85) {
    const plane = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute("position", plane.getAttribute("position"));
    geometry.setAttribute("uv", plane.getAttribute("uv"));

    const seeds = new Float32Array(PUFF_COUNT * 4);
    const motion = new Float32Array(PUFF_COUNT * 2);
    for (let i = 0; i < PUFF_COUNT; i++) {
      const low = i < PUFF_COUNT * LOW_SHARE;
      seeds[i * 4] = Math.random() * Math.PI * 2;
      seeds[i * 4 + 1] = low ? 0.8 + Math.random() * 0.6 : 0.45 + Math.random() * 0.6;
      seeds[i * 4 + 2] = Math.random();
      seeds[i * 4 + 3] = low ? 0.7 + Math.random() * 0.5 : 0.45 + Math.random() * 0.45;
      motion[i * 2] = 0.06 + Math.random() * 0.08;
      motion[i * 2 + 1] = low ? 0.12 + Math.random() * 0.15 : 0.6 + Math.random() * 0.5;
    }
    geometry.setAttribute("aSeed", new InstancedBufferAttribute(seeds, 4));
    geometry.setAttribute("aMotion", new InstancedBufferAttribute(motion, 2));
    geometry.instanceCount = PUFF_COUNT;

    const material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uHeight: { value: height },
        uRadius: { value: radius },
        uScale: { value: 1 },
        uOpacity: { value: 0 },
        uDensity: { value: this.density },
        uColor: { value: new Color(0xe9ecf4) },
        uShade: { value: new Color(0x7d8299) },
      },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });

    this.mesh = new Mesh(geometry, material);
    this.mesh.name = "avatar-picker-mist";
    this.mesh.frustumCulled = false;
    // Drawn after the avatar so it wraps around it.
    this.mesh.renderOrder = 10;
    plane.dispose();
  }

  /** Add to `parent` at `position` (in the parent's space). */
  place(parent: Object3D, position: { x: number; y: number; z: number }): void {
    parent.add(this.mesh);
    this.mesh.position.set(position.x, position.y, position.z);
  }

  /** Fit the column to an avatar `height` metres tall. */
  fit(height: number): void {
    const u = this.mesh.material.uniforms;
    const h = Math.max(1, height);
    // Tops out around the shoulders; the puffs grow as they rise.
    u.uHeight.value = h * 0.8;
    u.uRadius.value = Math.max(0.6, h * 0.4);
    u.uScale.value = h / 2.1;
  }

  /** Thicker while a model loads, so the swap happens inside the cloud. */
  setLoading(loading: boolean): void {
    this.densityTarget = loading ? DENSITY_LOADING : DENSITY_IDLE;
  }

  /** Start fading out; {@link update} returns false once it's gone. */
  fadeOut(): void {
    this.opacityTarget = 0;
  }

  /** Advance one frame. Returns false when fully faded out (then dispose it). */
  update(dt: number): boolean {
    this.time += dt;
    if (this.opacity < this.opacityTarget) {
      this.opacity = Math.min(this.opacityTarget, this.opacity + dt / FADE_IN_S);
    } else if (this.opacity > this.opacityTarget) {
      this.opacity = Math.max(this.opacityTarget, this.opacity - dt / FADE_OUT_S);
    }
    const k = Math.min(1, dt * DENSITY_RATE);
    this.density += (this.densityTarget - this.density) * k;

    const u = this.mesh.material.uniforms;
    u.uTime.value = this.time;
    u.uOpacity.value = this.opacity;
    u.uDensity.value = this.density;
    return this.opacityTarget > 0 || this.opacity > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
