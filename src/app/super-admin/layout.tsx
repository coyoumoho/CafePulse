import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin Portal — CafePulse",
  description: "Restricted platform administration area for CafePulse.",
  robots: { index: false, follow: false },
};

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
