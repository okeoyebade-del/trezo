"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";

const ToastContext = createContext<(text: string) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchOnWindowFocus: true, staleTime: 2_000 } } }));
  const [toast, setToast] = useState<{ text: string; on: boolean }>({ text: "", on: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((text: string) => { clearTimeout(timer.current); setToast({ text, on: true }); timer.current = setTimeout(() => setToast((t) => ({ ...t, on: false })), 3600); }, []);
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <ToastContext.Provider value={show}>{children}<div className={`toast${toast.on ? " on" : ""}`} role="status">{toast.text}</div></ToastContext.Provider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
