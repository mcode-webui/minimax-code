// Atomic JSON store for Agent Hive multi-machine rooms and seats.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  LanHiveRoom,
  LanHiveRoomMode,
  LanHiveSeat,
  LanHiveSeatPermission,
  LanHiveTask,
} from "../../shared/contracts/lan-hive.js";
import { randomId } from "../../shared/random-id.js";
import { writeJsonAtomic } from "../lan-mesh/pairing.js";

const ROOMS_FILE = "lan-hive-rooms.json";

export class LanHiveRoomStore {
  private readonly filePath: string;
  private rooms = new Map<string, LanHiveRoom>();

  constructor(dataDir: string) {
    this.filePath = join(dataDir, ROOMS_FILE);
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof (item as LanHiveRoom).roomId === "string") {
          this.rooms.set((item as LanHiveRoom).roomId, item as LanHiveRoom);
        }
      }
    } catch {
      this.rooms.clear();
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, [...this.rooms.values()]);
  }

  list(): readonly LanHiveRoom[] {
    return [...this.rooms.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(roomId: string): LanHiveRoom | undefined {
    return this.rooms.get(roomId);
  }

  create(input: {
    readonly name: string;
    readonly mode: LanHiveRoomMode;
    readonly seats: readonly LanHiveSeat[];
  }): LanHiveRoom {
    const now = Date.now();
    const room: LanHiveRoom = {
      roomId: `hive-${randomId().slice(0, 8)}`,
      name: input.name.trim() || "多机蜂巢房间",
      mode: input.mode,
      seats: input.seats,
      tasks: [],
      createdAt: now,
      updatedAt: now,
    };
    this.rooms.set(room.roomId, room);
    this.save();
    return room;
  }

  delete(roomId: string): boolean {
    const existed = this.rooms.delete(roomId);
    if (existed) this.save();
    return existed;
  }

  setSeatPermission(
    roomId: string,
    deviceId: string,
    permission: LanHiveSeatPermission,
  ): LanHiveRoom | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const updated: LanHiveRoom = {
      ...room,
      seats: room.seats.map((seat) =>
        seat.deviceId === deviceId ? { ...seat, permission } : seat,
      ),
      updatedAt: Date.now(),
    };
    this.rooms.set(roomId, updated);
    this.save();
    return updated;
  }

  updateTasks(
    roomId: string,
    updater: (tasks: readonly LanHiveTask[]) => readonly LanHiveTask[],
  ): LanHiveRoom | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const updated: LanHiveRoom = {
      ...room,
      tasks: updater(room.tasks),
      updatedAt: Date.now(),
    };
    this.rooms.set(roomId, updated);
    this.save();
    return updated;
  }
}
