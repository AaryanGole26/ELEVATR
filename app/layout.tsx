import "@/shared/styles/elevatr.css";
import "./landing.css";
import type { Metadata, Viewport } from "next";
import { AuthProvider } from "@/shared/auth-context";
import Navbar from "@/shared/components/Navbar";
import Chatbot from "@/shared/components/Chatbot";
import { ToastProvider } from "@/shared/components/ui";

export const metadata: Metadata = {
  title: { default: "Elevatr", template: "%s | Elevatr" },
  description: "Screen resumes against a job description, book and run first-round video interviews, and record decisions in one place."
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b3d2e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <ToastProvider>
            <Navbar />
            <main>{children}</main>
            <Chatbot />
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
