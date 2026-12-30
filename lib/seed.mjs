import { readFile } from 'node:fs/promises'
import { uid } from './common.mjs'

const people = [
  [
    'artist',
    'Ren Ito',
    'ren.ito',
    'Denver, CO',
    'Japanese,Blackwork',
    'Flow and negative space. Large-scale Japanese work built around the body.',
  ],
  [
    'artist2',
    'Mara Vale',
    'maravale',
    'Portland, OR',
    'Blackwork,Illustrative',
    'Dark folklore, botanical forms and quiet birds.',
  ],
  [
    'artist3',
    'Nico Reyes',
    'nicoreyes',
    'Los Angeles, CA',
    'Traditional,Color',
    'American traditional. Bold lines, warm palettes and designs built to last.',
  ],
  ['artist4', 'June Park', 'june.park', 'Denver, CO', 'Fine line,Botanical', 'A small archive of nature, in ink.'],
  ['artist5', 'Ezra King', 'ezra.king', 'Brooklyn, NY', 'Realism,Black & grey', 'Portraits and studies in light.'],
  [
    'artist6',
    'Inez Flores',
    'inez.flores',
    'Austin, TX',
    'Ornamental,Geometric',
    'Patterns drawn to fit. Freehand and custom ornamental work.',
  ],
  ['artist7', 'Kai Tanaka', 'kai.t', 'Seattle, WA', 'Japanese,Neo-traditional', 'Myth, movement and water.'],
  [
    'artist8',
    'Theo Banks',
    'theobanks',
    'London, UK',
    'Blackwork,Etching',
    'Woodcut textures and creatures in black.',
  ],
  ['artist9', 'Sal Cruz', 'sal.cruz', 'Chicago, IL', 'Traditional,Lettering', 'Walk-ins on Saturdays.'],
  ['artist10', 'Olive Hart', 'olive.ink', 'San Francisco, CA', 'Fine line,Realism', 'Tiny details, big stories.'],
  [
    'collector',
    'Alex Morgan',
    'alex.morgan',
    'Denver, CO',
    'Japanese,Blackwork',
    'Collecting stories, one session at a time.',
  ],
  ['collector2', 'Sam Bell', 'sam.bell', 'Portland, OR', 'Illustrative', 'Building a garden on my arms.'],
  [
    'studio',
    'Still Life Tattoo',
    'stilllife',
    'Denver, CO',
    'Japanese,Fine line',
    'A private studio in the heart of RiNo. By appointment.',
  ],
  [
    'studio2',
    'East Bank Ink',
    'eastbank',
    'Portland, OR',
    'Blackwork,Illustrative',
    'Artist-owned tattoo studio on the east bank.',
  ],
  [
    'studio3',
    'Still House',
    'stillhouse',
    'Austin, TX',
    'Geometric,Ornamental',
    'A quiet, light-filled space for custom tattoos.',
  ],
  ['collector3', 'Emery Diaz', 'emery.d', 'Denver, CO', 'Japanese', 'Working on a leg sleeve inspired by nature.'],
]
const ago = (m) => new Date(Date.now() - m * 60000).toISOString()
export async function catalog() {
  const read = async (path) => JSON.parse(await readFile(path, 'utf8').catch(() => '[]'))
  const all = [...(await read('public/art/catalog.json')), ...(await read('public/flash/catalog.json'))]
  return Object.fromEntries(
    ['work', 'flash', 'portrait', 'studio'].map((kind) => [kind, all.filter((item) => item.kind === kind)]),
  )
}

