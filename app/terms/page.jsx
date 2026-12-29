export const metadata = {
  title: 'Terms',
  description: 'Terms for the Backpiece website and beta.',
}

export default function TermsPage() {
  return (
    <div className="page section legal">
      <p className="kicker">Terms</p>
      <h1>Terms of use</h1>
      <p>Last updated 29 December 2026. These terms are between you and Ryan Sander, operating Backpiece.</p>

      <article>
        <h2>The website</h2>
        <p>
          backpiece.app describes the Backpiece beta and collects interest. The site is provided as
          is. Product details describe the current V3 evaluation build and may change as the beta
          continues.
        </p>
      </article>

      <article>
        <h2>Beta access</h2>
        <p>
          Backpiece is beta software. Demo is for evaluation with fictional data. A registered
          account requires an invitation, a matching email, and confirmation that you are at least
          18. A TestFlight invitation, when offered, installs the native app and does not replace
          the Backpiece invitation.
        </p>
      </article>

      <article>
        <h2>Acceptable use</h2>
        <p>
          Do not upload work you do not have permission to share. Do not harass other members, probe
          the service, or attempt to access another person’s account or private records. Do not use
          the beta for real client, medical, or payment documents.
        </p>
      </article>

      <article>
        <h2>Payments and bookings</h2>
        <p>
          In the current evaluation, checkout is simulated unless the operator later enables a
          payment provider. Test checkout does not charge a card. Calendar export is a one-time
          file or link, not an ongoing sync.
        </p>
      </article>

      <article>
        <h2>No warranty</h2>
        <p>
          The website and beta are provided without warranties of uninterrupted service, fitness for
          a particular purpose, or error-free operation. To the extent permitted by law, Backpiece is
          not liable for lost data, lost bookings, or indirect damages arising from beta use.
        </p>
      </article>

      <article>
        <h2>Contact</h2>
        <p>
          Questions about these terms: <a href="mailto:ryan@backpiece.app">ryan@backpiece.app</a>.
        </p>
      </article>
    </div>
  )
}
