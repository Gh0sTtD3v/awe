// Core
export { Engine } from "./engine";

// Re-export from public folders
export * from "./@types";
export * from "./physics";
export * from "./space";
export * from "./input";

// Camera export (default singleton + constants)
import Camera from "./camera";
export { Camera };

// Render layers: RenderLayers.OVERLAY objects are drawn after post processing
// (not tone mapped / TAA'd / blurred), e.g. nametags and chat bubbles.
export { CAMERA_LAYERS as RenderLayers } from "./internal/constants";

// Additional type exports not in barrels
export type { ComponentTypeMap as ComponentTypes } from "./space/components/components";
