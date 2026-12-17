/**
 * The "not yours yet" look for the avatar picker's preview: an ice-blue
 * hologram with a glowing outline, scan lines drifting upwards and a faint
 * flicker. Works on animated (skinned, morphing) avatars.
 *
 * Only ever put on the picker's own preview model: every preview is a fresh
 * copy of the model, so the real avatars are never touched. The original
 * materials are kept and put back by `clear`.
 */

import { AdditiveBlending, Color, ShaderMaterial, type Material, type Mesh, type Object3D } from "three";

const VERTEX = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

varying vec3 vViewNormal;
varying vec3 vViewDir;
varying float vWorldY;

void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>

  vViewNormal = normalize(transformedNormal);
  vViewDir = normalize(-mvPosition.xyz);
  vWorldY = (modelMatrix * vec4(transformed, 1.0)).y;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uStrength;

varying vec3 vViewNormal;
varying vec3 vViewDir;
varying float vWorldY;

void main() {
  float facing = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
  float rim = pow(1.0 - facing, 2.2);

  // Fine scan lines plus a broad band sweeping up the body.
  float lines = 0.55 + 0.45 * step(0.5, fract(vWorldY * 38.0 - uTime * 1.5));
  float band = smoothstep(0.0, 0.25, 0.25 - abs(fract(vWorldY * 0.35 - uTime * 0.25) - 0.5));
  float flicker = 0.92 + 0.08 * sin(uTime * 23.0) * sin(uTime * 7.3);

  float alpha = (0.1 + rim * 0.85) * lines + band * 0.35;
  vec3 color = uColor * (0.6 + rim * 1.2) + vec3(band * 0.25);
  gl_FragColor = vec4(color, alpha * flicker * uStrength);
}
`;

type Kept = Material | Material[];

export class AvatarHologram {
  private readonly material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uColor: { value: new Color(0.55, 0.85, 1.0) },
      uTime: { value: 0 },
      uStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  private readonly originals = new Map<Mesh, Kept>();
  private model: Object3D | null = null;

  /** Whether a model is shown as a hologram right now. */
  get active(): boolean {
    return this.model != null;
  }

  /** Show `model` as a hologram (fading in), putting any previous one back. */
  apply(model: Object3D): void {
    if (this.model === model) return;
    this.clear();
    this.model = model;
    this.material.uniforms.uStrength.value = 0;
    model.traverse((child) => {
      const mesh = child as Mesh;
      if (!mesh.isMesh) return;
      this.originals.set(mesh, mesh.material);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => this.material) : this.material;
    });
  }

  /** Give the model its own materials back. */
  clear(): void {
    for (const [mesh, material] of this.originals) mesh.material = material;
    this.originals.clear();
    this.model = null;
  }

  update(dt: number): void {
    const uniforms = this.material.uniforms;
    uniforms.uTime.value += dt;
    uniforms.uStrength.value = Math.min(1, uniforms.uStrength.value + dt * 3);
  }

  dispose(): void {
    this.clear();
    this.material.dispose();
  }
}
