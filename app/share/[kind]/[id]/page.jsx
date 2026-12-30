import { notFound } from 'next/navigation'
import { published } from '../../../../lib/public.mjs'
import ShareBody from '../../ShareBody'

export const dynamic = 'force-dynamic'

export default async function PublicPortfolio({ params }) {
  const { kind, id } = await params
  if (!['post', 'profile'].includes(kind)) notFound()
  const data = await published(kind, id)
  if (!data) notFound()
  return <ShareBody data={data} />
}