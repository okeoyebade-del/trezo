import type { Metadata } from "next";
import { Organizations } from "@/components/app/organizations";

export const metadata: Metadata = { title: "Organizations" };
export default function Page() { return <Organizations />; }
