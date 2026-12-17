import { describe, expect, it } from "vitest";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshStandardMaterial,
  Texture,
} from "three";
import { mergeStaticMeshes } from "../src/internal/media/model/merge-static-meshes";

function box(x: number, material = new MeshStandardMaterial({ color: 0xffffff })): Mesh {
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.translate(x, 0, 0);
  return new Mesh(geometry, material);
}

describe("mergeStaticMeshes", () => {
  it("merges nearby pieces with the same look into one mesh", () => {
    const pieces = [box(0), box(2), box(4)];
    const out = mergeStaticMeshes(pieces);
    expect(out).toHaveLength(1);
    const g = out[0].geometry;
    expect(g.attributes.position.count).toBe(24 * 3);
    expect(g.index!.count).toBe(36 * 3);
    // The third box keeps its place, and its indices point at its own vertices.
    g.computeBoundingBox();
    expect(g.boundingBox!.min.x).toBeCloseTo(-0.5);
    expect(g.boundingBox!.max.x).toBeCloseTo(4.5);
    expect(Math.max(...Array.from(g.index!.array))).toBe(24 * 3 - 1);
    expect(out[0].material).toBe(pieces[0].material);
  });

  it("keeps different colours and textures apart", () => {
    const red = new MeshStandardMaterial({ color: 0xff0000 });
    const textured = new MeshStandardMaterial({ color: 0xffffff, map: new Texture() });
    const out = mergeStaticMeshes([box(0), box(1), box(2, red), box(3, textured), box(4, red)]);
    expect(out).toHaveLength(3);
    expect(out.map((m) => m.geometry.attributes.position.count).sort()).toEqual([24, 48, 48]);
  });

  it("treats separate but identical materials as one look", () => {
    const out = mergeStaticMeshes([
      box(0, new MeshStandardMaterial({ color: 0x353535 })),
      box(1, new MeshStandardMaterial({ color: 0x353535 })),
    ]);
    expect(out).toHaveLength(1);
  });

  it("keeps pieces in different areas apart", () => {
    const out = mergeStaticMeshes([box(0), box(1), box(100)], { cellSize: 32 });
    expect(out).toHaveLength(2);
  });

  it("leaves transparent and single pieces as they are", () => {
    const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.5 });
    const a = box(0, glass);
    const b = box(1, glass);
    const single = box(2, new MeshStandardMaterial({ color: 0x00ff00 }));
    const pieces = [a, b, single];
    expect(mergeStaticMeshes(pieces)).toBe(pieces);
  });

  it("never mixes indexed and non-indexed pieces, or different layouts", () => {
    const flat = box(1);
    flat.geometry = flat.geometry.toNonIndexed();
    const coloured = box(2);
    const count = coloured.geometry.attributes.position.count;
    coloured.geometry.setAttribute("color", new BufferAttribute(new Float32Array(count * 3), 3));
    const out = mergeStaticMeshes([box(0), flat, coloured]);
    expect(out).toHaveLength(3);
  });

  it("splits a group that would get too many vertices", () => {
    const out = mergeStaticMeshes([box(0), box(1), box(2), box(3)], { maxVertices: 48 });
    expect(out).toHaveLength(2);
  });

  it("uses 32-bit indices once a merged mesh passes 65,535 vertices", () => {
    const big = () => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(40000 * 3), 3));
      g.setIndex(new BufferAttribute(new Uint16Array([0, 1, 39999]), 1));
      return new Mesh(g, new MeshStandardMaterial());
    };
    const out = mergeStaticMeshes([big(), big()]);
    expect(out).toHaveLength(1);
    const index = out[0].geometry.index!;
    expect(index.array).toBeInstanceOf(Uint32Array);
    expect(Array.from(index.array)).toEqual([0, 1, 39999, 40000, 40001, 79999]);
  });
});
