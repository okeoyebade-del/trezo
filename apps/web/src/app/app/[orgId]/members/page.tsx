import type { Metadata } from "next";
import { Members } from "@/components/app/members";

export const metadata: Metadata = { title: "Members" };
export default function Page() { return <Members />; }
