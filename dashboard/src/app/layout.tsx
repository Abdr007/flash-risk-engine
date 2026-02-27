import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Flash Risk Engine",
  description: "Independent On-Chain Risk Intelligence",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="font-mono text-sm">{children}</body>
    </html>
  );
}
