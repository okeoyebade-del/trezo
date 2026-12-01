"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { SLOT } from "./status";
import type { AuditEvent, EnvelopeView, Me, Member, Organization, Proposal, Transaction, Treasury } from "./types";

export const keys = {
  me: ["me"] as const, org: (id: string) => ["org", id] as const, members: (id: string) => ["members", id] as const, audit: (id: string, p?: string) => ["audit", id, p ?? "all"] as const,
  treasury: (id: string) => ["treasury", id] as const, proposals: (id: string) => ["proposals", id] as const, transactions: (id: string) => ["transactions", id] as const, proposal: (id: string) => ["proposal", id] as const,
};

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: async () => {
  try { return await api.get<Me>("/auth/me"); } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
}, staleTime: 60_000 });
export const useOrg = (id: string) => useQuery({ queryKey: keys.org(id), queryFn: () => api.get<Organization>(`/organizations/${id}`) });
export const useMembers = (id: string) => useQuery({ queryKey: keys.members(id), queryFn: () => api.get<Member[]>(`/organizations/${id}/members`) });
export const useAudit = (id: string, proposalId?: string) => useQuery({ queryKey: keys.audit(id, proposalId), queryFn: async () => (await api.get<{ events: AuditEvent[] }>(`/organizations/${id}/audit?limit=500${proposalId ? `&proposalId=${proposalId}` : ""}`)).events });
export const useTreasury = (id: string | undefined) => useQuery({ queryKey: keys.treasury(id ?? ""), queryFn: () => api.get<Treasury>(`/treasuries/${id}`), enabled: Boolean(id),
  refetchInterval: (q) => { const t = q.state.data; return t && (t.status === "DRAFT" || t.status === "CONFIGURING") ? 4_000 : 30_000; } });
export const useProposals = (id: string | undefined) => useQuery({ queryKey: keys.proposals(id ?? ""), enabled: Boolean(id),
  queryFn: async () => (await api.get<{ proposals: Proposal[] }>(`/treasuries/${id}/proposals?limit=100`)).proposals,
  refetchInterval: (q) => q.state.data?.some((p) => p.displayStatus === "SUBMITTED") ? 3_000 : 15_000 });
export const useTransactions = (id: string | undefined) => useQuery({ queryKey: keys.transactions(id ?? ""), enabled: Boolean(id),
  queryFn: async () => (await api.get<{ transactions: Transaction[] }>(`/treasuries/${id}/transactions`)).transactions, refetchInterval: 15_000 });
export const useProposal = (id: string | null) => useQuery({ queryKey: keys.proposal(id ?? ""), enabled: Boolean(id), queryFn: () => api.get<Proposal>(`/proposals/${id}`),
  refetchInterval: (q) => q.state.data?.displayStatus === "SUBMITTED" ? 3_000 : q.state.data && SLOT.includes(q.state.data.displayStatus) ? 8_000 : 15_000 });
export const getEnvelope = (id: string) => api.get<EnvelopeView>(`/envelopes/${id}`);
export const useHealth = () => useQuery({ queryKey: ["health"], queryFn: () => api.get<{ ok: boolean; stellar: { reachable: boolean; latestLedger: number | null; lagSeconds: number | null } }>("/health"), refetchInterval: 30_000, retry: false });

/** Runs a change, then re-reads everything it may have touched. Nothing is shown optimistically. */
export function useAction<V, R>(run: (input: V) => Promise<R>, options: { onSuccess?: (result: R, input: V) => void; onError?: (error: unknown) => void } = {}) {
  const client = useQueryClient();
  return useMutation({ mutationFn: run, retry: false, onSuccess: options.onSuccess, onError: options.onError,
    onSettled: () => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "health" }) });
}
