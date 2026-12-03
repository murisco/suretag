export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startProductReconciliationWorker } = await import("./lib/product-reconciliation-worker");
  startProductReconciliationWorker();
}
