import '@fontsource-variable/manrope'
import '@fontsource-variable/oswald'
import './globals.css'

export const viewport = { themeColor: '#101010', viewportFit: 'cover' }
export const metadata = {
  title: 'Backpiece — Tattoo network',
  description: 'Collect inspiration, discover flash and follow your tattoo from consultation to healed.',
  icons: {
    icon: [
      { url: '/brand/favicon.svg', type: 'image/svg+xml', sizes: 'any' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: '/brand/apple-touch-icon.png',
  },
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Backpiece',
    statusBarStyle: 'black-translucent',
  },
}
export default function Layout({ children }) {
  return (
    <html lang="en">
      <head>
        <meta property="og:title" content="Backpiece" />
        <meta property="og:image" content="/og.jpg" />
        <meta property="og:image:type" content="image/jpeg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
      </head>
      <body>{children}</body>
    </html>
  )
}
