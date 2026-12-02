import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** viewport-fit=cover activates the iOS safe-area insets (floating cart). */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "CafePulse — The All-Inclusive Operating System for Food Service",
  description:
    "CafePulse is the all-inclusive operating system for food service — cafés, full-service restaurants, fast food and snack bars alike: QR menus, live orders, digital loyalty, staff oversight with tips, and revenue analytics in a single dashboard.",
  keywords: [
    "CafePulse",
    "cafe management",
    "restaurant POS",
    "fast food software",
    "snack bar POS",
    "QR menu ordering",
    "waiter tips",
    "SaaS",
    "multi-tenant",
    "restaurant software",
  ],
  authors: [{ name: "CafePulse" }],
  icons: {
    icon:
      "data:image/svg+xml," +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ea580c"/><path d="M18 22h22v10a8 8 0 0 1-8 8h-6a8 8 0 0 1-8-8V22z" fill="#fff"/><path d="M40 24h4a5 5 0 0 1 0 10h-4" fill="none" stroke="#fff" stroke-width="3"/><path d="M20 44h20" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`
      ),
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Arabic is the default product language: the first (SSR) paint is always
    // `lang="ar" dir="rtl"`. The I18nProvider (mounted inside the client tree)
    // flips both attributes instantly when the stored preference differs.
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {/* Google Fonts "Cairo" — Arabic + Latin, weights 400–800 (React 19 hoists <link> tags into <head>). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- root layout: the font applies to every route */}
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          {children}
          <Toaster richColors position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
