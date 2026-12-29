export const metadata = {
  title: 'Privacy policy',
  description: 'How Backpiece handles information on the public website and in the beta.',
}

export default function PrivacyPage() {
  return (
    <div className="page section legal">
      <p className="kicker">Privacy</p>
      <h1>Privacy policy</h1>
      <p>Last updated 29 December 2026. Operator: Ryan Sander. Contact: ryan@backpiece.app.</p>

      <article>
        <h2>This website</h2>
        <p>
          backpiece.app is the public site for Backpiece. If you send the beta interest form, we
          store your name, email, role, devices, optional note, and the time of the request so we can
          follow up. We do not sell this information. We do not use advertising cookies on this site.
        </p>
        <p>
          Hosting and database providers process form submissions so the site can operate. Email you
          send to ryan@backpiece.app is received through Google Workspace.
        </p>
      </article>

      <article>
        <h2>The Backpiece beta</h2>
        <p>
          The product is a separate evaluation beta. Even in Demo, Backpiece saves activity on a
          server. Use fictional test data only. Do not enter real client, medical, payment, or
          identity documents.
        </p>
        <p>
          Demo uses a workspace tied to a browser cookie. Registration uses an invitation, email,
          password hash, age confirmation, role, display name, and handle. Session cookies keep you
          signed in for up to 30 days. The server uses hashed identifiers derived from network
          addresses and emails to limit repeated requests.
        </p>
      </article>

      <article>
        <h2>What the beta stores</h2>
        <p>
          Backpiece stores profile details, locations, follows, reactions, boards, posts, comments,
          and messages. Registered profiles and public posts can be viewed without signing in by
          default. Messages go to their recipients. Safety reports include a reason and an excerpt
          for moderators.
        </p>
        <p>
          Project participants can share photos, notes, aftercare updates, and appointments. Artists
          can share calendar access with studios. The workspace stores business addresses, test
          transactions, recorded payment methods, invoices, expenses, receipt images, and assistant
          conversations. Uploaded images are resized and re-encoded.
        </p>
      </article>

      <article>
        <h2>Services</h2>
        <p>
          Hosting and database services process these records. If live delivery is later enabled,
          email may go through Resend, SMS through Twilio for approved numbers, and web push through
          standard browser push endpoints. In the native iOS app, Apple Push Notification tokens are
          issued only after you consent. Optional integrations include Stripe for test transaction
          references and OpenAI for selected assistant keywords. Test checkout does not charge a
          card. Apple processes TestFlight activity, crash reports, and feedback.
        </p>
      </article>

      <article>
        <h2>Your choices</h2>
        <p>
          In the beta, Privacy & safety lets you limit visibility, messages, and photo sharing. That
          does not erase an upload or recall copies. Request deletion hides a profile and asks for
          manual review. It does not instantly erase shared records. Inactive demos become eligible
          for cleanup after 30 days without updates.
        </p>
        <p>
          To ask about website form data or beta records, email ryan@backpiece.app. Do not include
          passwords, invitation codes, or private records.
        </p>
      </article>
    </div>
  )
}
