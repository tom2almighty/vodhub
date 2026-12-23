import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

interface SearchDialogContextValue {
  open: boolean;
  initialQuery: string;
  sessionNonce: number;
  openSearch: (query?: string) => void;
  closeSearch: () => void;
  setOpen: (open: boolean) => void;
}

const SearchDialogContext = createContext<SearchDialogContextValue | null>(null);

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function SearchDialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');
  const [sessionNonce, setSessionNonce] = useState(0);

  const openSearch = useCallback((query?: string) => {
    setInitialQuery(query?.trim() ?? '');
    setSessionNonce((n) => n + 1);
    setOpen(true);
  }, []);

  const closeSearch = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
        return;
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSearch]);

  const value = useMemo(
    () => ({ open, initialQuery, sessionNonce, openSearch, closeSearch, setOpen }),
    [open, initialQuery, sessionNonce, openSearch, closeSearch],
  );

  return <SearchDialogContext.Provider value={value}>{children}</SearchDialogContext.Provider>;
}

export function useSearchDialog(): SearchDialogContextValue {
  const ctx = useContext(SearchDialogContext);
  if (!ctx) throw new Error('useSearchDialog must be used inside SearchDialogProvider');
  return ctx;
}
