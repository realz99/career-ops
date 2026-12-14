import { notFound } from "next/navigation";
import { careerOpsRoot } from "@/lib/career-ops";
import { readLocalJd } from "@/lib/jd-local.mjs";
import { isJdRef } from "@/lib/jd-source.mjs";
import { parseAdvert } from "@/lib/advert.mjs";
import { AdvertView } from "@/components/advert-view";

export const dynamic = "force-dynamic";

// A pasted advert, opened from the Pipeline. The reference is the same
// `local:jds/…` value the Inbox row carries, so the page reads exactly the
// archive an evaluation would read. Adding a posting link changes only that
// archive's provenance header; the row keeps its identity.
export default async function SavedAdvertPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ref } = await searchParams;
  const reference = typeof ref === "string" ? ref : "";
  if (!isJdRef(reference)) notFound();
  const saved = readLocalJd(careerOpsRoot(), reference);
  if (!saved.ok) notFound();
  return <AdvertView reference={reference} advert={parseAdvert(saved.text)} />;
}
