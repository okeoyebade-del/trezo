import type { Metadata } from "next";
import { Signers } from "@/components/app/signers";

export const metadata: Metadata = { title: "Signers" };
export default function Page() { return <Signers />; }
