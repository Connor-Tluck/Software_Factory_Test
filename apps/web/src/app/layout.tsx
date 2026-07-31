import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { FlagsProvider } from "@/lib/flags";
import { AppStoreProvider } from "@/lib/store";
import { THEME_INIT_SCRIPT, ThemeProvider } from "@/lib/theme";
import "./globals.css";

// One family for everything, with its own monospace companion. A single face at
// several weights holds a dense tool together better than a display/body pair,
// and Geist Mono is metrically matched to it, so branch names and diff lines sit
// on the same rhythm as the prose around them.
const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono-face" });

export const metadata: Metadata = {
  title: "LaunchDarkly Software Factory",
  description: "Run and steer coding agents against your LaunchDarkly-governed release pipeline.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The init script sets `data-theme` here before React sees the document,
    // which is a hydration mismatch by definition. It's the intended one.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className={`${sans.variable} ${mono.variable}`}>
        <ThemeProvider>
          <FlagsProvider>
            <AppStoreProvider>
              <AppShell>{children}</AppShell>
            </AppStoreProvider>
          </FlagsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
