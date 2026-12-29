// Run offline once, in a private terminal on the owner's own machine.
import { createOwnerCommitmentSync } from './owner-commitment.node.mjs'

const email = process.argv[2]?.trim()
try {
  const { envLine, code } = createOwnerCommitmentSync(email)
  console.log(`Server setting only:\n${envLine}`)
  console.log(`Private invitation (valid 72 hours). Keep offline; do not share:\n${code}`)
} catch {
  console.error('Usage: node lib/privacy/bootstrap.mjs <intended-email>')
  process.exitCode = 1
}