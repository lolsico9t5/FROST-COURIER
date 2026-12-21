import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Board } from "../api";
import { useSession } from "../auth/session";

export function useData<T>(load: () => Promise<T>, deps: unknown[] = [], live = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const { handleError } = useSession();
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      const d = await loadRef.current();
      setData(d);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e);
        if (e.status === 401) handleError(e);
      } else setError(new ApiError(500, "UNKNOWN", "We couldn't load this. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    setLoading(true);
    reload();
    if (!live) return;
    return api.subscribe(() => reload());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload, setData };
}

export function useBoard() {
  return useData<Board>(() => api.board());
}

export function useAction() {
  const { handleError } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(key);
      try {
        return await fn();
      } catch (e) {
        handleError(e);
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [handleError],
  );
  return { busy, run };
}
