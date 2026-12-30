import './wordmark.css'

export default function Wordmark({ variant = 'header', onHome, href }) {
  const className = `bp-wordmark bp-wordmark--${variant}`
  const logo = (
    <img
      className={onHome || href ? undefined : className}
      src="/brand/wordmark.svg"
      width="522"
      height="120"
      alt="Backpiece"
    />
  )

  if (onHome)
    return (
      <button type="button" className={className} aria-label="Backpiece home" onClick={onHome}>
        {logo}
      </button>
    )
  if (href)
    return (
      <a className={className} aria-label="Backpiece home" href={href}>
        {logo}
      </a>
    )
  return logo
}
