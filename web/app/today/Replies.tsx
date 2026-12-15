"use client";
import { useRouter } from "next/navigation";
import ReplyNow from "../desk/ReplyNow";
import type { ReplyCard } from "@/lib/types";

/** The section 9 takeover cards, the same ones the Send Desk shows. */
export default function Replies({ replies }: { replies: ReplyCard[] }) {
  const router = useRouter();
  return <ReplyNow replies={replies} onChange={() => router.refresh()} />;
}
