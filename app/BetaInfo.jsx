import Wordmark from './Wordmark'

export const infoTitles = { privacy: 'Privacy notice', support: 'Beta support' }

const DEFAULT_OPERATOR = 'Ryan Sander'
const DEFAULT_SUPPORT_EMAIL = 'ryan@backpiece.app'

function Contact() {
  // Public defaults when the host does not inject NEXT_PUBLIC_* at build time; env still wins when set.
  const operator = process.env.NEXT_PUBLIC_BACKPIECE_OPERATOR?.trim() || DEFAULT_OPERATOR
  const email = process.env.NEXT_PUBLIC_BACKPIECE_SUPPORT_EMAIL?.trim() || DEFAULT_SUPPORT_EMAIL
  return (
    <section>
      <h2>Contact</h2>
      <p>Beta operator: {operator}</p>
      <p>Support and privacy questions: {email}</p>
      <p className="muted">Do not include passwords, invitation codes or private records in email.</p>
    </section>
  )
}

function PrivacyNotice() {
  return (
    <>
      <p>Use fictional test data only. Even in Demo, Backpiece saves your activity on a server, not just on your device. Don’t enter real client, medical, payment or identity documents.</p>
      <section>
        <h2>Accounts and security</h2>
        <p>Demo uses a separate workspace tied to a browser cookie. Registration uses an invitation, email, password hash, age confirmation, role, display name and handle. Session cookies keep you signed in. The server uses hashed identifiers derived from network addresses and emails to limit repeated requests.</p>
      </section>
      <section>
        <h2>What you share</h2>
        <p>Backpiece stores profile details, locations, follows, reactions, boards, posts, comments and messages to show your network and connect members. Registered profiles and public posts can be viewed without signing in by default. Messages go to their recipients. Safety reports include your reason and an excerpt for moderators.</p>
        <p>Project participants can share photos, notes, aftercare updates and appointments. Artists can share calendar access with studios. The workspace stores business addresses, test transactions, payment methods you record, invoices, expenses, receipt images and assistant conversations for planning and reports. Uploaded images are resized and re-encoded. Text posts and messages are checked for severe harassment phrases; moderators can hide reported posts, photos and members.</p>
      </section>
      <section>
        <h2>Services and exports</h2>
        <p>The hosting and database services process these records. Backpiece stores reminder settings, time zones and notification activity on the server when you use the app. If the operator enables live delivery, email may go through Resend, SMS through Twilio for approved numbers, and web push through standard browser push endpoints (which may include Apple’s web push hostname). In the native iOS app, Apple Push Notification device tokens are issued only after you consent in the system UI; the shell keeps a local account binding and passes the token to the web layer — nothing is sent to our server unless the hosted app records it. Notification previews don’t send messages.</p>
        <p>Optional integrations include Stripe for test transaction references and amounts, and OpenAI for selected assistant keywords and report context. Test checkout does not charge a card. Calendar links and files you choose to share can disclose information to their recipients. Apple processes TestFlight activity, crash reports and feedback and shares beta information with the developer.</p>
      </section>
      <section>
        <h2>Visibility and deletion</h2>
        <p>In Privacy &amp; safety → Visibility, choose Members only to disable public links, limit messages or withdraw photo sharing. This doesn’t erase the upload or recall copies. Change delivery permissions in Notifications.</p>
        <p>Session cookies last up to 30 days. Inactive demos become eligible for cleanup after 30 days without updates and no remaining session. Signing out or removing the app doesn’t delete server records.</p>
        <p>Privacy &amp; safety → Account → Request deletion hides your profile immediately and shows status (requested → reviewing → completed). A designated moderator must approve erasure; you can cancel before completion. Erasure removes profile and social content; anonymized project payment records needed for studio bookkeeping may remain. This beta does not publish a fixed deletion timeline or guaranteed human response time.</p>
        <p>New member photo posts are reviewed before they appear on the public feed or share links. Text is screened for severe harassment; moderators handle reports, blocks and takedowns in Privacy → Review (evaluator access only).</p>
      </section>
    </>
  )
}

function Support() {
  return (
    <>
      <section>
        <h2>Start in Demo</h2>
        <p>Connect to the internet and open Backpiece. Use Demo to switch between Collector, Artist and Studio owner without a password. Use fictional records and images you have permission to share. Bookings and payments are for testing only.</p>
      </section>
      <section>
        <h2>Sign in or recover access</h2>
        <p>A TestFlight invitation installs the app. A registered account requires a separate Backpiece code for your email and confirmation that you’re at least 18. Ask your inviter about expired codes. Under Sign in, choose Forgot password? to use a saved recovery key or an email code if available.</p>
      </section>
      <section>
        <h2>Report a problem</h2>
        <p>For unwanted content, use the item’s safety menu or Privacy &amp; safety → Safety to report or block a member. For a bug, include your device model, OS, build number, role and steps to reproduce. Remove personal details from screenshots.</p>
      </section>
    </>
  )
}

export function InfoContent({ topic }) {
  return (
    <div className="stack" style={{ overflowWrap: 'anywhere' }}>
      {topic === 'privacy' ? <PrivacyNotice /> : <Support />}
      <Contact />
    </div>
  )
}

export default function InfoPage({ topic }) {
  const other = topic === 'privacy' ? 'support' : 'privacy'
  return (
    <article className="stack" style={{
      maxWidth: 680, margin: 'auto', fontSize: 16, gap: 24,
      padding: 'calc(28px + env(safe-area-inset-top)) 24px calc(48px + env(safe-area-inset-bottom))',
    }}>
      <Wordmark variant="auth" />
      <nav className="row wrap" aria-label="Backpiece">
        <a href="/" className="btn" rel="noreferrer">Back to Backpiece</a>
        <a href={`/${other}`} className="btn ghost" rel="noreferrer">{infoTitles[other]}</a>
      </nav>
      <h1>{infoTitles[topic]}</h1>
      <InfoContent topic={topic} />
    </article>
  )
}
