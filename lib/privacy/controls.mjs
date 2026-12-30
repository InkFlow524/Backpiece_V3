import { now, text, uid } from '../common.mjs'
import { disconnectCommunity, withdrawCommunityMedia } from '../community.mjs'
import { completeMemberDeletion } from './deletion.mjs'
import { approvePublicMedia, rejectPublicMedia } from './media-publish.mjs'
import { blocked, canViewPost, canViewProfile, hidden } from '../privacy.mjs'

const requireAdmin = (ctx) => {
  if (!ctx.admin) throw Error('Moderator access required.')
}

function mediaVisible(data, viewer, file) {
  if (!file?.src) return false
  const src = file.src
  if (data.posts?.some((p) => canViewPost(data, viewer, p) && (p.image === src || p.sequence?.includes(src))))
    return true
  const owner = data.users?.find((u) => u.id === file.owner)
  return !!owner && canViewProfile(data, viewer, owner.id) && (owner.avatar === src || owner.cover === src)
}

function reportTarget(data, viewer, kind, id) {
  switch (kind) {
    case 'user': {
      const user = data.users.find((u) => u.id === id && !u.unavailable)
      if (user && canViewProfile(data, viewer, user.id))
        return { subject: user.id, excerpt: `@${user.handle} · ${user.name}` }
      break
    }
    case 'post': {
      const post = data.posts.find((p) => p.id === id)
      if (post && canViewPost(data, viewer, post))
        return { subject: post.author, excerpt: post.title }
      break
    }
    case 'story': {
      const story = data.showcases?.find((p) => p.id === id)
      if (!story?.live || hidden(data, 'story', story.id)) break
      const p = data.projects?.find((item) => item.id === story.project)
      if (!p || blocked(data, viewer, p.artist) || blocked(data, viewer, p.collector)
        || !canViewProfile(data, viewer, p.artist)) break
      return { subject: story.artist, excerpt: story.live.title }
    }
    case 'comment': {
      const comment = data.posts.flatMap((p) => p.comments).find((c) => c.id === id)
      if (comment) return { subject: comment.author, excerpt: comment.text }
      break
    }
    case 'message': {
      const message = data.messages.find((m) => m.id === id)
      if (message && (viewer === message.from || viewer === message.to))
        return { subject: message.from, excerpt: message.text.slice(0, 700) || 'Image message' }
      break
    }
    case 'media': {
      const file = data.uploads?.find((f) => f.id === id && f.purpose !== 'receipt' && !f.withdrawn)
      if (file && mediaVisible(data, viewer, file)) return { subject: file.owner, excerpt: 'Member photo' }
    }
  }
}

function moderate(s, me, a, ctx) {
  requireAdmin(ctx)
  const report = s.reports?.find((r) => r.id === a.id)
  if (!report || [report.subject, report.owner].includes(me.id) ||
    !(report.status === 'open' ? ['hidden', 'dismissed'] : report.status === 'hidden' ? ['restored'] : []).includes(a.status))
    throw Error('This decision is unavailable.')
  const { kind, target } = report
  if (a.status !== 'dismissed') {
    const list = s.moderation ??= []
    let decision = list.find((x) => x.kind === kind && x.target === target)
    if (!decision) {
      decision = { id: uid(), kind, target }
      list.push(decision)
    }
    if (a.status === 'restored' && decision.report !== report.id) throw Error('Review the latest decision.')
    Object.assign(decision, { hidden: a.status === 'hidden', by: me.id, report: report.id, updated: now() })
    if (a.status === 'hidden' && kind === 'media') {
      const file = s.uploads?.find((f) => f.id === target && f.purpose !== 'receipt')
      if (file && !file.withdrawn) {
        file.withdrawn = now()
        withdrawCommunityMedia(s, file.src)
        for (const p of s.posts) {
          if (p.image === file.src || p.sequence?.includes(file.src)) p.privacy = 'private'
        }
      }
    }
  }
  Object.assign(report, { status: a.status, reviewed: now(), reviewer: me.id })
  return { message: 'Decision recorded.' }
}

