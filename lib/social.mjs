import { checkImage, message, notify, now, text, uid } from './common.mjs'

export function newUser(a) {
  const name = text(a.name, 60),
    role = a.role
  if (!['artist', 'collector', 'studio'].includes(role)) throw Error('Choose an account type.')
  return {
    id: uid(),
    name,
    role,
    handle: handle(a.handle),
    bio: '',
    avatar: '',
    location: text(a.location, 80, true),
    styles: [],
    rate: role === 'artist' ? 180 : 0,
    open: true,
    verified: false,
    followers: [],
    policies: '',
    travel: '',
  }
}
function handle(h) {
  if (!/^[a-z0-9_.]{3,30}$/i.test(text(h, 30))) throw Error('Use 3–30 letters, numbers, periods or underscores.')
  return h.trim().toLowerCase()
}
function amount(n, min = 0, max = 100000) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error(`Enter a whole number from ${min} to ${max}.`)
  return n
}
const toggle = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key])
const canSee = (s, p, me) =>
  p.author === me.id ||
  p.privacy === 'public' ||
  (p.privacy === 'followers' && s.users.find((u) => u.id === p.author)?.followers.includes(me.id))

export function viewSocial(s, me) {
  const posts = s.posts
    .filter((p) => canSee(s, p, me))
    .map(({ claimedBy, ...p }) => ({
      ...p,
      claimedBy: claimedBy === me.id ? me.id : claimedBy ? 'reserved' : undefined,
    }))
  const ids = new Set(posts.map((p) => p.id))
  return {
    users: s.users,
    posts,
    boards: s.boards
      .filter((b) => b.privacy === 'public' || b.owner === me.id)
      .map((b) => ({ ...b, posts: b.posts.filter((id) => ids.has(id)) })),
    messages: s.messages.filter((m) => m.from === me.id || m.to === me.id),
    notifications: s.notifications.filter((n) => n.to === me.id).slice(0, 150),
  }
}

export function actSocial(s, me, a) {
  const target = s.users.find((u) => u.id === a.user && u !== me)
  const post = s.posts.find((p) => p.id === a.id && canSee(s, p, me))
  const board = s.boards.find((b) => b.id === a.board && b.owner === me.id)
  const ping = (to, msg, route) => {
    if (to !== me.id) notify(s, to, `${me.name} ${msg}`, route)
  }
  switch (a.type) {
    case 'editProfile': {
      const h = handle(a.handle)
      if (s.users.some((u) => u !== me && u.handle === h)) throw Error('That handle is taken.')
      Object.assign(me, {
        name: text(a.name, 60),
        handle: h,
        location: text(a.location, 80, true),
        bio: text(a.bio, 500, true),
        styles: text(a.styles, 200, true)
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 10),
        travel: text(a.travel, 300, true),
        policies: text(a.policies, 1000, true),
        open: !!a.open,
        rate: me.role === 'artist' ? amount(a.rate, 1, 5000) : 0,
        avatar: a.avatar === me.avatar ? me.avatar : checkImage(s, me, a.avatar),
        cover: a.cover === me.cover ? me.cover : checkImage(s, me, a.cover),
      })
      return { message: 'Profile updated' }
    }
    case 'follow':
      if (!target) break
      target.followers = toggle(target.followers, me.id)
      if (target.followers.includes(me.id)) ping(target.id, 'followed you', `profile/${me.id}`)
      return {}
    case 'notifyRead':
      s.notifications
        .filter((n) => n.to === me.id && (!a.route || n.route === a.route))
        .forEach((n) => (n.read = true))
      return {}
    case 'send':
      if (!target) break
      message(s, me.id, target.id, text(a.text, 3000, !!a.image), checkImage(s, me, a.image))
      return {}
    case 'create': {
      if (!['work', 'flash', 'progress', 'healed'].includes(a.kind)) break
      if (!['public', 'private', 'followers'].includes(a.privacy)) break
      if (!a.image || !a.consent) throw Error('Upload your photo and confirm permission to share it.')
      const flash = a.kind === 'flash',
        id = uid()
      if (flash && me.role !== 'artist') throw Error('Only artists can offer flash.')
      if (a.credit && !s.users.some((u) => u.id === a.credit && u.role === 'artist')) break
      const p = {
        id,
        author: me.id,
        title: text(a.title, 90),
        kind: a.kind,
        image: checkImage(s, me, a.image),
        caption: text(a.caption, 1200, true),
        style: text(a.style, 60),
        placement: text(a.placement, 60),
        credit: a.credit || '',
        privacy: a.privacy,
        created: now(),
        likes: [],
        comments: [],
        price: 0,
        deposit: 0,
        exclusive: false,
      }
      if (flash)
        Object.assign(p, {
          price: amount(a.price, 1),
          deposit: amount(a.deposit, 1, a.price),
          size: text(a.size, 40),
          exclusive: a.limit === 1,
          limit: amount(a.limit, 0, 1000),
        })
      if (a.sequence) {
        const project = s.projects.find((item) => item.id === a.project && item.artist === me.id)
        if (!project || flash || !Array.isArray(a.sequence) || a.sequence.length > 20)
          throw Error('Choose up to 20 of your progress photographs.')
        const approved = new Set([
          ...project.sessions.map((item) => item.image),
          ...project.materials
            .filter((m) => !m.private && m.author === me.id && m.kind === 'progress')
            .map((item) => item.image),
        ])
        p.sequence = [...new Set(a.sequence)].map((src) => {
          if (!src || !approved.has(src)) throw Error('This photograph cannot be shared.')
          return checkImage(s, me, src)
        })
      }
      s.posts.unshift(p)
      if (p.credit && p.privacy === 'public') ping(p.credit, 'credited you in a post', `post/${id}`)
      return { id, message: flash ? 'Flash published' : 'Work saved to your profile' }
    }
    case 'visibility':
      if (!post || post.author !== me.id || !['public', 'followers', 'private'].includes(a.privacy)) break
      post.privacy = a.privacy
      return { message: 'Visibility updated' }
    case 'like':
      if (!post) break
      post.likes = toggle(post.likes, me.id)
      if (post.likes.includes(me.id)) ping(post.author, 'liked your work', `post/${post.id}`)
      return {}
    case 'comment':
      if (!post) break
      post.comments.push({ id: uid(), author: me.id, text: text(a.text, 700), created: now() })
      ping(post.author, 'commented on your work', `post/${post.id}`)
      return {}
    case 'board': {
      const b = {
        id: uid(),
        name: text(a.name, 60),
        privacy: a.privacy === 'public' ? 'public' : 'private',
        owner: me.id,
        posts: post ? [post.id] : [],
      }
      s.boards.unshift(b)
      return { id: b.id, message: post ? 'Saved to new board' : 'Board created' }
    }
    case 'boardEdit':
      if (!board) break
      board.name = text(a.name, 60)
      board.privacy = a.privacy === 'public' ? 'public' : 'private'
      return { message: 'Board updated' }
    case 'save':
      if (!post || !board) break
      board.posts = toggle(board.posts, post.id)
      return { message: `${board.posts.includes(post.id) ? 'Saved to' : 'Removed from'} ${board.name}` }
  }
  throw Error('This action is unavailable.')
}
