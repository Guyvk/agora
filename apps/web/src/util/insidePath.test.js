// Agora: after logging in, the way back stays inside Agora.
import insidePath from './insidePath'

describe('insidePath', () => {
  it.each(['/', '/groups/7bp', '/post/1?x=//y', '/noo/meeting/5/room'])('keeps %s', path => {
    expect(insidePath(path)).toEqual(path)
  })

  it.each([
    '//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', 'https://evil.example',
    'javascript:alert(1)', 'groups/7bp', '', null, undefined, ['/a']
  ])('drops %j', path => {
    expect(insidePath(path)).toEqual(null)
  })
})
