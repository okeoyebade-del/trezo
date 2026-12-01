import type { Metadata } from "next";
import { Board } from "@/components/app/board";

export const metadata: Metadata = { title: "Overview" };
export default function Page() { return <Board />; }
