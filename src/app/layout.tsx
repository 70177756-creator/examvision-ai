import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ExamVisionProvider } from "@/context/ExamVisionContext";

export const viewport: Viewport = {
  themeColor: "#0F172A",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "ExamVision AI — Smart Exam Scanning & Grading",
  description:
    "Create exams, scan handwritten student answer sheets with your camera, review flagged answers, and download PDF marksheets and Excel class reports.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon-32.png?v=3", sizes: "32x32", type: "image/png" },
      { url: "/favicon-64.png?v=3", sizes: "64x64", type: "image/png" },
      { url: "/favicon.ico?v=3", sizes: "any" },
    ],
    shortcut: "/favicon-64.png?v=3",
    apple: [{ url: "/apple-touch-icon.png?v=3", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased">
        <ExamVisionProvider>{children}</ExamVisionProvider>
      </body>
    </html>
  );
}
