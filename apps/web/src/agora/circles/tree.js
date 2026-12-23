/**
 * Agora: the order of the Circles page. The server sends a flat list; here a
 * circle goes under its parent, and at every level the circles that are (or
 * hold) one of your own come first, the others follow by name.
 */
export function buildTree (circles, search = '') {
  const nodes = new Map(circles.map(c => [c.id, { circle: c, children: [] }]))
  const roots = []
  for (const node of nodes.values()) {
    const parent = node.circle.parentId && nodes.get(node.circle.parentId)
    if (parent) parent.children.push(node)
    else roots.push(node)
  }

  const needle = search.trim().toLowerCase()
  const matches = c => !needle || `${c.name} ${c.text || ''}`.toLowerCase().includes(needle)

  // Drops what does not match the search (a parent stays for a matching child)
  const arrange = list => list
    .map(node => {
      const children = arrange(node.children)
      const own = node.circle.isMember || children.some(child => child.own)
      return { ...node, children, own, keep: matches(node.circle) || children.length > 0 }
    })
    .filter(node => node.keep)
    .sort((a, b) => (b.own - a.own) || a.circle.name.localeCompare(b.circle.name, undefined, { sensitivity: 'base' }))

  return arrange(roots)
}
