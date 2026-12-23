// Agora: the Circles page and its menu line.
import React from 'react'
import { AllTheProviders, render, screen, waitFor, fireEvent } from 'util/testing/reactTestingLibraryExtended'
import CirclesPage from './CirclesPage'
import CirclesMenuLink from './CirclesMenuLink'
import { buildTree } from './tree'
import { resetMainCircleCache } from '@/agora/mainCircle/mainCircle'

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ groupSlug: '7bp' })
}))

const circle = (slug, extra = {}) => ({
  id: slug,
  slug,
  name: slug,
  avatarUrl: null,
  text: `About ${slug}`,
  parentId: null,
  memberCount: 2,
  leads: [],
  nextMeeting: null,
  isMember: false,
  canEdit: false,
  state: 'join',
  ...extra
})

function fakeServer (data) {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { ...data } }) }))
}

const show = (ui, path = '/groups/7bp/circles') => render(ui, { wrapper: AllTheProviders({}, [path]) })

describe('Agora circles', () => {
  const originalFetch = global.fetch
  afterEach(() => { global.fetch = originalFetch })

  it('puts your own circles first and children under their parent', () => {
    const tree = buildTree([
      circle('beta'),
      circle('alpha'),
      circle('zulu', { isMember: true }),
      circle('parent'),
      circle('child', { parentId: 'parent', isMember: true })
    ])
    expect(tree.map(n => n.circle.slug)).toEqual(['parent', 'zulu', 'alpha', 'beta'])
    expect(tree[0].children.map(n => n.circle.slug)).toEqual(['child'])
    expect(buildTree([circle('parent'), circle('child', { parentId: 'parent' })], 'child')[0].circle.slug).toEqual('parent')
  })

  it('gives each card one button that fits the circle', async () => {
    fakeServer({
      agoraCircles: {
        slug: '7bp',
        name: '7BP',
        circles: [
          circle('mine', { state: 'open', isMember: true }),
          circle('free', { state: 'join' }),
          circle('ask', { state: 'request' }),
          circle('sent', { state: 'requested' }),
          circle('shut', { state: 'invitation' })
        ]
      }
    })
    show(<CirclesPage />)
    await screen.findByTestId('agora-circles-page')
    const button = slug => screen.getByTestId(`agora-circle-${slug}`).querySelector('[data-testid="agora-circle-state"]')
    expect(button('mine').textContent).toEqual('Open')
    expect(button('mine').getAttribute('href')).toEqual('/groups/mine')
    expect(button('free').textContent).toEqual('Join')
    expect(button('free').getAttribute('href')).toEqual('/groups/7bp/circles/group/free')
    expect(button('ask').textContent).toEqual('Ask to join')
    expect(button('sent').textContent).toEqual('Request sent')
    expect(button('shut').textContent).toEqual('By invitation')
    expect(button('shut').getAttribute('href')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('shows leads, the next meeting with a link, and a description link for stewards only', async () => {
    fakeServer({
      agoraCircles: {
        slug: '7bp',
        name: '7BP',
        circles: [
          circle('mine', {
            state: 'open',
            isMember: true,
            canEdit: true,
            text: '',
            leads: [{ id: '1', name: 'Ann', avatarUrl: null }, { id: '2', name: 'Bob O\'Neil', avatarUrl: null }],
            nextMeeting: { id: '42', title: 'Weekly', startsAt: '2030-01-02T15:00:00.000Z', endsAt: null }
          }),
          circle('other', { text: '' })
        ]
      }
    })
    show(<CirclesPage />)
    await screen.findByTestId('agora-circles-page')
    expect(screen.getByTestId('agora-circle-leads').textContent).toContain('Ann, Bob O\'Neil')
    const meeting = screen.getByTestId('agora-circle-meeting')
    expect(meeting.querySelector('a').getAttribute('href')).toEqual('/groups/mine/post/42')
    expect(meeting.querySelector('a').textContent).toContain('2030')
    const links = screen.getAllByText('No description yet')
    expect(links.map(l => l.getAttribute('href'))).toEqual(['/groups/mine/settings', null])
  })

  it('has a search box from nine circles on', async () => {
    const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'gardening']
    fakeServer({ agoraCircles: { slug: '7bp', name: '7BP', circles: names.map(n => circle(n)) } })
    show(<CirclesPage />)
    const box = await screen.findByRole('searchbox')
    fireEvent.change(box, { target: { value: 'garden' } })
    expect(screen.queryByTestId('agora-circle-a1')).toBeNull()
    expect(screen.getByTestId('agora-circle-gardening')).toBeTruthy()
    fireEvent.change(box, { target: { value: 'nothing at all' } })
    expect(screen.getByText('No circles match your search.')).toBeTruthy()
  })

  it('says so to someone outside the 7BP Home', async () => {
    fakeServer({ agoraCircles: null })
    show(<CirclesPage />)
    expect(await screen.findByText('Only members of the 7BP Home can see this page.')).toBeTruthy()
  })

  it('loads the list also when the panel address is opened directly', async () => {
    fakeServer({ agoraCircles: { slug: '7bp', name: '7BP', circles: [circle('free')] } })
    show(<CirclesPage />, '/groups/7bp/circles/group/free')
    expect(await screen.findByTestId('agora-circle-free')).toBeTruthy()
  })

  it('has a menu line in the 7BP Home only', async () => {
    resetMainCircleCache()
    fakeServer({ agoraMainCircle: { id: '1', slug: '7bp', name: '7BP', avatarUrl: null, circles: [] } })
    show(<><CirclesMenuLink group={{ slug: '7bp' }} /><CirclesMenuLink group={{ slug: 'governance' }} /></>)
    await waitFor(() => expect(screen.getAllByTestId('agora-circles-menu-link').length).toEqual(1))
    expect(screen.getByTestId('agora-circles-menu-link').getAttribute('href')).toEqual('/groups/7bp/circles')
  })
})
