export default {
  serverExternalPackages: ['@electric-sql/pglite','pg','sharp'],
  devIndicators: false,
  outputFileTracingIncludes: { '/api/*': ['./public/art/catalog.json','./public/flash/catalog.json'] },
  experimental: { cpus: 3 }
}
