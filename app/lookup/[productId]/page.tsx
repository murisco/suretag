import { redirect } from "next/navigation";

export default async function ProductLookupRoute({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  redirect("/?product=" + encodeURIComponent(productId) + "#lookup");
}
