import { Box3, BufferAttribute, BufferGeometry, Mesh, Vector3 } from "three";

/**
 * @internal
 *
 * FPS: a static model arrives as one flat mesh per glTF primitive, with its
 * transform already baked into the geometry (see flattenSceneHierarchy). Each
 * of those becomes its own draw call, also in the shadow pass, and a big world
 * model can have a thousand pieces with only a handful of different looks.
 *
 * This merges pieces that look the same (same material settings and textures,
 * same vertex layout) and lie in the same area into one mesh. The area split
 * (a grid of `cellSize` model units) keeps each merged mesh small enough to be
 * culled when it is off screen or far away.
 *
 * Left alone: transparent pieces (they are sorted per piece), pieces with
 * morph targets, and anything without a position attribute.
 */

export interface MergeStaticMeshesOptions {
  /** Grid size, in model units, of the areas pieces are grouped by. */
  cellSize?: number;
  /** A group is split so no merged mesh has more vertices than this. */
  maxVertices?: number;
}

const DEFAULT_CELL_SIZE = 32;
const DEFAULT_MAX_VERTICES = 1_000_000;

const MAP_KEYS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
  "aoMap",
  "alphaMap",
  "lightMap",
  "bumpMap",
  "displacementMap",
  "specularMap",
  "envMap",
];

const SCALAR_KEYS = [
  "type",
  "roughness",
  "metalness",
  "opacity",
  "transparent",
  "alphaTest",
  "side",
  "vertexColors",
  "flatShading",
  "wireframe",
  "emissiveIntensity",
  "normalScale",
  "aoMapIntensity",
  "envMapIntensity",
  "lightMapIntensity",
  "depthWrite",
  "depthTest",
  "blending",
  "visible",
];

function valueKey(value: any): string {
  if (value == null) return "-";
  if (typeof value.getHexString === "function") return value.getHexString();
  if (value.isVector2) return `${value.x},${value.y}`;
  return String(value);
}

/** Two materials with the same key draw the same. */
export function materialKey(material: any): string {
  if (material == null) return "none";
  const parts: string[] = [];
  for (const key of SCALAR_KEYS) parts.push(valueKey(material[key]));
  parts.push(valueKey(material.color));
  parts.push(valueKey(material.emissive));
  for (const key of MAP_KEYS) parts.push(material[key]?.uuid ?? "-");
  // Custom shaders and anything with its own compile hook: only merge with
  // the very same material object.
  if (material.isShaderMaterial || Object.prototype.hasOwnProperty.call(material, "onBeforeCompile")) {
    parts.push(material.uuid);
  }
  return parts.join("|");
}

/** Two geometries with the same key can be appended to each other. */
export function layoutKey(geometry: BufferGeometry): string {
  const names = Object.keys(geometry.attributes).sort();
  const parts = names.map((name) => {
    const a: any = geometry.attributes[name];
    return `${name}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array?.constructor?.name}:${a.isInterleavedBufferAttribute ? "i" : ""}`;
  });
  parts.push(geometry.index ? "indexed" : "flat");
  return parts.join("|");
}

function mergeable(mesh: Mesh): boolean {
  const material: any = mesh.material;
  if (!mesh.isMesh || Array.isArray(material) || material == null) return false;
  if (material.transparent) return false;
  const geometry = mesh.geometry;
  if (!geometry?.attributes?.position) return false;
  if (Object.keys(geometry.morphAttributes ?? {}).length > 0) return false;
  for (const a of Object.values(geometry.attributes) as any[]) {
    if (a.isInterleavedBufferAttribute) return false;
  }
  return true;
}

const _box = new Box3();
const _center = new Vector3();

function cellKey(geometry: BufferGeometry, cellSize: number): string {
  if (geometry.boundingBox == null) geometry.computeBoundingBox();
  _box.copy(geometry.boundingBox!);
  if (_box.isEmpty()) return "empty";
  _box.getCenter(_center);
  return `${Math.floor(_center.x / cellSize)},${Math.floor(_center.y / cellSize)},${Math.floor(_center.z / cellSize)}`;
}

