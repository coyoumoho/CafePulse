import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  async rewrites() {
    return [
      // Dedicated PUBLIC CUSTOMER MENU route.
      //
      // Every table QR code encodes `<origin>/menu?cafe=<slug>&table=<N>`.
      // The rewrite maps it onto the single SPA page ("/"), preserving the
      // query string — page.tsx parses `?cafe=&table=` from
      // window.location.search and renders the isolated customer menu view
      // directly (no admin/staff surface is ever reachable from this URL).
      // The bare `/?cafe=<slug>&table=<N>` form keeps working as before.
      { source: "/menu", destination: "/" },
    ];
  },
};

export default nextConfig;
