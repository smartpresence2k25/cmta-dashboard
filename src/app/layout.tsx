import type { Metadata } from "next";
import "./globals.css";
import { LiveProvider } from "@/components/LiveProvider";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "CMTA — Quant VPS Command Center",
  description: "Live Telemetry, Charting & Control for Vanguard + GG CAND-80",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-void text-fg antialiased">
        <LiveProvider>
          <AppShell>{children}</AppShell>
        </LiveProvider>
      </body>
    </html>
  );
}
