import type { Room } from "@colyseus/sdk";
import type { AvatarComponent, Space } from "@oncyberio/engine";
import { GameState, PlayerState } from "../../shared/game-state";
import {
  ComponentReplica,
  type ComponentReplicaSpec,
} from "./component-replica";
import type { TransformSyncState } from "./transform-sync";
import { EMOTES } from "../../shared/emotes";

/** Emote clips that play once (wave, Kamehameha): don't loop them while waiting for the next update. */
const ONE_SHOT_CLIPS = new Set(EMOTES.filter((e) => e.duration != null).map((e) => e.clip.toLowerCase()));

type PlayerAvatarTemplate = AvatarComponent["data"];

export type PlayersReplica = ComponentReplica<
  GameState,
  PlayerState,
  AvatarComponent
>;

export function createPlayersReplica(
  room: Room<any, GameState>,
  space: Space,
  playerAvatarTemplate: PlayerAvatarTemplate,
): PlayersReplica {
  const template = structuredClone(playerAvatarTemplate);
  const spec: ComponentReplicaSpec<
    GameState,
    PlayerState,
    AvatarComponent
  > = {
    isLocal(player, targetRoom) {
      return player.sessionId === targetRoom.sessionId;
    },
    async createComponent({ model, isLocal, space }) {
      const data = {
        ...structuredClone(template),
        type: "avatar",
        id: `player-${model.sessionId}`,
        position: { x: model.x, y: model.y, z: model.z },
        rotation: { x: 0, y: model.rotY, z: 0 },
        animation: model.anim || "idle",
        useCpuAnimation: true,
        collider: isLocal ? template.collider : undefined,
        script: undefined,
      } as PlayerAvatarTemplate;

      return (await space.components.create(data as any)) as unknown as AvatarComponent;
    },
    getTransform(player): TransformSyncState {
      return {
        position: { x: player.x, y: player.y, z: player.z },
        rotation: { x: 0, y: player.rotY, z: 0 },
        updatedAt: player.updatedAt || Date.now(),
      };
    },
    onModelChange({ model, component, isLocal }) {
      if (!component || isLocal || !model.anim) return;

      if (component.data?.animation !== model.anim) {
        // Crossfade out whatever was playing; without stopAll the previous
        // clip keeps running and blends with the new one.
        const once = ONE_SHOT_CLIPS.has(model.anim.toLowerCase());
        component.play(model.anim, {
          fadeIn: 0.15,
          fadeOut: 0.15,
          stopAll: true,
          persist: true,
          ...(once ? { loop: "once" as const, clampWhenFinished: true, reset: true } : {}),
        });
      }
    },
  };

  return new ComponentReplica({
    room,
    stateKey: "players",
    space,
    spec,
    transformSync: {
      lockRotation: { x: true, z: true },
    },
  });
}
