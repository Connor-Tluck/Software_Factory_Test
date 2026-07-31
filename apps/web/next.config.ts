import type { NextConfig } from "next";

const config: NextConfig = {
  // @swf/contracts ships as a workspace package compiled to ESM; transpiling it
  // here keeps the browser bundle from choking on its `.js` extension imports.
  transpilePackages: ["@swf/contracts"],
  experimental: {
    // The daemon proxy streams Server-Sent Events, which must not be buffered.
    proxyTimeout: 0,
  },
};

export default config;
