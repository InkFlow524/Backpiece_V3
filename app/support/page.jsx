export const metadata = {
  title: 'Support',
  description: 'Support for the Backpiece website and beta.',
}

export default function SupportPage() {
  return (
    <div className="page section legal">
      <p className="kicker">Support</p>
      <h1>Support</h1>
      <p>
        Email <a href="mailto:ryan@backpiece.app">ryan@backpiece.app</a>. Include your device, OS,
        whether you were in Demo or a registered account, your role, and the steps that failed.
        Remove personal details from screenshots. Do not send passwords, invitation codes, or
        private records.
      </p>

      <article>
        <h2>Start in Demo</h2>
        <p>
          Open Backpiece and use Demo to switch between Collector, Artist, and Studio owner without
          a password. Use fictional records and images you have permission to share. Bookings and
          payments in the evaluation are for testing only.
        </p>
      </article>

      <article>
        <h2>Beta access</h2>
        <p>
          Use the <a href="/beta">beta interest form</a> if you want to be considered. A registered
          account still needs a separate Backpiece invitation for your email. A TestFlight
          invitation installs the native iPhone or iPad app after Apple review. Browser demo needs
          only the hosted app URL.
        </p>
      </article>

      <article>
        <h2>Sign in or recover access</h2>
        <p>
          Under Sign in, choose Forgot password? to use a saved recovery key or an email code if
          email delivery is available. Ask your inviter about expired codes. Codes last 72 hours.
        </p>
      </article>

      <article>
        <h2>Safety</h2>
        <p>
          For unwanted content in the beta, use the item’s safety menu or Privacy & safety → Safety
          to report or block a member.
        </p>
      </article>
    </div>
  )
}
