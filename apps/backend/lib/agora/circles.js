/**
 * Agora: the "Circles" page of the 7BP Home, one list of every circle so new
 * people find their way.
 *
 * circlesFor(userId) returns null unless the person is logged in and an active
 * member of the main circle. Otherwise { slug, name, circles }: every active
 * circle (no spaces, not the main circle) that this person may see under
 * Hylo's own rules (isGroupVisibleToViewer in api/graphql/filters.js, the same
 * rules as the group filter). A circle they may not see is left out entirely:
 * no name, count, lead or meeting, and no other circle names it as its parent.
 *
 * Who leads a circle: active members who hold a steward role there (a role
 * with Administration, Remove Members or Manage Content, as Hylo's "stewards").
 * Agora makes every Agora admin Administrator of every circle
 * (lib/agora/adminsEverywhere.js), so for an Agora admin that Administrator
 * role does not count: they are listed only when they made the circle or hold
 * another steward role. When nobody is left, the maker of the circle is shown
 * if still a member, otherwise nobody.
 *
 * The next meeting is shown only when the person may see the post (Hylo's
 * postFilter rules): they are a member of a circle it is in, or it is for all
 * of 7BP (or public). A fixed number of queries, none per circle.
 */
import { isGroupVisibleToViewer, loadGroupVisibilityContext } from '../../api/graphql/filters'
import { agoraAdminList } from './admins'
import { findMainGroup } from './mainGroup'

const knex = () => bookshelf.knex

const LEAD_RESPONSIBILITIES = ['Administration', 'Remove Members', 'Manage Content']
const DESCRIPTION_LENGTH = 180

/** Purpose, or else the description, as short plain text ('' when there is none). */
export function shortText (purpose, description, max = DESCRIPTION_LENGTH) {
  const plain = value => String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const text = plain(purpose) || plain(description)
  return text.length > max ? `${text.slice(0, max - 1).trim()}…` : text
}

/** What the button on a circle's card does. */
export function buttonState ({ isMember, accessibility, pending }) {
  if (isMember) return 'open'
  const access = Number(accessibility)
  if (access === Group.Accessibility.OPEN) return 'join'
  if (access === Group.Accessibility.RESTRICTED) return pending ? 'requested' : 'request'
  return 'invitation'
}

/** { groupId: [{ id, name, avatarUrl }] } for the given circles, in one query. */
async function leadsOf (circles, viewerId) {
  const ids = circles.map(c => c.id)
  const blocked = BlockedUser.blockedFor(viewerId)
  const people = () => knex()('group_memberships as gm')
    .join('users', 'users.id', 'gm.user_id')
    .where('gm.active', true)
    .where('users.active', true)
    .whereIn('gm.group_id', ids)
    .whereNotIn('users.id', blocked)

  const [stewards, makers] = await Promise.all([
    people()
      .join('group_memberships_group_roles as mgr', function () {
        this.on('mgr.user_id', 'gm.user_id').andOn('mgr.group_id', 'gm.group_id')
      })
      .join('groups_roles as role', function () {
        this.on('role.id', 'mgr.group_role_id').andOn('role.group_id', 'mgr.group_id')
      })
      .join('group_roles_responsibilities as grr', 'grr.group_role_id', 'role.id')
      .join('responsibilities as r', 'r.id', 'grr.responsibility_id')
      .whereRaw('mgr.active is not false')
      .whereRaw('role.active is not false')
      .whereRaw('coalesce(role.type, \'\') <> ?', ['all_members'])
      .where('r.type', 'system')
      .whereIn('r.title', LEAD_RESPONSIBILITIES)
      .select('gm.group_id', 'users.id', 'users.name', 'users.avatar_url', 'gm.settings', 'role.name as role_name', 'role.type as role_type'),
    people()
      .join('groups', 'groups.id', 'gm.group_id')
      .whereRaw('groups.created_by_id = users.id')
      .select('gm.group_id', 'users.id', 'users.name', 'users.avatar_url')
  ])

  const admins = new Set(agoraAdminList().map(String))
  const makerOf = {}
  for (const m of makers) makerOf[String(m.group_id)] = m

  const found = {}
  const person = row => ({ id: String(row.id), name: row.name, avatarUrl: row.avatar_url || null })
  for (const row of stewards) {
    const groupId = String(row.group_id)
    const userId = String(row.id)
    const isMaker = makerOf[groupId] && String(makerOf[groupId].id) === userId
    const isAgoraAdmin = admins.has(userId) || Boolean(row.settings && row.settings.agoraAdminAutoJoined)
    const automaticRole = row.role_type === GroupRole.TYPE_SYSTEM &&
      GroupRole.canonicalSystemRoleName(row.role_name) === 'Administrator'
    if (isAgoraAdmin && automaticRole && !isMaker) continue
    found[groupId] = found[groupId] || {}
    found[groupId][userId] = person(row)
  }

  const result = {}
  for (const circle of circles) {
    const groupId = String(circle.id)
    const maker = makerOf[groupId]
    let list = Object.values(found[groupId] || {})
    if (list.length === 0 && maker) list = [person(maker)]
    const isMaker = p => Boolean(maker) && String(maker.id) === p.id
    result[groupId] = list.sort((a, b) => (isMaker(b) - isMaker(a)) || String(a.name).localeCompare(String(b.name)))
  }
  return result
}

