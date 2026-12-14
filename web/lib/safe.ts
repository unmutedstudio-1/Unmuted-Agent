import "server-only";
import { unstable_rethrow } from "next/navigation";

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

/** Runs a server action and returns its error as text: production builds hide thrown messages. */
export async function safe<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try { return { ok: true, ...(await fn()) }; }
  catch (e: any) {
    unstable_rethrow(e);   // let redirects and other Next.js signals through
    return { ok: false, error: e?.message ?? "That didn't save. Try again." };
  }
}
