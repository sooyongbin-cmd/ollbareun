import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const nextConfig: NextConfig = {
  // Keep the web app manifest in the initial HTML head for installation discovery.
  htmlLimitedBots: /.*/,
  async rewrites() {
    return [
      {
        source: "/.well-known/apple-app-site-association",
        destination: "/api/apple-app-site-association",
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/manager/safty/:path*",
        destination: "/manager/safety/:path*",
        permanent: true,
      },
    ];
  },
};

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV !== "production",
  additionalPrecacheEntries: [{ url: "/offline", revision: "1" }],
});

export default withSerwist(nextConfig);
