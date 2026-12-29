import { createPrivateKey, sign } from 'node:crypto'
import { connect } from 'node:http2'

const hosts = {
  sandbox: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
let cached

// Keep the provider key and short-lived authorization token server-side.
// Reuse the JWT across dispatches, but never across a credential change.
function credentials(env) {
  const { APNS_KEY_ID: kid, APNS_TEAM_ID: iss, APNS_PRIVATE_KEY: pem } = env
  if (cached && cached.kid === kid && cached.iss === iss && cached.pem === pem) return cached
  if (!/^[A-Z0-9]{10}$/.test(kid) || !/^[A-Z0-9]{10}$/.test(iss) || !pem) return
  try {
    const key = createPrivateKey(pem.replaceAll('\\n', '\n'))
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') return
    cached = { kid, iss, pem, key }
    return cached
  } catch {
    return undefined
  }
}

export function configured(env) {
  return Object.hasOwn(hosts, env.APNS_ENVIRONMENT) && typeof env.APNS_TOPIC === 'string' &&
    env.APNS_TOPIC.length <= 255 && /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(env.APNS_TOPIC) &&
    !!credentials(env)
}

export function validDevice(device, env = process.env) {
  return typeof device?.token === 'string' && /^(?:[0-9a-f]{2}){16,255}$/.test(device.token) &&
    device.topic === env.APNS_TOPIC && device.environment === env.APNS_ENVIRONMENT
}

function authorization(env) {
  const config = credentials(env)
  const iat = Math.floor(Date.now() / 1000)
  if (!config.jwt || iat - config.iat >= 2700 || iat < config.iat) {
    const data = `${encode({ alg: 'ES256', kid: config.kid })}.${encode({ iss: config.iss, iat })}`
    const signature = sign('sha256', Buffer.from(data), { key: config.key, dsaEncoding: 'ieee-p1363' })
    config.jwt = `bearer ${data}.${signature.toString('base64url')}`
    config.iat = iat
  }
  return config.jwt
}

function post(host, headers, body) {
  return new Promise(resolve => {
    const client = connect(host)
    const timer = setTimeout(fail, 8000)
    function finish(result) {
      clearTimeout(timer)
      resolve(result)
      client.destroy()
    }
    function fail() { finish({}) }
    client.once('error', fail)
    client.once('connect', () => {
      try {
        const stream = client.request(headers)
        let status, response = ''
        stream.once('error', fail)
        stream.once('response', headers => { status = headers[':status'] })
        stream.setEncoding('utf8')
        stream.on('data', chunk => {
          response += chunk
          if (response.length > 4096) fail()
        })
        stream.once('end', () => {
          let reason
          try { reason = JSON.parse(response).reason } catch {}
          finish({ status, reason })
        })
        stream.end(body)
      } catch {
        fail()
      }
    })
  })
}

// Only called through the public-network, live-channel gate in providers.
export async function sendApple(job, env, transport) {
  if (!validDevice(job.device, env) || !job.apns_device ||
    (!transport && (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test'))) return 'cancelled'
  const { token, environment, topic } = job.device
  const { status, reason } = await (transport || post)(hosts[environment], {
    ':method': 'POST', ':path': `/3/device/${token}`,
    authorization: authorization(env), 'apns-topic': topic, 'apns-push-type': 'alert',
    'apns-id': job.id, 'apns-expiration': '0', 'content-type': 'application/json',
  }, JSON.stringify({
    aps: { alert: { title: 'Backpiece', body: 'Open Backpiece to check your notifications.' } },
    url: `${env.NOTIFICATIONS_ORIGIN}/#notifications`,
  }))
  if (status === 200) return 'accepted'
  if (status === 410 || (status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(reason))) return 'expired'
  return 'failed'
}