/** Appends geometries with the same layout into one. */
export function appendGeometries(geometries: BufferGeometry[]): BufferGeometry {
  const first = geometries[0];
  const merged = new BufferGeometry();
  let vertexCount = 0;
  for (const g of geometries) vertexCount += g.attributes.position.count;

  for (const name of Object.keys(first.attributes)) {
    const a: any = first.attributes[name];
    const Ctor = a.array.constructor;
    const array = new Ctor(vertexCount * a.itemSize);
    let offset = 0;
    for (const g of geometries) {
      const source: any = g.attributes[name];
      array.set(source.array.subarray(0, source.count * source.itemSize), offset);
      offset += source.count * source.itemSize;
    }
    merged.setAttribute(name, new BufferAttribute(array, a.itemSize, a.normalized));
  }

  if (first.index) {
    let indexCount = 0;
    for (const g of geometries) indexCount += g.index!.count;
    const index = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    let at = 0;
    let base = 0;
    for (const g of geometries) {
      const source = g.index!.array;
      const count = g.index!.count;
      for (let i = 0; i < count; i++) index[at++] = source[i] + base;
      base += g.attributes.position.count;
    }
    merged.setIndex(new BufferAttribute(index, 1));
  }

  merged.name = first.name;
  return merged;
}

/**
 * Returns the meshes to build, with pieces that look the same and share an
 * area merged. Meshes that are not merged are returned as they are, in their
 * original order; merged ones take the place of their first piece.
 */
export function mergeStaticMeshes(meshes: Mesh[], opts: MergeStaticMeshesOptions = {}): Mesh[] {
  const cellSize = opts.cellSize ?? DEFAULT_CELL_SIZE;
  const maxVertices = opts.maxVertices ?? DEFAULT_MAX_VERTICES;

  const groups = new Map<string, Mesh[]>();
  const keyOf = new Map<Mesh, string>();
  for (const mesh of meshes) {
    if (!mergeable(mesh)) continue;
    const key = `${materialKey(mesh.material)}#${layoutKey(mesh.geometry)}#${cellKey(mesh.geometry, cellSize)}`;
    keyOf.set(mesh, key);
    const list = groups.get(key);
    if (list) list.push(mesh);
    else groups.set(key, [mesh]);
  }

  // Each group, split into runs that stay under maxVertices.
  const replacement = new Map<Mesh, Mesh | null>();
  let n = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const runs: Mesh[][] = [];
    let run: Mesh[] = [];
    let runVertices = 0;
    for (const mesh of list) {
      const count = mesh.geometry.attributes.position.count;
      if (run.length > 0 && runVertices + count > maxVertices) {
        runs.push(run);
        run = [];
        runVertices = 0;
      }
      run.push(mesh);
      runVertices += count;
    }
    if (run.length > 0) runs.push(run);

    for (const pieces of runs) {
      if (pieces.length < 2) continue;
      const geometry = appendGeometries(pieces.map((m) => m.geometry));
      const merged = new Mesh(geometry, pieces[0].material);
      merged.name = `merged_${n++}`;
      merged.castShadow = pieces.some((m) => m.castShadow);
      merged.receiveShadow = pieces.some((m) => m.receiveShadow);
      merged.userData = { ...pieces[0].userData, mergedFrom: pieces.map((m) => m.name) };
      replacement.set(pieces[0], merged);
      for (let i = 1; i < pieces.length; i++) replacement.set(pieces[i], null);
    }
  }

  if (replacement.size === 0) return meshes;

  const out: Mesh[] = [];
  for (const mesh of meshes) {
    if (!replacement.has(mesh)) out.push(mesh);
    else {
      const merged = replacement.get(mesh);
      if (merged) out.push(merged);
    }
  }
  return out;
}
