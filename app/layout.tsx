import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { Analytics } from "@vercel/analytics/next";
import { buildLocaleBootScript } from "@/lib/i18n";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const analyticsHost = process.env.NEXT_PUBLIC_VERCEL_ANALYTICS_HOST;
const analyticsProps =
  process.env.NODE_ENV === "production" && analyticsHost
    ? {
        scriptSrc: `${analyticsHost}/api/va/script.js`,
        endpoint: `${analyticsHost}/api/va`,
      }
    : {};

const title = "Floodlight — find files by what they look like";
const description =
  "A local-first file search and organization app. Search by visual context on your device — no uploads, no account.";

export const metadata: Metadata = {
  metadataBase: new URL("https://github.com/wassgha/floodlight"),
  title,
  description,
  icons: {
    icon: "/icon.png",
    apple: "/apple-icon.png",
  },
  openGraph: {
    type: "website",
    siteName: "Floodlight",
    url: "/",
    title,
    description,
    images: [
      {
        url: "/icon.png",
        width: 1028,
        height: 1028,
        alt: "Floodlight",
      },
    ],
  },
  twitter: {
    card: "summary",
    title,
    description,
    images: ["/icon.png"],
  },
};

const appearanceBootScript = `(function(){try{if(localStorage.getItem("floodlight.appearance")==="dark")document.documentElement.classList.add("dark")}catch(e){}})();`;
const localeBootScript = buildLocaleBootScript();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <Script
          id="appearance-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: appearanceBootScript }}
        />
        <Script
          id="locale-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: localeBootScript }}
        />
      </head>
      <body className="min-h-full">
        {children}
        {analyticsHost ? <Analytics {...analyticsProps} /> : null}
      </body>
    </html>
  );
}
