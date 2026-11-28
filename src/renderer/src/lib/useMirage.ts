import { useSyncExternalStore } from "react";
import { engine, type MirageState } from "./engine";

export function useMirage(): MirageState {
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
}

export { engine };
