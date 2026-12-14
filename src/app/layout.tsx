import type { Metadata } from "next";
import "./globals.css";
import { ExamVisionProvider } from "@/context/ExamVisionContext";

export const metadata: Metadata = {
  title: "ExamVision AI — Automated Exam Scanning & Rubric Grading Platform",
  description:
    "Full-stack AI exam grading platform with continuous camera page scanning, OpenCV perspective warp, Sentence-Transformer rubrics, and SymPy symbolic math verification.",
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
