export const metadata = {
  title: 'Product',
  description: 'What Backpiece V3 includes for collectors, artists, and studios.',
}

const features = [
  [
    'Discovery and flash',
    'Home, Discover, Flash, Saved boards, Studios, and Community. Search tattoos, artists, and studios. Artists publish flash with price, deposit, and edition limits. Collectors claim flash from the post.',
  ],
  [
    'Projects',
    'A piece moves from consultation and deposit through sessions, revisions, progress photos, and healed work. Participants share the timeline that belongs to that project.',
  ],
  [
    'Scheduling',
    'Book, move, and cancel appointments with conflict checks. Export a one-time calendar file or Google Calendar link. Backpiece does not keep an ongoing calendar sync.',
  ],
  [
    'Hour Bank',
    'Collectors can buy prepaid time for a project. Artists record sessions and apply those hours. The ledger stays attached to the piece.',
  ],
  [
    'Artist workspace',
    'Overview, clients, waitlist, and reminders. Artists see month cash and unpaid amounts, active projects, booking requests, and follow-ups.',
  ],
  [
    'Finance and reports',
    'Artists keep a project ledger, expenses, and commercial documents, with downloadable reports. Studios see aggregates and a smaller report set. Collectors do not get a Finance tab.',
  ],
  [
    'Assistant',
    'Artists can ask about finance, calendar, and clients. Figures are computed on the server. Without an optional language-model key, the assistant uses local rules.',
  ],
  [
    'Studio roster',
    'Studio owners keep a studio page, invite artists, and manage appointments only on calendars an artist has shared.',
  ],
  [
    'Privacy and safety',
    'Visibility controls, report and block, and a deletion request that is reviewed by hand. Public profile and post links work when the member leaves them public.',
  ],
]

export default function ProductPage() {
  return (
    <div className="page wide section">
      <p className="kicker">Product overview</p>
      <h1>Built around the tattoo, not a generic booking form.</h1>
      <p className="lede">
        Backpiece V3 is an evaluation beta. Demo checkout is simulated. Live card charges, outbound
        email, SMS, and push delivery stay off unless the operator later enables those services.
        Registered accounts are invite-only and for people 18 or older.
      </p>

      <div className="grid-3" style={{ marginTop: 36 }}>
        {features.map(([title, copy]) => (
          <article className="card" key={title}>
            <h3>{title}</h3>
            <p>{copy}</p>
          </article>
        ))}
      </div>

      <div className="grid-2" style={{ marginTop: 28 }}>
        <article className="card">
          <h3>Demo</h3>
          <p>
            Open Demo and switch between Collector, Artist, and Studio owner without a password. Each
            browser gets a separate demo workspace. Use fictional records only.
          </p>
        </article>
        <article className="card">
          <h3>Registered beta</h3>
          <p>
            A registered account needs an invitation code for that email, a password, a role, and
            confirmation that you are at least 18. The invitation is sent separately from any
            TestFlight install.
          </p>
        </article>
      </div>
    </div>
  )
}
