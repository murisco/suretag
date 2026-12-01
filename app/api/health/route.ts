export async function GET() {
  return Response.json({
    ok: true,
    service: "suretag",
    timestamp: new Date().toISOString(),
    registryConfigured: Boolean(process.env.NEXT_PUBLIC_SURETAG_REGISTRY_ADDRESS),
    xLayerChainId: 196,
  });
}
