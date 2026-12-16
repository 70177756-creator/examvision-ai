import type { Metadata } from "next";
import "./globals.css";
import { ExamVisionProvider } from "@/context/ExamVisionContext";

export const metadata: Metadata = {
  title: "ExamVision AI — Smart Exam Scanning & Grading",
  description:
    "Create exams, scan handwritten student answer sheets with your camera, review flagged answers, and download PDF marksheets and Excel class reports.",
  icons: {
    icon: "/logo-256.png",
    shortcut: "/logo-256.png",
    apple: "/logo-256.png",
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