function artwork(art) {
  const posts = []
  for (const kind of ['work', 'flash']) {
    const flash = kind === 'flash'
    const items = art[kind].filter((item) => !item.src.startsWith('/art/undertow-'))
    for (let i = 0; i < (items.length || 12); i++) {
      const item = items[i] || {}
      const author =
        people[
          (flash
            ? [0, 6, 3, 2, 5, 0, 1, 5, 9, 7, 0, 8]
            : [0, 1, 2, 3, 6, 3, 2, 7, 9, 4, 0, 5, 1, 5, 8, 5, 9, 4, 8, 1, 7, 4, 3, 2])[i] ?? i % 10
        ][0]
      const commentText = [
        'Love the way this wraps.',
        'The shading is incredible.',
        'Beautiful linework!',
        'That contrast.',
        'The detail up close is unreal.',
      ]
      const comments = Array.from({ length: (i % 3) + 1 }, (_, k) => ({
        id: uid(),
        author: people[(i + k + 2) % 10][0],
        text: commentText[(i + k) % 5],
        created: ago(4 + i * 90 + k),
      })).filter((c) => c.author !== author)
      const title = item.title || (flash ? 'Available design' : 'Untitled')
      const captions = [
        'A final pass on the shadows. Thanks for trusting me with this one.',
        'Drawn to follow the movement of the body.',
        'A little color from the studio this week.',
        'Fine details from a quiet morning.',
        'Last session, a few days settled.',
        'A closer look at the texture.',
      ]
      posts.push({
        id: `${kind}${i + 1}`,
        author,
        title,
        synthetic: true,
        caption: flash ? 'From my latest flash sheet. Placement flexible.' : captions[i % 6],
        image: item.src || '/og.jpg',
        style: item.style || people[i % 10][4].split(',')[0],
        placement: item.placement || 'Forearm',
        subject: item.subject || title,
        alt: item.alt || title,
        kind: flash ? 'flash' : i % 6 === 4 ? 'healed' : i % 6 === 5 ? 'progress' : 'work',
        price: flash ? [550, 420, 380, 275, 450, 600][i % 6] : 0,
        deposit: flash ? 100 : 0,
        exclusive: flash && i % 4 < 2,
        limit: flash ? (i % 4 < 2 ? 1 : i % 4 === 2 ? 3 : 0) : 0,
        size: flash ? ['5–7 in', '4–6 in', '3–5 in'][i % 3] : '',
        likes: people
          .slice(0, 3 + ((i * 5) % 8))
          .map((p) => p[0])
          .filter((id) => id !== author),
        comments,
        created: ago(18 + i * 90),
        privacy: 'public',
      })
    }
  }
  const first = posts.find((p) => p.id === 'work1')
  if (first) first.sequence = art.work.filter((a) => a.src.startsWith('/art/undertow-')).map((a) => a.src)
  return posts
}

export function seedSocial(art) {
  const users = people.map(([id, name, handle, location, styles, bio], i) => {
    const role = id.replace(/\d/g, '')
    const portraitIndex = [0, 2, 1, 5, 4, null, null, null, null, null, 3][i]
    return {
      id,
      name,
      handle,
      synthetic: true,
      role,
      bio,
      location,
      styles: styles.split(','),
      avatar: role === 'studio' ? art.studio[i - 12]?.src || '' : art.portrait[portraitIndex]?.src || '',
      rate: role === 'artist' ? [200, 180, 220, 160, 250][i % 5] : 0,
      open: i !== 7,
      verified: role !== 'collector',
      policies:
        role === 'artist'
          ? 'A deposit holds your date and counts toward your tattoo. Please give 48 hours’ notice to move your appointment. 18+ only.'
          : '',
      travel: i === 0 ? 'Seattle · March 12–16' : i === 1 ? 'Denver · April 3–7' : '',
      followers: people.filter(([other], j) => j !== i && (j + i) % 3 !== 0).map((p) => p[0]),
    }
  })
  const posts = artwork(art)
  for (const p of posts.filter((p) => p.kind !== 'flash')) {
    const owner = users.find((u) => u.id === p.author)
    if (!owner.styles.includes(p.style)) owner.styles.unshift(p.style)
  }
  const saved = posts
    .filter((p) => p.kind !== 'flash')
    .slice(1, 5)
    .map((p) => p.id)
  return {
    users,
    posts,
    uploads: [],
    boards: [
      { id: 'favorites', owner: 'collector', name: 'Sleeve references', privacy: 'private', posts: saved },
      { id: 'linework', owner: 'collector2', name: 'In the details', privacy: 'public', posts: saved.slice(1) },
    ],
    messages: [
      {
        id: uid(),
        from: 'collector',
        to: 'artist',
        text: 'Could we carry the flow up toward the shoulder?',
        created: ago(164),
      },
      {
        id: uid(),
        from: 'artist',
        to: 'collector',
        text: 'Absolutely. I’ll draw the transition on at our next session.',
        created: ago(75),
      },
      {
        id: uid(),
        from: 'artist2',
        to: 'collector',
        text: 'Thanks for the follow, Alex. My books are open again!',
        created: ago(1400),
      },
    ],
    notifications: [
      {
        id: uid(),
        to: 'collector',
        text: 'Mara Vale opened her books',
        route: 'profile/artist2',
        created: ago(240),
      },
    ],
  }
}
