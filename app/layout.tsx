import type { Metadata } from "next";
import "./globals.css";

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  title: "SureTag — Warranty records you can verify",
  description: "Register products, check warranty coverage and review transparent claim decisions powered by TapeOut on X Layer.",
  applicationName: "SureTag",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://suretag-production.up.railway.app"),
  openGraph: {
    title: "SureTag — Warranty records you can verify",
    description: "A clearer warranty experience for merchants and customers.",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
