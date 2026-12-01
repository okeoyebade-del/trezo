import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/app/shell";

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  return <Suspense><Shell orgId={orgId}>{children}</Shell></Suspense>;
}
