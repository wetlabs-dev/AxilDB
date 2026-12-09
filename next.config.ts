import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // OAuth redirect URIs and state are opaque: preserve query bytes through middleware.
  skipMiddlewareUrlNormalize: true,
  serverExternalPackages: ['pdfkit', 'fontkit', 'restructure'],
  experimental: {
    cpus: 1,
    webpackMemoryOptimizations: true,
    serverActions: {
      bodySizeLimit: '25mb',
    },
  },
}

export default nextConfig
