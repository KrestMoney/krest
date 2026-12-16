import type { Metadata } from "next";
import "./globals.css";
import { CustomCursor } from "@/components/interactions/CustomCursor";
import { BackToTopButton } from "@/components/interactions/BackToTopButton";

export const metadata: Metadata = {
  title: "Krest — Autonomous Agent Treasury & x402 Firewall on Stellar",
  description:
    "Yield-backed Soroban smart account with multi-oracle SEP-40 price guards, on-chain spending limits, and live x402/MPP payment verification.",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-canvas text-ink antialiased selection:bg-accent selection:text-white">
        <CustomCursor />
        {children}
        <BackToTopButton />
      </body>
    </html>
  );
}
