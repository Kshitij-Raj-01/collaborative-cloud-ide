import { useEffect, useRef } from 'react';

// A request is consumed once, including when its target became unavailable.
// Changing focus, connection or composition state must not replay an old action.
export function useCommandRequest(request: string | undefined, enabled: boolean, run: () => void): void {
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!request || handled.current === request) return;
    handled.current = request;
    if (enabled) run();
  }, [request, enabled, run]);
}
