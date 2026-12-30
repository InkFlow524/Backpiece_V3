export default {
  distDir: process.env.BACKPIECE_OUTPUT || '.next',
  allowedDevOrigins: ['127.0.0.1'],
  serverExternalPackages: ['@electric-sql/pglite', 'pg', 'sharp'],
  devIndicators: false,
  outputFileTracingIncludes: { '/api/*': ['./public/art/catalog.json', './public/flash/catalog.json'] },
  experimental: { cpus: 3 },
}
