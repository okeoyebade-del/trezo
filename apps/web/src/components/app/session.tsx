"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { errorText } from "@/lib/api";
import { useMe } from "@/lib/queries";

/** Sends signed-out people to the login page and back again afterwards. */
export function useSession() {
  const me = useMe(), router = useRouter(), path = usePathname();
  useEffect(() => { if (me.data === null) router.replace(`/login?next=${encodeURIComponent(path)}`); }, [me.data, router, path]);
  return me;
}

export function Loading({ text = "Loading…" }: { text?: string }) { return <div className="none" style={{ padding: 60 }} role="status">{text}</div>; }
export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="none" style={{ padding: 60 }} role="alert"><p style={{ margin: "0 0 14px" }}>{errorText(error)}</p>{retry && <button className="add w" onClick={retry}>Try again</button>}</div>;
}
