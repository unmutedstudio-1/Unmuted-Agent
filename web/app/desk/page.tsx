import { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { loadDesk } from "@/lib/queue";
import { Nav } from "@/components/Nav";
import Desk from "./Desk";

async function Body() {
  await requireOwner();
  return <Desk initial={await loadDesk()} />;
}

export default function DeskPage() {
  return (
    <>
      <Nav active="desk" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[760px] px-5 pt-16">Loading today&apos;s queue…</p>}>
        <Body />
      </Suspense>
    </>
  );
}