/** { groupId: { id, title, startsAt, endsAt } }: the next meeting per circle that the viewer may see. */
async function nextMeetingsOf (circleIds, viewerId, myGroupIds, now) {
  const rows = await knex()('posts')
    .join('groups_posts as gp', 'gp.post_id', 'posts.id')
    .whereIn('gp.group_id', circleIds)
    .where('posts.active', true)
    .where('posts.type', 'event')
    .whereRaw('coalesce(posts.agora_kind, \'meeting\') <> \'event\'')
    .whereRaw('coalesce(posts.end_time, posts.start_time) >= ?', [now])
    .whereNotNull('posts.start_time')
    .whereNotIn('posts.user_id', BlockedUser.blockedFor(viewerId))
    .where(q => q
      .whereIn('posts.id', knex()('groups_posts').whereIn('group_id', myGroupIds).select('post_id'))
      .orWhere('posts.is_public', true)
      .orWhere('posts.agora_for_all', true))
    .distinctOn('gp.group_id')
    .orderBy('gp.group_id')
    .orderBy('posts.start_time')
    .orderBy('posts.id')
    .select('gp.group_id', 'posts.id', 'posts.name', 'posts.start_time', 'posts.end_time')
  const iso = value => value ? new Date(value).toISOString() : null
  const result = {}
  for (const row of rows) {
    result[String(row.group_id)] = {
      id: String(row.id),
      title: row.name || '',
      startsAt: iso(row.start_time),
      endsAt: iso(row.end_time)
    }
  }
  return result
}

export async function circlesFor (userId, { now = new Date() } = {}) {
  if (!userId) return null
  const main = await findMainGroup()
  if (!main || !main.get('active')) return null
  const context = await loadGroupVisibilityContext(userId)
  if (!context.memberIds.has(String(main.id))) return null

  const rows = await knex()('groups')
    .where('active', true)
    .whereNull('parent_id')
    .where(q => q.whereNull('type').orWhere('type', '<>', 'space'))
    .whereNot('id', main.id)
    .select('id', 'slug', 'name', 'avatar_url', 'purpose', 'description', 'visibility', 'accessibility')
    .orderByRaw('lower(name), id')
  const visible = rows.filter(row => isGroupVisibleToViewer(row, context, userId))
  const result = { slug: main.get('slug'), name: main.get('name'), circles: [] }
  if (visible.length === 0) return result
  const ids = visible.map(r => r.id)
  const myGroupIds = [...context.memberIds]

  const [counts, relationships, pendingRows, settingsRows, leads, meetings] = await Promise.all([
    knex()('group_memberships as gm')
      .join('users', 'users.id', 'gm.user_id')
      .where('gm.active', true)
      .where('users.active', true)
      .whereIn('gm.group_id', ids)
      .groupBy('gm.group_id')
      .select('gm.group_id', knex().raw('count(*)::int as n')),
    knex()('group_relationships')
      .where({ active: true, relationship_type: Group.RelationshipType.PARENT_CHILD })
      .whereIn('child_group_id', ids)
      .whereIn('parent_group_id', ids)
      .select('parent_group_id', 'child_group_id'),
    knex()('join_requests')
      .where({ user_id: userId, status: JoinRequest.STATUS.Pending })
      .whereIn('group_id', ids)
      .select('group_id'),
    // The circles whose settings this person may change (to add a description)
    knex()('group_member_effective_roles as mgr')
      .join('group_roles_responsibilities as grr', 'grr.group_role_id', 'mgr.group_role_id')
      .join('responsibilities as r', 'r.id', 'grr.responsibility_id')
      .where('mgr.user_id', userId)
      .where('r.title', 'Administration')
      .whereIn('mgr.group_id', ids)
      .select('mgr.group_id'),
    leadsOf(visible, userId),
    nextMeetingsOf(ids, userId, myGroupIds, now)
  ])

  const countOf = {}
  for (const c of counts) countOf[String(c.group_id)] = c.n
  const pending = new Set(pendingRows.map(r => String(r.group_id)))
  const stewardOf = new Set(settingsRows.map(r => String(r.group_id)))

  // One parent per circle (the first by name), never one that would go round in a loop
  const rank = new Map(visible.map((r, i) => [String(r.id), i]))
  const parentOf = {}
  const sorted = relationships
    .map(r => ({ parent: String(r.parent_group_id), child: String(r.child_group_id) }))
    .sort((a, b) => rank.get(a.parent) - rank.get(b.parent))
  for (const { parent, child } of sorted) {
    if (parentOf[child] || parent === child) continue
    let up = parent
    while (up && up !== child) up = parentOf[up]
    if (!up) parentOf[child] = parent
  }

  result.circles = visible.map(row => {
    const id = String(row.id)
    const isMember = context.memberIds.has(id)
    return {
      id,
      slug: row.slug,
      name: row.name,
      avatarUrl: row.avatar_url || null,
      text: shortText(row.purpose, row.description),
      parentId: parentOf[id] || null,
      memberCount: countOf[id] || 0,
      leads: leads[id] || [],
      nextMeeting: meetings[id] || null,
      isMember,
      canEdit: isMember && stewardOf.has(id),
      state: buttonState({ isMember, accessibility: row.accessibility, pending: pending.has(id) })
    }
  })
  return result
}
