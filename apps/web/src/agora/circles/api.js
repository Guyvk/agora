/**
 * Agora: what the Circles page reads (apps/backend/lib/agora/circles.js).
 * Null means: not logged in, or not a member of the 7BP Home.
 */
const GRAPHQL = '/noo/graphql'

export const CIRCLES_QUERY = `query AgoraCircles {
  agoraCircles {
    slug name
    circles {
      id slug name avatarUrl text parentId memberCount isMember canEdit state
      leads { id name avatarUrl }
      nextMeeting { id title startsAt endsAt }
    }
  }
}`

export async function loadCircles () {
  const res = await fetch(GRAPHQL, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: CIRCLES_QUERY })
  })
  if (!res.ok) throw new Error('The circles could not be loaded')
  const body = await res.json()
  if (body.errors) throw new Error('The circles could not be loaded')
  return (body.data && body.data.agoraCircles) || null
}

export const circlesUrl = mainSlug => `/groups/${encodeURIComponent(mainSlug)}/circles`
// Hylo's own "about this group" panel, opened over the Circles page; joining happens there
export const circleDetailUrl = (mainSlug, slug) => `${circlesUrl(mainSlug)}/group/${encodeURIComponent(slug)}`
