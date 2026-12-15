import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "react-icons",
      "date-fns",
      "motion/react",
      "recharts",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "usehooks-ts",
    ],
  },
  images: {
    qualities: [80, 100],
    localPatterns: [
      {
        pathname: "/api/files/proxy",
      },
      {
        pathname: "/**",
        search: "",
      },
    ],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
  transpilePackages: [
    "@midday/ai",
    "@midday/api",
    "@midday/cache",
    "@midday/categories",
    "@midday/db",
    "@midday/documents",
    "@midday/email",
    "@midday/encryption",
    "@midday/events",
    "@midday/import",
    "@midday/invoice",
    "@midday/location",
    "@midday/logger",
    "@midday/notifications",
    "@midday/supabase",
    "@midday/ui",
    "@midday/utils",
  ],
  serverExternalPackages: [
    "@react-pdf/renderer",
    "officeparser",
    "pino",
    "pg",
    "unpdf",
  ],
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/((?!api/files/proxy).*)",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
        ],
      },
    ];
  },
};

export default config;
