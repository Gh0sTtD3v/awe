import type { Room } from "@colyseus/sdk";
import type { AvatarComponent, Space } from "@oncyberio/engine";
import { GameState, PlayerState } from "../../shared/game-state";
import { clampAvatarScale } from "../../shared/avatar-catalog";
import {
  ComponentReplica,
  type ComponentReplicaSpec,
} from "./component-replica";
import type { TransformSyncState } from "./transform-sync";

type PlayerAvatarTemplate = AvatarComponent["data"];

/** The model files for an avatar catalog id. */
export interface AvatarModel {
  url: string;
  urlCompressed: string | null;
}

export type PlayersReplica = ComponentReplica<
  GameState,
  PlayerState,
  AvatarComponent
> & {
  /**
   * Put every player in the model their `vrm` asks for, e.g. once the
   * catalog arrives or after a change that came in while one was spawning.
   */
  syncAvatars(): void;
};

/** After joining, avatar changes this soon are the remembered pick arriving: no effect. */
const JOIN_QUIET_MS = 3000;

export function createPlayersReplica(
  room: Room<any, GameState>,
  space: Space,
  playerAvatarTemplate: PlayerAvatarTemplate,
  /** Model for a `vrm` id; null keeps the template's model. Omit to always use the template. */
  modelFor: (vrmId: string) => AvatarModel | null = () => null,
  /**
   * A player chose another avatar (not the first sync after joining): play
   * an effect on them. Called as the new model starts loading.
   */
  onAvatarChange: (component: AvatarComponent, isLocal: boolean) => void = () => {},
): PlayersReplica {
  const template = structuredClone(playerAvatarTemplate);
  /** The model url each avatar was last given, so it is swapped only on a real change. */
  const applied = new WeakMap<AvatarComponent, string>();
  /** When each avatar was spawned: a change right after joining is the remembered pick arriving, not a choice. */
  const spawnedAt = new WeakMap<AvatarComponent, number>();
  /** The size each avatar was last given. */
  const appliedScale = new WeakMap<AvatarComponent, number>();

  const setScale = (component: AvatarComponent, scale: number) => {
    appliedScale.set(component, scale);
    try {
      // The engine resizes the physics collider along with the model.
      component.avatarScale = scale;
    } catch (err) {
      console.warn("[Avatars] Couldn't resize a player's avatar:", (err as Error).message);
    }
  };

  const resolve = (vrmId: string): AvatarModel => {
    const model = modelFor(vrmId);
    return model ?? { url: template.url as string, urlCompressed: (template as any).urlCompressed ?? null };
  };

  /** `changed`: from a state change (a pick), not a re-sync such as the catalog arriving. */
  const applyModel = (model: PlayerState, component: AvatarComponent, changed = false, isLocal = false) => {
    const next = resolve(model.vrm);
    const scale = clampAvatarScale(model.avatarScale || 1);
    const newModel = applied.get(component) !== next.url;
    const newScale = appliedScale.get(component) !== scale;
    if (!newModel && !newScale) return;

    if (newScale) setScale(component, scale);
    if (newModel) {
      applied.set(component, next.url);
      try {
        component.setData({ url: next.url, urlCompressed: next.urlCompressed ?? undefined } as any);
      } catch (err) {
        console.warn("[Avatars] Couldn't swap a player's model:", (err as Error).message);
        return;
      }
    }
    const age = performance.now() - (spawnedAt.get(component) ?? 0);
    if (changed && age > JOIN_QUIET_MS) {
      try {
        onAvatarChange(component, isLocal);
      } catch (err) {
        console.warn("[Avatars] Avatar change effect failed:", (err as Error).message);
      }
    }
  };

  const spec: ComponentReplicaSpec<
    GameState,
    PlayerState,
    AvatarComponent
  > = {
    isLocal(player, targetRoom) {
      return player.sessionId === targetRoom.sessionId;
    },
    async createComponent({ model, isLocal, space }) {
      const avatar = resolve(model.vrm);
      const data = {
        ...structuredClone(template),
        type: "avatar",
        id: `player-${model.sessionId}`,
        url: avatar.url,
        urlCompressed: avatar.urlCompressed ?? undefined,
        position: { x: model.x, y: model.y, z: model.z },
        rotation: { x: 0, y: model.rotY, z: 0 },
        animation: model.anim || "idle",
        useCpuAnimation: true,
        collider: isLocal ? template.collider : undefined,
        script: undefined,
      } as PlayerAvatarTemplate;

      const component = (await space.components.create(data as any)) as unknown as AvatarComponent;
      applied.set(component, avatar.url);
      spawnedAt.set(component, performance.now());
      setScale(component, clampAvatarScale(model.avatarScale || 1));
      return component;
    },
    getTransform(player): TransformSyncState {
      return {
        position: { x: player.x, y: player.y, z: player.z },
        rotation: { x: 0, y: player.rotY, z: 0 },
        updatedAt: player.updatedAt || Date.now(),
      };
    },
    onModelChange({ model, component, isLocal }) {
      if (!component) return;
      // The local player too: their model changes only when the server accepts a pick.
      applyModel(model, component, true, isLocal);

      if (isLocal || !model.anim) return;

      if (component.data?.animation !== model.anim) {
        // Crossfade out whatever was playing; without stopAll the previous
        // clip keeps running and blends with the new one.
        component.play(model.anim, { fadeIn: 0.15, fadeOut: 0.15, stopAll: true, persist: true });
      }
    },
  };

  const replica = new ComponentReplica({
    room,
    stateKey: "players",
    space,
    spec,
    transformSync: {
      lockRotation: { x: true, z: true },
    },
  }) as PlayersReplica;

  replica.syncAvatars = () => {
    replica.forEachComponent(({ model, component }) => applyModel(model, component));
  };

  return replica;
}
