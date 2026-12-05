import SureTagApp from "@/components/suretag-app";

export const metadata = {
  title: "SureTag — Demo mode",
  description: "Use the same SureTag interface with local sample data. No wallet connection or blockchain transaction is required.",
};

export default function DemoPage() {
  return <SureTagApp demoMode />;
}
