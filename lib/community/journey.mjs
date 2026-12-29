// This runs on the viewer's already-filtered state. Do not duplicate private
// project data on the server or persist a recap that outlives a withdrawal.
export function tattooJourney(s, me) {
  const available = new Set(s.community.controls.filter((v) => v.available).map((v) => v.project))
  const events = []
  for (const p of s.projects) {
    if (!available.has(p.id) || p[me.role] !== me.id) continue
    const base = { title: p.title, style: p.style, target: 'project/' + p.id }
    const add = (kind, created, image) => events.push({ ...base, kind, created, image })
    const materials = p.materials.filter((m) => !m.private && m.image && m.kind !== 'reference')
    const completion = p.status === 'completed'
      ? (p.timeline.find((v) => v.title === 'Project completed')?.created ?? p.sessions.at(-1)?.created ?? p.created)
      : null
    const finished = completion && materials.find((m) => m.kind === 'work')
    if (completion) add('completed', completion, finished?.image)
    for (const session of p.sessions) add('session', session.created, session.image === finished?.image ? '' : session.image)
    for (const m of materials) {
      if (m === finished || (m.kind === 'progress' && p.sessions.some((t) => t.image === m.image))) continue
      add(m.kind, m.created, m.image)
    }
  }
  const recorded = new Set(events.map((item) => item.image))
  for (const post of s.posts) {
    if (post.author !== me.id || !post.image || post.kind === 'flash' || recorded.has(post.image)) continue
    recorded.add(post.image)
    events.push({
      title: post.title, style: post.style, target: 'post/' + post.id,
      kind: post.kind, created: post.created, image: post.image,
    })
  }
  return events.sort((a, b) => b.created.localeCompare(a.created))
}

export function annualRecap(events, year) {
  const items = events.filter((v) => new Date(v.created).getFullYear() === year)
  const count = (kind) => items.filter((v) => v.kind === kind).length
  return {
    items,
    sessions: count('session'),
    completed: count('completed'),
    healed: count('healed'),
    styles: [...new Set(items.map((v) => v.style?.trim()).filter(Boolean))],
  }
}
