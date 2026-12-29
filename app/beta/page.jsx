import BetaForm from './BetaForm'

export const metadata = {
  title: 'Beta interest',
  description: 'Request Backpiece beta access.',
}

export default function BetaPage() {
  return (
    <div className="page section">
      <p className="kicker">Beta interest</p>
      <h1>Ask to join the Backpiece beta.</h1>
      <p className="lede">
        This form records interest. It does not create an account or send a TestFlight invite.
        Registered access still requires a separate invitation. We use these details only to follow
        up about the beta.
      </p>
      <div className="form-card" style={{ marginTop: 28, maxWidth: 640 }}>
        <BetaForm />
      </div>
    </div>
  )
}