export function actPrivacy(s, me, a, ctx, projection) {
  switch (a.type) {
    case 'privacy.settings': {
      if (!['members','public'].includes(a.profile) || !['everyone','following','closed'].includes(a.inbox))
        throw Error('Choose an audience and messaging preference.')
      const item = { id: me.id, profile: a.profile, inbox: a.inbox }
      s.privacySettings = [...(s.privacySettings || []).filter((x) => x.id !== me.id), item]
      return { message: 'Privacy preferences saved.' }
    }
    case 'privacy.block': {
      const other = s.users.find((u) => u.id === a.user && u !== me)
      if (!other || !canViewProfile(s, me.id, other.id)) throw Error('Member unavailable.')
      ;(s.blocks ??= []).push({ id: uid(), owner: me.id, user: other.id, label: other.handle, created: now() })
      me.followers = me.followers.filter((id) => id !== other.id)
      other.followers = other.followers.filter((id) => id !== me.id)
      disconnectCommunity(s, me.id, other.id)
      for (const [one, two] of [[me,other],[other,me]]) {
        const studio = s.studios.find((st) => st.id === one.id)
        if (studio) {
          studio.members = studio.members.filter((x) => x.artist !== two.id)
          studio.invitations = studio.invitations.filter((x) => x.artist !== two.id)
        }
        if (s.waitlist) s.waitlist = s.waitlist.filter((w) => w.owner !== one.id || w.client !== two.id)
      }
      return { message: 'Member blocked.' }
    }
    case 'privacy.unblock': {
      s.blocks = (s.blocks || []).filter((b) => b.owner !== me.id || b.user !== a.user)
      return { message: 'Block removed. Follows were not restored.' }
    }
    case 'privacy.withdraw': {
      const file = s.uploads.find((x) => x.owner === me.id && x.id === a.id && x.purpose !== 'receipt')
      if (!file || file.withdrawn) throw Error('Photo unavailable.')
      file.withdrawn = now()
      withdrawCommunityMedia(s, file.src)
      for (const p of s.posts)
        if (p.image === file.src || p.sequence?.includes(file.src)) p.privacy = 'private'
      return { message: 'Sharing withdrawn. Only you can open this upload.' }
    }
    case 'privacy.report': {
      const item = reportTarget(s, me.id, a.kind, a.target)
      if (!item || item.subject === me.id) throw Error('Choose visible content by another member.')
      const reports = s.reports ??= []
      if (reports.some((r) => r.target === a.target && r.kind === a.kind && r.owner === me.id && r.status === 'open'))
        throw Error('Your report is already in review.')
      reports.unshift({ id: uid(), owner: me.id, kind: a.kind, target: a.target,
        ...item, reason: text(a.reason, 500), status: 'open', created: now() })
      return { message: 'Report submitted for review.' }
    }
    case 'privacy.moderate':
      return moderate(s, me, a, ctx)
    case 'privacy.reviewDeletion': {
      requireAdmin(ctx)
      const request = s.deletionRequests?.find((r) => r.id === a.id && r.owner !== me.id && r.status === 'requested')
      if (!request) throw Error('Request unavailable.')
      Object.assign(request, { status: 'reviewing', reviewer: me.id, updated: now() })
      return { message: 'Review started. Approve erasure when retention checks are complete.' }
    }
    case 'privacy.reviewMedia': {
      requireAdmin(ctx)
      if (!['approved', 'rejected'].includes(a.decision)) throw Error('Choose approve or reject.')
      if (a.decision === 'approved') approvePublicMedia(s, a.id, me.id)
      else rejectPublicMedia(s, a.id, me.id)
      return { message: a.decision === 'approved'
        ? 'Photo approved for public feed and share links.'
        : 'Photo rejected and removed from public surfaces.' }
    }
    default:
      throw Error('Unknown privacy action.')
  }
}

export function requestDeletion(s, me, cancel) {
  const list = s.deletionRequests ??= []
  const existing = list.find((r) => r.owner === me.id && r.status !== 'cancelled')
  if (cancel) {
    if (!existing) throw Error('No pending request.')
    Object.assign(existing, { status: 'cancelled', updated: now() })
  } else {
    if (existing) throw Error('Your request is already in review.')
    list.unshift({ id: uid(), owner: me.id, created: now(), status: 'requested' })
    disconnectCommunity(s, me.id)
  }
  return { message: cancel ? 'Deletion request cancelled.' : 'Deletion requested. Profile hidden pending review.' }
}

export async function completeDeletionReview(s, me, a, ctx) {
  requireAdmin(ctx)
  const request = s.deletionRequests?.find((r) => r.id === a.id && r.owner !== me.id && r.status === 'reviewing')
  if (!request) throw Error('Request unavailable.')
  await completeMemberDeletion(ctx.sql, s, request.owner)
  Object.assign(request, { status: 'completed', reviewer: me.id, updated: now() })
  return { message: 'Account erased from Backpiece. Legal or financial records may be retained separately.' }
}

export function viewPrivacy(s, me, ctx) {
  const mine = (x) => x.owner === me.id
  const preferences = s.privacySettings?.find((x) => x.id === me.id)
  const requests = (s.deletionRequests || []).filter((r) => r.status !== 'cancelled')
  const myDeletion = requests.find((r) => r.owner === me.id)
  return {
    profile: preferences?.profile || 'public', inbox: preferences?.inbox || 'everyone',
    hidden: hidden(s, 'user', me.id), deletion: myDeletion?.status,
    deletionTimeline: myDeletion ? {
      status: myDeletion.status,
      requested: myDeletion.created,
      updated: myDeletion.updated || myDeletion.reviewed || myDeletion.created,
    } : null,
    blocks: (s.blocks || []).filter(mine),
    photos: s.uploads.filter((x) => mine(x) && x.purpose !== 'receipt')
      .map(({ id, src, withdrawn, publicApproved }) => ({
        id,
        src,
        withdrawn,
        publicReview: publicApproved
          ? 'approved'
          : (s.publicMediaReviews?.some((r) => r.uploadId === id && r.status === 'pending') ? 'pending' : 'private'),
      })),
    reports: (s.reports || []).filter(mine).map(({ id, kind, status, created }) => ({ id, kind, status, created })),
    ...(ctx.admin && {
      queue: (s.reports || []).filter((r) => !mine(r) && r.subject !== me.id)
        .map(({ id, kind, excerpt, reason, status, created }) => ({ id, kind, excerpt, reason, status, created })),
      deletions: requests.filter((r) => !mine(r) && r.status !== 'completed').map(({ id, owner, status, created }) => ({ id, owner, status, created })),
      mediaQueue: (s.publicMediaReviews || []).filter((r) => r.status === 'pending').map((r) => {
        const post = s.posts?.find((p) => p.id === r.postId)
        return { id: r.id, owner: r.owner, postId: r.postId, title: post?.title || 'Profile photo', created: r.created }
      }),
    }),
  }
}
