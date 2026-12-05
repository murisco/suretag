import MySureTagDashboard from "@/components/seller-dashboard";

export const metadata = {
  title: "SureTag Demo — Seller and Customer Workspace",
  description: "Explore the same My SureTag dashboard with sample products and claims. No wallet connection or transaction required.",
};

export default function DemoAccountPage() {
  return <MySureTagDashboard demoMode />;
}
