import type { Metadata } from "next";
import { Setup } from "@/components/app/setup";

export const metadata: Metadata = { title: "Treasury setup" };
export default function Page() { return <Setup />; }
