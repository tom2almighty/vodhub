import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

interface HistoryDialogContextValue {
  open: boolean;
  openHistory: () => void;
  closeHistory: () => void;
  setOpen: (open: boolean) => void;
}

const HistoryDialogContext = createContext<HistoryDialogContextValue | null>(null);

export function HistoryDialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  const openHistory = useCallback(() => {
    setOpen(true);
  }, []);

  const closeHistory = useCallback(() => {
    setOpen(false);
  }, []);

  const value = useMemo(
    () => ({ open, openHistory, closeHistory, setOpen }),
    [open, openHistory, closeHistory],
  );

  return <HistoryDialogContext.Provider value={value}>{children}</HistoryDialogContext.Provider>;
}

export function useHistoryDialog(): HistoryDialogContextValue {
  const ctx = useContext(HistoryDialogContext);
  if (!ctx) throw new Error('useHistoryDialog must be used inside HistoryDialogProvider');
  return ctx;
}
