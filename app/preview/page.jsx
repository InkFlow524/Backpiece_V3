export const metadata = {
  title: 'iPhone and iPad',
  description: 'Backpiece V3 previews on iPhone and iPad.',
}

export default function PreviewPage() {
  return (
    <div className="page wide section">
      <p className="kicker">iPhone and iPad</p>
      <h1>The same workspace, fitted to the device.</h1>
      <p className="lede">
        Backpiece V3 runs in the browser and in a native iPhone and iPad shell. Phone layouts keep
        the dock and menu close at hand. iPad layouts keep the feed, workspace, and project views
        open in landscape and portrait. These screens are from the current V3 evaluation build, using
        the fictional demo catalog.
      </p>

      <div className="devices" style={{ marginTop: 40 }}>
        <figure className="device phone">
          <div className="screen">
            <img src="/screens/iphone-feed.webp" alt="Collector home feed on iPhone" />
          </div>
          <figcaption className="caption">iPhone · Home</figcaption>
        </figure>
        <figure className="device pad">
          <div className="screen">
            <img src="/screens/ipad-workspace.webp" alt="Artist workspace on iPad" />
          </div>
          <figcaption className="caption">iPad · Artist workspace</figcaption>
        </figure>
      </div>

      <div className="grid-2" style={{ marginTop: 36 }}>
        <figure className="device phone">
          <div className="screen">
            <img src="/screens/iphone-flash.webp" alt="Flash catalog on iPhone" />
          </div>
          <figcaption className="caption">iPhone · Flash</figcaption>
        </figure>
        <figure className="device pad">
          <div className="screen">
            <img src="/screens/ipad-projects.webp" alt="Project timeline on iPad" />
          </div>
          <figcaption className="caption">iPad · Projects</figcaption>
        </figure>
      </div>

      <div className="grid-3" style={{ marginTop: 36 }}>
        <article className="card">
          <h3>iPhone</h3>
          <p>
            Portrait and landscape. Camera and photo library for posts, projects, and receipts.
            Calendar export opens the system editor. External links open in Safari.
          </p>
        </article>
        <article className="card">
          <h3>iPad</h3>
          <p>
            All four orientations. The same collector, artist, and studio roles, with room for the
            feed and workspace side by side on a wide screen.
          </p>
        </article>
        <article className="card">
          <h3>Beta install</h3>
          <p>
            Native testing uses TestFlight after Apple review. A Backpiece invitation is still
            required for a registered account. Browser demo needs only the hosted app URL.
          </p>
        </article>
      </div>
    </div>
  )
}
