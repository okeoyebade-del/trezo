"use client";
import { createContext, useContext } from "react";
import type { Me, Organization, Proposal, Treasury } from "@/lib/types";

export interface Workspace {
  orgId: string; me: Me; org: Organization; treasury: Treasury | null; proposals: Proposal[]; loading: boolean;
  search: string; filter: "" | "you" | "signing" | "paid"; setFilter(f: Workspace["filter"]): void;
  open(id: string): void; create(prefill?: Partial<Proposal>): void; canPropose: boolean;
  nameOf(key: string | null): string;
  /** The person's own name, for avatars, even when they are the viewer. */
  fullName(key: string): string;
}
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace(): Workspace {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("Workspace is missing");
  return value;
}
