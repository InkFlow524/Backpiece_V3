// Shared, fixed copy only. No user-authored message, title, medical or financial
// information belongs in a lock-screen notification or external delivery log.
export const channels = { inbox: 'In-app', email: 'Email', sms: 'SMS', push: 'Web push' }
export const topics = {
  bookings: 'Requests & booking changes',
  reminders: 'Upcoming visits',
  payments: 'Deposits, payments & balances',
  messages: 'New messages',
  projects: 'Project updates',
  care: 'Aftercare & healed photos',
  waitlist: 'Waitlist openings',
  flash: 'New flash from artists I follow',
}
export const templates = {
  request: ['bookings', 'New booking request', 'Review the request and respond in Backpiece.'],
  confirmed: ['bookings', 'Booking confirmed', 'Open your project to review the details.'],
  changed: ['bookings', 'Appointment changed', 'Check the latest time in your calendar.'],
  cancelled: ['bookings', 'Booking cancelled', 'Your calendar has been updated.'],
  consult: ['reminders', 'Consultation coming up', 'Check the time and bring your references.'],
  appointment: ['reminders', 'Appointment coming up', 'Check your calendar and review any preparation notes.'],
  deposit: ['payments', 'Deposit requested', 'Review your quote and deposit in Backpiece.'],
  payment: ['payments', 'Payment update', 'Your project ledger has been updated.'],
  balance: ['payments', 'Balance to review', 'Check your remaining balance in Backpiece.'],
  message: ['messages', 'New message', 'Open Backpiece to read and reply.'],
  project: ['projects', 'Project updated', 'Open your project to see what changed.'],
  waitlist: ['waitlist', 'A spot opened up', 'Check your waitlist. A time may be available.'],
  flash: ['flash', 'New flash available', 'An artist you follow has shared a design.'],
  aftercare: ['care', 'Aftercare instructions', 'Open your project to review your artist’s instructions.'],
  checkin: ['care', 'Aftercare check-in', 'Review your care plan and contact your artist with questions.'],
  healed: ['care', 'How did it heal?', 'If you’re ready, share a healed photo privately with your artist.'],
  verification: ['account', 'Verify your email', 'Use this one-time code to verify your Backpiece email.'],
  recovery: ['account', 'Reset your password', 'Use this one-time code to recover access to Backpiece.'],
}

export function renderNotice(kind, startsAt, zone) {
  const [, title, body] = templates[kind]
  const when = startsAt && ['appointment', 'consult', 'confirmed', 'changed'].includes(kind)
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: zone, weekday: 'short', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }).format(new Date(startsAt))
    : ''
  return { title, body: when ? `${when}. ${body}` : body }
}
