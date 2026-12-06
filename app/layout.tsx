import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { Analytics } from "@vercel/analytics/next";
import { APPEARANCE_STORAGE_KEY } from "@/lib/theme";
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

// Vercel Web Analytics for both the web app and the desktop shell is collected
// by the deployment at floodlight.pro, so the two show up in one dashboard.
// The Electron app:// shell cannot serve the default /_vercel/insights paths at
// all, so the SDK is pointed at absolute URLs through that project's CORS
// proxy. Left unset in development so the SDK loads its debug script and logs
// to the console instead of reporting local traffic.
const analyticsHost =
  process.env.NEXT_PUBLIC_VERCEL_ANALYTICS_HOST ?? "https://floodlight.pro";
const analyticsProps =
  process.env.NODE_ENV === "production"
    ? {
        scriptSrc: `${analyticsHost}/api/va/script.js`,
        endpoint: `${analyticsHost}/api/va`,
      }
    : {};

const title = "Floodlight — find files by what they look like";
const description =
  "A local-first file search and organization app. Search by visual context on your device — no uploads, no account.";

export const metadata: Metadata = {
  metadataBase: new URL("https://floodlight.pro"),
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

const appearanceBootScript = `(function(){
  const key = ${JSON.stringify(APPEARANCE_STORAGE_KEY)};
  if (window.floodlightDesktop?.platform === "darwin") {
    document.documentElement.setAttribute("data-mac-desktop", "");
  }
  function sync() {
    try {
      document.documentElement.classList.toggle("dark", localStorage.getItem(key) === "dark");
    } catch {}
  }
  sync();
  window.addEventListener("storage", function(event) {
    if (event.key === key || event.key === null) sync();
  });
})();`;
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
        <script
          id="appearance-boot"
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
        <Analytics {...analyticsProps} />
      </body>
    </html>
  );
}
