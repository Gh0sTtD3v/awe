/**
 * Smoke bomb: a one-shot burst of smoke around a player whose avatar changes.
 * Puffs blow outwards and up from the body, swell, and thin away; the new
 * model appears inside it (the engine keeps it unseen until it is posed).
 * Everything moves in the shader; the CPU only ticks the age.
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

const PUFF_COUNT = 64;
/** Seconds from the pop to the last wisp. */
const DURATION_S = 1.8;

const VERT = /* glsl */ `
  attribute vec4 aSeed;   // angle, outward reach, height share, size
  attribute vec2 aTiming; // start delay share, spin
  uniform float uAge;     // 0..1 over the whole effect
  uniform float uScale;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;

  void main() {
    float life = clamp((uAge - aTiming.x) / (1.0 - aTiming.x), 0.0, 1.0);
    // Fast pop outwards, then drift.
    float burst = 1.0 - pow(1.0 - life, 3.0);
    float reach = aSeed.y * burst * uScale;
    // Bursts out all over the body at once, then billows up a little.
    vec3 center = vec3(
      cos(aSeed.x) * reach,
      (0.1 + aSeed.z * 1.6 + life * 0.35) * uScale,
      sin(aSeed.x) * reach
    );

    vec4 mv = modelViewMatrix * vec4(center, 1.0);
    float size = aSeed.w * uScale * (0.6 + 1.0 * burst);
    float spin = aSeed.x * 2.0 + aTiming.y * life;
    vec2 corner = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy;
    mv.xy += corner * size;

    gl_Position = projectionMatrix * mv;
    vUv = uv;
    vLife = life;
    vSeed = aSeed.x;
  }
`;

const FRAG = /* glsl */ `
  uniform float uAge;
  uniform vec3 uColor;
  uniform vec3 uShade;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;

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

  void main() {
    if (vLife <= 0.0) discard;
    float d = length(vUv - 0.5) * 2.0;
    float puff = smoothstep(1.0, 0.0, d);
    float n = noise(vUv * 4.0 + vSeed * 5.0 + uAge * 1.5) * 0.6
            + noise(vUv * 9.0 - vSeed * 3.0) * 0.4;
    // Thick at the pop, thinning away.
    float fade = smoothstep(0.0, 0.06, vLife) * (1.0 - smoothstep(0.35, 1.0, vLife));
    float alpha = puff * puff * (0.45 + 0.75 * n) * fade * 0.9;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(mix(uShade, uColor, n), alpha);
  }
`;

export class SmokeBomb {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private age = 0;

  /**
   * @param parent Where to add it (the avatar's parent).
   * @param position Feet of the avatar, in the parent's space.
   * @param height The avatar's height (m), to size the cloud.
   */
  constructor(parent: Object3D, position: { x: number; y: number; z: number }, height = 1.8) {
    const plane = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute("position", plane.getAttribute("position"));
    geometry.setAttribute("uv", plane.getAttribute("uv"));

    const seeds = new Float32Array(PUFF_COUNT * 4);
    const timing = new Float32Array(PUFF_COUNT * 2);
    for (let i = 0; i < PUFF_COUNT; i++) {
      const low = i % 3 === 0;
      seeds[i * 4] = Math.random() * Math.PI * 2;
      seeds[i * 4 + 1] = low ? 0.8 + Math.random() * 0.6 : 0.3 + Math.random() * 0.6;
      // A third rolls along the ground; the rest cover the body, head to feet.
      seeds[i * 4 + 2] = low ? Math.random() * 0.1 : Math.random();
      seeds[i * 4 + 3] = 0.55 + Math.random() * 0.5;
      timing[i * 2] = Math.random() * 0.08;
      timing[i * 2 + 1] = (Math.random() - 0.5) * 2;
    }
    geometry.setAttribute("aSeed", new InstancedBufferAttribute(seeds, 4));
    geometry.setAttribute("aTiming", new InstancedBufferAttribute(timing, 2));
    geometry.instanceCount = PUFF_COUNT;

    const material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uAge: { value: 0 },
        uScale: { value: Math.max(1, height) / 1.8 },
        uColor: { value: new Color(0xeef0f6) },
        uShade: { value: new Color(0x80869c) },
      },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });

    this.mesh = new Mesh(geometry, material);
    this.mesh.name = "smoke-bomb";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.position.set(position.x, position.y, position.z);
    parent.add(this.mesh);
    plane.dispose();
  }

  /** Advance one frame. Returns false once it has blown away (then dispose it). */
  update(dt: number): boolean {
    this.age += dt;
    this.mesh.material.uniforms.uAge.value = Math.min(1, this.age / DURATION_S);
    return this.age < DURATION_S;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
