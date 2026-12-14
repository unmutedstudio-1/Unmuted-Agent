import type { Metadata } from "next";
import { Inter, Inter_Tight, Instrument_Serif } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const tight = Inter_Tight({ variable: "--font-tight", subsets: ["latin"], weight: ["500", "600"] });
const serif = Instrument_Serif({ variable: "--font-serif", subsets: ["latin"], weight: "400", style: "italic" });

export const metadata: Metadata = {
  title: "Unmuted Agent",
  robots: { index: false, follow: false },
};

// Restores the saved light/dark choice before first paint (style guide, section 9).
const MODE = `try{var m=localStorage.getItem("up-mode");if(m==="light")document.documentElement.dataset.mode="light"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${tight.variable} ${serif.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: MODE }} /></head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
