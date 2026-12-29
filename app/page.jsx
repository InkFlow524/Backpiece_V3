export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div>
          <p className="kicker">Backpiece V3 · Beta</p>
          <h1>The work, the booking, and the studio in one place.</h1>
          <p className="lede">
            Backpiece is a tattoo network and studio workspace. Collectors discover flash and follow a
            piece from consultation to healed. Artists run clients, sessions, and the books. Studios
            keep a roster and the calendars artists choose to share.
          </p>
          <div className="actions">
            <a className="btn primary" href="/beta">
              Request beta access
            </a>
            <a className="btn ghost" href="/product">
              See the product
            </a>
          </div>
        </div>
        <div className="hero-art">
          <img className="main" src="/art/undertow.webp" alt="Demonstration tattoo artwork from the Backpiece catalog" />
          <img className="float one" src="/flash/06-koi.webp" alt="Flash illustration from the Backpiece demo collection" />
          <img className="float two" src="/art/portrait-01.webp" alt="Fictional artist portrait used in the Backpiece demo" />
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <p className="kicker">Who it is for</p>
            <h2>Three sides of the same piece.</h2>
          </div>
          <p>
            Demo mode lets you switch between Collector, Artist, and Studio owner. Registered beta
            accounts stay invite-only and keep one role.
          </p>
        </div>
        <div className="roles">
          <article className="role">
            <h3>Collector</h3>
            <p>
              Browse the feed, discover artists and studios, save boards, claim flash, book sessions,
              track Hour Bank time, and keep aftercare with the project.
            </p>
          </article>
          <article className="role">
            <h3>Artist</h3>
            <p>
              Publish flash and portfolio work, manage consultations and projects, record sessions,
              and review finance, reports, and the workspace assistant.
            </p>
          </article>
          <article className="role">
            <h3>Studio</h3>
            <p>
              Keep a studio page, invite artists, and work only the calendars an artist has shared.
              Studio finance stays at the aggregate level.
            </p>
          </article>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <p className="kicker">Flash and portfolio</p>
            <h2>Work you can actually follow.</h2>
          </div>
          <p>
            Artists publish flash with price, deposit, and edition limits. Collectors claim from the
            post, then carry the same project through booking, sessions, and healing.
          </p>
        </div>
        <div className="flash-row">
          <img src="/flash/01-atlas.webp" alt="Atlas flash illustration" />
          <img src="/flash/04-panther.webp" alt="Panther flash illustration" />
          <img src="/flash/06-koi.webp" alt="Koi flash illustration" />
          <img src="/flash/09-medusa.webp" alt="Medusa flash illustration" />
          <img src="/flash/11-peony.webp" alt="Peony flash illustration" />
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <p className="kicker">On the devices you already carry</p>
            <h2>iPhone and iPad previews.</h2>
          </div>
          <a className="btn" href="/preview">
            Open device previews
          </a>
        </div>
        <div className="devices">
          <figure className="device phone">
            <div className="screen">
              <img src="/screens/iphone-feed.webp" alt="Backpiece collector feed on iPhone" />
            </div>
            <figcaption className="caption">iPhone · collector feed</figcaption>
          </figure>
          <figure className="device pad">
            <div className="screen">
              <img src="/screens/ipad-workspace.webp" alt="Backpiece artist workspace on iPad" />
            </div>
            <figcaption className="caption">iPad · artist workspace</figcaption>
          </figure>
        </div>
      </section>

      <section className="section">
        <div className="form-card">
          <p className="kicker">Closed beta</p>
          <h2>Tell us you want in.</h2>
          <p className="lede">
            Backpiece is in beta. Registered accounts need an invitation. Leave your details and we
            will follow up at the email you provide. Questions go to{' '}
            <a href="mailto:ryan@backpiece.app">ryan@backpiece.app</a>.
          </p>
          <div className="actions">
            <a className="btn primary" href="/beta">
              Open the beta form
            </a>
            <a className="btn ghost" href="/support">
              Support
            </a>
          </div>
        </div>
      </section>
    </>
  )
}
