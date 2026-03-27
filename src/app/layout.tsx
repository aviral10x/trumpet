import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Trumpet",
  description: "Turn a MacBook microphone and trackpad into a browser trumpet.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
