import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

interface HelpContextValue {
  /** Register a handler that opens the current screen's help sheet. Returns an unregister fn. */
  registerHelp: (handler: () => void) => () => void;
  /** Invoke the most-recently-registered handler (the focused screen), if any. */
  requestHelp: () => void;
  /** True while at least one handler is registered; the header shows "?" only then. */
  hasHelp: boolean;
}

const HelpContext = createContext<HelpContextValue | null>(null);

export function HelpProvider({ children }: { children: React.ReactNode }) {
  // Map of id -> handler. Highest id = most recently registered = the focused screen.
  const handlersRef = useRef<Map<number, () => void>>(new Map());
  const nextIdRef = useRef(0);
  const [hasHelp, setHasHelp] = useState(false);

  const registerHelp = useCallback((handler: () => void) => {
    const id = ++nextIdRef.current;
    handlersRef.current.set(id, handler);
    setHasHelp(true);
    return () => {
      handlersRef.current.delete(id);
      setHasHelp(handlersRef.current.size > 0);
    };
  }, []);

  const requestHelp = useCallback(() => {
    const handlers = handlersRef.current;
    if (handlers.size === 0) return;
    const latest = Math.max(...handlers.keys());
    handlers.get(latest)?.();
  }, []);

  const value = useMemo(() => ({ registerHelp, requestHelp, hasHelp }), [registerHelp, requestHelp, hasHelp]);

  return <HelpContext.Provider value={value}>{children}</HelpContext.Provider>;
}

export function useHelp(): HelpContextValue {
  const ctx = useContext(HelpContext);
  if (!ctx) throw new Error('useHelp must be used within a HelpProvider');
  return ctx;
}
