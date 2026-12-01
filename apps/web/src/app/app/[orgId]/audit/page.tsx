import type { Metadata } from "next";
import { Audit } from "@/components/app/audit";

export const metadata: Metadata = { title: "Audit history" };
export default function Page() { return <Audit />; }
