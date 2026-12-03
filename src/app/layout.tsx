import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, STIX_Two_Text } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { DISPLAY_COOKIE, displayAttributes, parseDisplay } from "@/lib/display";
import "./globals.css";

// Fonts are fetched when the app is built and served from it, so no page asks Google for anything.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** The wordmark, and maths outside KaTeX. */
const stix = STIX_Two_Text({
  variable: "--font-stix",
  subsets: ["latin"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: "Matteo",
  description: "Mattehjelp for R1: still spørsmål, få forklart det du står fast på, og send bilde av utregningen din fra mobilen.",
};

export const viewport: Viewport = {
  themeColor: "#13231d",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Every page renders per request: the Content-Security-Policy nonce (see src/proxy.ts) can't be put on a page built
  // ahead of time.
  await connection();
  // The student's display settings (theme, text size, motion) are on <html> from the first byte: no flash, no script.
  const display = parseDisplay((await cookies()).get(DISPLAY_COOKIE)?.value);
  return (
    // The font variables sit on <html>, so the tokens in :root (--font-math) can use them.
    <html lang="nb" className={`${geistSans.variable} ${geistMono.variable} ${stix.variable}`} {...displayAttributes(display)}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
