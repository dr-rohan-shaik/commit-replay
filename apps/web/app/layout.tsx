import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Commit Replay — Re-live your repository's history",
  description:
    "Turn any GitHub repository's commit history into an interactive, replayable story. Watch codebases evolve commit by commit.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
