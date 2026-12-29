import { notFound } from 'next/navigation'
import { published } from '../../../../lib/public.mjs'
import Wordmark from '../../../Wordmark'

export const dynamic = 'force-dynamic'
const image = (src) => src.replace('/api/media/', '/api/public-image/')
export default async function PublicPortfolio({ params }) {
  const { kind, id } = await params
  if (!['post', 'profile'].includes(kind)) notFound()
  const data = await published(kind, id)
  if (!data) notFound()
  const { post, owner, portfolio } = data
  const open = `/?join=1#${post ? `post/${post.id}` : `profile/${owner.id}`}`
  return (
    <div className="shared-page stack">
      <header className="between">
        <Wordmark variant="share" href="/" />
        <a className="btn primary" href={open}>
          Open in app
        </a>
      </header>
      {owner.cover && !post && (
        <div className="cover">
          <img src={image(owner.cover)} alt="" />
        </div>
      )}
      <a className="row" href={'/share/profile/' + owner.handle}>
        {owner.avatar && (
          <img width="70" height="70" style={{ borderRadius: '50%' }} src={image(owner.avatar)} alt="" />
        )}
        <div>
          <h2>{owner.name}</h2>
          <small>
            @{owner.handle} · {owner.location || owner.role}
          </small>
        </div>
      </a>
      {post ? (
        <section className="detail">
          <div className="detail-photo">
            <img src={image(post.image)} alt={post.alt || post.title} />
          </div>
          <div className="stack">
            <h1>{post.title}</h1>
            <span className="muted">
              {post.style} · {post.placement}
            </span>
            <p>{post.caption}</p>
            {post.synthetic && <small>Synthetic demonstration artwork · fictional profile</small>}
            {post.kind === 'flash' && (
              <h2>
                ${post.price} · ${post.deposit} deposit
              </h2>
            )}
            <a className="btn primary" href={open}>
              View on Backpiece
            </a>
          </div>
        </section>
      ) : (
        <section className="profile-info">
          <p>{owner.bio}</p>
          <p className="muted">{owner.styles.join(' · ')}</p>
          {owner.role === 'artist' && (
            <>
              <strong>{owner.open ? 'Books open' : 'Books closed'}</strong>
              <p>{owner.travel}</p>
              <p>{owner.policies}</p>
            </>
          )}
          <a className="btn primary" href={open}>
            Connect on Backpiece
          </a>
        </section>
      )}
      {post?.sequence?.length > 0 && (
        <>
          <h2>In progress</h2>
          <div className="gallery">
            {post.sequence.map((src, index) => (
              <div key={src} className="artwork">
                <img src={image(src)} alt={`Progress ${index + 1}`} />
              </div>
            ))}
          </div>
        </>
      )}
      {portfolio.length > 0 && (
        <>
          <h2>{post ? 'More from ' + owner.name : 'Portfolio'}</h2>
          <div className="gallery">
            {portfolio.map((p) => (
              <a className="tile" href={'/share/post/' + p.id} key={p.id}>
                <div className="artwork">
                  <img loading="lazy" src={image(p.image)} alt={p.title} />
                </div>
                <div className="between flash-title">
                  <strong>{p.title}</strong>
                  {p.kind === 'flash' && <span>${p.price}</span>}
                </div>
              </a>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
