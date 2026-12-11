import { config } from "../config.js";
import { LiveWallbit } from "./live.js";
import { MockWallbit } from "./mock.js";
import type { WallbitApi } from "./types.js";

export const wallbit: WallbitApi =
  config.wallbit.mode === "live" ? new LiveWallbit(config.wallbit.apiKey) : new MockWallbit();

export * from "./types.js";
