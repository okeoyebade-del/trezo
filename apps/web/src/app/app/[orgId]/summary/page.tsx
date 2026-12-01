import type { Metadata } from "next";
import { Summary } from "@/components/app/summary";

export const metadata: Metadata = { title: "Summary" };
export default function Page() { return <Summary />; }
