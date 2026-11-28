import { useSyncExternalStore } from "react";
import { dj } from "./dj";

export function useDj(): ReturnType<typeof dj.getSnapshot> {
  return useSyncExternalStore(dj.subscribe, dj.getSnapshot);
}
