import { useSyncExternalStore } from "react";
import { rpc } from "./rpc";

export function useRpc(): { config: ReturnType<typeof rpc.getSnapshot>["config"]; status: ReturnType<typeof rpc.getSnapshot>["status"] } {
  return useSyncExternalStore(rpc.subscribe, rpc.getSnapshot);
}
