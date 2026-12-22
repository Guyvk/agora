/*
 * Agora: the agenda and the shared notes in the meeting room.
 *
 * Plain JavaScript, put into meeting-room.html by lib/agora/meetingRoom.js.
 * test/unit/agora/meetingPad.test.js loads it too, to check that typed text
 * is never lost.
 *
 * The rule for notes: what someone typed stays in this page (and in this
 * browser's own storage) until the server has said it has it. Nothing from the
 * server ever replaces text that was not saved yet.
 */
(function () {
  /* The notes someone is writing or changing, and saving them. No screen work here. */
  function createNotesSync (options) {
    const { send, storage, storageKey, onChange = () => {}, sessionId = null } = options
    const newKey = options.newKey || (() => 'n-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12))
    let notes = [] // as the server last said
    let stamp = null
    let drafts = [] // { localId, noteId, clientKey, text, saved, version, sent, conflict, gone, error, done }
    let counter = 0
    let flushing = null
    let saving = false
    let failed = false // the last try did not reach the server
    let forgotten = false // the text was shown to copy: it is not kept in this browser any more

    try {
      const kept = JSON.parse((storage && storage.getItem(storageKey)) || '[]')
      // Text kept from before a reload: shown in the list, and sent again.
      drafts = kept.filter(d => d && typeof d.text === 'string').map(d => ({ ...d, localId: ++counter, done: true }))
    } catch (e) { drafts = [] }

    const isDirty = d => d.text.trim() !== '' && d.text !== d.saved
    const canSave = d => isDirty(d) && !d.conflict && !d.gone

    function keep () {
      if (!storage) return
      try {
        const unsent = (forgotten ? [] : drafts.filter(isDirty))
          .map(({ noteId, clientKey, text, saved, version, sent, conflict, gone }) => ({ noteId, clientKey, text, saved, version, sent, conflict, gone }))
        if (unsent.length) storage.setItem(storageKey, JSON.stringify(unsent))
        else storage.removeItem(storageKey)
      } catch (e) { /* private window or full storage: the page still holds the text */ }
    }

    function changed () {
      // A finished draft with nothing left to send is just the note in the list.
      drafts = drafts.filter(d => !d.done || isDirty(d))
      keep()
      onChange()
    }

    const find = localId => drafts.find(d => d.localId === localId)

    function addDraft (fields) {
      const d = { localId: ++counter, noteId: null, clientKey: newKey(), text: '', saved: '', version: null, sent: [], conflict: null, gone: false, error: null, done: false, ...fields }
      drafts.push(d)
      return d
    }

    /* The server's answer to our own save. */
    function accept (d, note, sentText, wasAdd) {
      d.noteId = note.id
      d.version = note.version
      d.error = null
      const known = note.text === sentText.trim()
      if (wasAdd && !known && note.version > 1) d.conflict = note // changed by someone since we first sent it
      d.saved = wasAdd && !known ? note.text : sentText
      const at = notes.findIndex(n => n.id === note.id)
      if (at >= 0) notes[at] = note
      else notes.push(note)
    }

    async function save (d) {
      const sentText = d.text
      d.refused = null
      const wasAdd = !d.noteId
      d.sent = (d.sent || []).concat(sentText.trim()).slice(-5)
      keep()
      try {
        const data = await send(wasAdd
          ? { op: 'add', clientKey: d.clientKey, text: sentText, sessionId }
          : { op: 'update', itemId: d.noteId, version: d.version, text: sentText, sessionId })
        failed = false
        if (data && data.note) accept(d, data.note, sentText, wasAdd)
        return true
      } catch (e) {
        const current = e.data && e.data.note
        if (e.status === 409 && current) {
          failed = false
          // Our own earlier send that we never heard back about is not someone else's change.
          if (d.sent.includes(current.text)) { d.version = current.version; d.saved = current.text; return true }
          d.conflict = current
          return true
        }
        // Only when the server says the note itself is gone. A closed guest link answers 403 or 410 too.
        if ((e.data && e.data.removed) || (!wasAdd && e.status === 404)) { failed = false; d.gone = true; return true }
        if (e.status === 403 || e.status === 410) d.refused = e.message || null
        failed = true
        d.error = e.message || null
        return false // no connection, too fast, or the meeting is over: keep it and try again later
      }
    }

    /* Sends everything that is waiting, one at a time. Settles when nothing more can be sent now. */
    function flush () {
      if (!flushing) {
        flushing = (async () => {
          const stuck = new Set()
          let d
          while ((d = drafts.find(x => canSave(x) && !stuck.has(x.localId)))) {
            saving = true
            onChange()
            if (!(await save(d))) stuck.add(d.localId)
            changed()
          }
        })().finally(() => { flushing = null; saving = false; onChange() })
      }
      return flushing
    }

    /* What the server says the notes are now. */
    function setServer (pad) {
      if (!pad) return
      stamp = pad.stamp
      if (!pad.list) return
      notes = pad.list
      for (const d of drafts) {
        if (!d.noteId) {
          const own = notes.find(n => n.mine && n.clientKey === d.clientKey)
          if (own) {
            d.noteId = own.id
            d.version = own.version
            d.saved = own.text
            if (own.version > 1 && !(d.sent || []).includes(own.text)) d.conflict = own
          }
          continue
        }
        // A note missing from the list is not acted on here: the list may be older than
        // our own save. If it really was removed, the next save says so.
        const note = notes.find(n => n.id === d.noteId)
        if (note && note.version > d.version && !isDirty(d)) {
          d.text = d.saved = note.text // someone else changed it and we have nothing unsent
          d.version = note.version
        }
      }
      changed()
    }

    return {
      flush,
      setServer,
      stamp: () => stamp,
      notes: () => notes,
      drafts: () => drafts,
      get: find,
      isDirty,
      /* A new, empty note to type in. */
      start () { const d = addDraft({}); return d.localId },
      /* Change a note that is there already. */
      edit (noteId) {
        const note = notes.find(n => n.id === noteId)
        if (!note) return null
        let d = drafts.find(x => x.noteId === noteId)
        if (!d) d = addDraft({ noteId, clientKey: note.clientKey || newKey(), text: note.text, saved: note.text, version: note.version })
        d.done = false
        changed()
        return d.localId
      },
      type (localId, text) {
        const d = find(localId)
        if (!d) return
        d.text = text
        keep()
        onChange()
      },
      /*
       * The box for a new note changed. A note that was sent already is never taken away by
       * emptying the box or by typing over all of it: it stays as it was, and what comes
       * next is a new note. Returns the draft the box belongs to now.
       */
      compose (localId, text, replacedAll = false) {
        const d = find(localId)
        if (!d) return localId
        const sent = d.sent || []
        // The newest text that went to the server (it may still be on its way)
        const newest = sent[sent.length - 1]
        const last = !newest || newest === d.saved.trim() ? d.saved : newest
        const emptied = !text.trim()
        // Nothing of the old text at either end: it was typed or pasted over
        const overwritten = !!d.text && d.text[0] !== text[0] && d.text.slice(-1) !== text.slice(-1)
        if (!last || !(emptied || replacedAll || overwritten)) {
          this.type(localId, text)
          return localId
        }
        // Rubbed out bit by bit: keep what was saved. Otherwise keep what stood there.
        if (emptied || last.startsWith(d.text)) d.text = last
        d.done = true
        // Nothing left to send: it is just the note in the list
        if (!isDirty(d)) drafts = drafts.filter(x => x !== d)
        const next = addDraft({ text })
        keep()
        return next.localId
      },
      /* The end screen shows the text to copy: take it out of this browser's storage. */
      forgetStored () { forgotten = true; keep() },
      refused: () => drafts.find(d => d.refused && isDirty(d))?.refused || null,
      /* Done typing. An emptied note keeps what it had: removing is a button of its own. */
      finish (localId) {
        const d = find(localId)
        if (!d) return
        d.done = true
        if (!d.text.trim()) d.text = d.saved
        changed()
        return flush()
      },
      /* After a clash: 'mine' saves my text over theirs, 'theirs' drops mine. */
      resolve (localId, which) {
        const d = find(localId)
        if (!d || !d.conflict) return
        if (which === 'mine') { d.version = d.conflict.version; d.saved = d.conflict.text } else { d.text = d.saved; d.done = true }
        d.conflict = null
        d.sent = []
        changed()
        return flush()
      },
      /* The note was removed while I was changing it: keep my text as a new note. */
      asNew (localId) {
        const d = find(localId)
        if (!d) return
        Object.assign(d, { noteId: null, clientKey: newKey(), saved: '', version: null, sent: [], conflict: null, gone: false, done: true })
        changed()
        return flush()
      },
      drop (localId) { drafts = drafts.filter(d => d.localId !== localId); changed() },
      /* Text that is only in this page. */
      unsent: () => drafts.filter(isDirty).map(d => d.text),
      state () {
        if (drafts.some(d => isDirty(d) && (d.conflict || d.gone))) return 'unsaved'
        if (!drafts.some(isDirty)) return 'saved'
        if (failed) return 'unsaved'
        return saving ? 'saving' : 'waiting'
      }
    }
  }

  /* Unsent notes of other meetings, kept by this browser, are deleted when a meeting is joined. */
  function forgetOtherSessions (storage, sessionId) {
    if (!storage) return
    try {
      const old = []
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        // agora-notes:<event>:<session>:<who>
        if (key && key.startsWith('agora-notes:') && key.split(':')[2] !== String(sessionId)) old.push(key)
      }
      old.forEach(key => storage.removeItem(key))
    } catch (e) { /* blocked storage */ }
  }

  /* ---------- On the screen ---------- */

  const SAVE_AFTER = 1200 // this long after the last key

  function el (tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function button (label, onClick, className) {
    const b = el('button', className, label)
    b.type = 'button'
    b.addEventListener('click', onClick)
    return b
  }

  /* Puts `wanted` into `box` in this order, moving as little as possible so typing is not interrupted. */
  function arrange (box, wanted) {
    Array.from(box.children).forEach(child => { if (!wanted.includes(child)) child.remove() })
    wanted.forEach((node, i) => { if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null) })
  }

  /*
   * Fills the Agenda and Notes panels of the room.
   * api: { note(body), agenda(body) or null for guests }
   */
  function mount ({ api, sessionId, storageKey }) {
    const $ = id => document.getElementById(id)
    let storage = null
    try { storage = window.localStorage } catch (e) { /* blocked */ }
    forgetOtherSessions(storage, sessionId)
    const elements = new Map() // key -> list item of a note
    let timer = null
    let composer = null
    let removed = null // the last removed note, for Undo
    const sync = createNotesSync({ send: api.note, storage, storageKey, sessionId, onChange: () => draw() })
    composer = sync.start()

    function saveSoon () {
      clearTimeout(timer)
      timer = setTimeout(() => sync.flush(), SAVE_AFTER)
    }

    function problem (message) {
      $('notesError').textContent = message || ''
      $('notesError').hidden = !message
    }

    function editor (item, localId) {
      const area = el('textarea')
      area.rows = 2
      area.maxLength = 1000
      area.setAttribute('aria-label', 'Your note')
      area.addEventListener('input', () => { sync.type(item.localId, area.value); saveSoon() })
      area.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); sync.finish(item.localId) }
      })
      item.localId = localId
      return area
    }

    async function removeNote (note) {
      problem('')
      try {
        await api.note({ op: 'remove', itemId: note.id, sessionId })
        removed = note.id
        $('noteUndo').hidden = false
        sync.setServer({ stamp: null, list: sync.notes().filter(n => n.id !== note.id) })
      } catch (e) { problem(e.message) }
    }

    /* One line of the list: a saved note, or one being written or waiting to be sent. */
    function drawItem (item, note, draft) {
      const li = item.li
      li.className = 'note colour' + (note ? note.colour : 'me')
      item.who.textContent = note ? (note.mine ? note.name + ' (you)' : note.name) : 'You'
      const editing = draft && !draft.done
      item.said.hidden = !!editing
      const text = draft ? draft.text : note.text
      if (item.said.textContent !== text) item.said.textContent = text
      if (editing) {
        if (!item.area) { item.area = editor(item, draft.localId); li.insertBefore(item.area, item.tools) }
        item.localId = draft.localId
        if (item.area.value !== draft.text) item.area.value = draft.text
      } else if (item.area) { item.area.remove(); item.area = null }

      const state = draft && draft.conflict ? 'conflict' : draft && draft.gone ? 'gone' : editing ? 'editing' : draft ? 'unsent' : 'saved'
      const key = [state, note && note.canEdit, note && note.canRemove, note && note.id, draft && draft.localId, draft && draft.conflict && draft.conflict.version].join('|')
      if (item.toolsKey === key) return
      item.toolsKey = key
      item.tools.textContent = ''
      if (state === 'conflict') {
        item.tools.append(
          el('span', 'warn', 'Someone else changed this note to: "' + draft.conflict.text + '". Yours is not saved yet.'),
          button('Save mine', () => sync.resolve(draft.localId, 'mine')),
          button('Keep theirs', () => sync.resolve(draft.localId, 'theirs')))
      } else if (state === 'gone') {
        item.tools.append(
          el('span', 'warn', 'This note was removed. Your text is not saved.'),
          button('Keep as a new note', () => sync.asNew(draft.localId)),
          button('Throw away', () => sync.drop(draft.localId)))
      } else if (state === 'editing') {
        item.tools.append(button('Done', () => sync.finish(draft.localId), 'quiet'))
      } else if (state === 'unsent') {
        item.tools.append(el('span', 'warn', 'Not saved yet'), button('Change', () => { draft.done = false; draw() }, 'quiet'))
      } else {
        // Your own words only you change. The host and stewards may remove anyone's note.
        if (note.canEdit) item.tools.append(button('Edit', () => { sync.edit(note.id); const it = elements.get('n' + note.id); if (it && it.area) it.area.focus() }, 'quiet'))
        if (note.canRemove) item.tools.append(button('Remove', () => removeNote(note), 'quiet'))
      }
    }

    function draw () {
      if (composer === null) return
      let writing = sync.get(composer)
      if (!writing) {
        composer = sync.start()
        writing = sync.get(composer)
      }
      const area = $('noteText')
      if (area.value !== writing.text) area.value = writing.text
      // A clash or a removal of the note in the box moves it into the list, where it can be settled.
      if (writing.conflict || writing.gone) { writing.done = true; composer = sync.start(); area.value = ''; return draw() }

      const drafts = sync.drafts().filter(d => d.localId !== composer)
      const rows = sync.notes()
        .filter(n => !writing.text.trim() || (n.id !== writing.noteId && !(n.mine && n.clientKey === writing.clientKey)))
        .map(n => ({ key: 'n' + n.id, note: n, draft: drafts.find(d => d.noteId === n.id) }))
      for (const d of drafts) {
        if ((d.done || d.noteId) && !rows.some(r => r.draft === d) && (sync.isDirty(d) || d.gone)) rows.push({ key: 'd' + d.localId, draft: d })
      }
      const nodes = rows.map(row => {
        let item = elements.get(row.key)
        if (!item) {
          item = { li: el('li'), who: el('span', 'who'), said: el('p', 'said'), tools: el('div', 'tools') }
          item.li.append(item.who, item.said, item.tools)
          elements.set(row.key, item)
        }
        drawItem(item, row.note, row.draft)
        return item.li
      })
      for (const key of Array.from(elements.keys())) if (!rows.some(r => r.key === key)) elements.delete(key)
      const box = $('noteList')
      const atBottom = box.parentNode.scrollHeight - box.parentNode.scrollTop - box.parentNode.clientHeight < 60
      arrange(box, nodes)
      if (atBottom) box.parentNode.scrollTop = box.parentNode.scrollHeight
      $('notesEmpty').hidden = nodes.length > 0

      const state = sync.state()
      const refused = state === 'unsaved' && sync.refused()
      $('saveState').textContent = state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving...' : state === 'waiting' ? 'Not saved yet' : refused ? 'Not saved. ' + refused : 'Not saved. Your text is kept and Agora keeps trying.'
      $('saveState').dataset.state = state
    }

    // Was everything in the box selected? Then what comes next replaces all of it.
    let allSelected = false
    $('noteText').addEventListener('beforeinput', () => {
      const box = $('noteText')
      allSelected = box.value !== '' && box.selectionStart === 0 && box.selectionEnd === box.value.length
    })
    $('noteText').addEventListener('input', () => {
      const before = composer
      composer = sync.compose(composer, $('noteText').value, allSelected)
      allSelected = false
      if (composer !== before) { draw(); sync.flush() }
      saveSoon()
    })
    function finishComposer () {
      if (!$('noteText').value.trim()) return
      const id = composer
      composer = sync.start()
      $('noteText').value = ''
      sync.finish(id)
    }
    $('noteForm').addEventListener('submit', event => { event.preventDefault(); finishComposer(); $('noteText').focus() })
    $('noteText').addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); finishComposer() }
    })
    $('noteUndo').addEventListener('click', async () => {
      try {
        const data = await api.note({ op: 'restore', itemId: removed, sessionId })
        $('noteUndo').hidden = true
        if (data.note) sync.setServer({ stamp: null, list: sync.notes().concat(data.note).sort((a, b) => Number(a.id) - Number(b.id)) })
      } catch (e) { problem(e.message) }
    })
    window.addEventListener('beforeunload', event => {
      if (sync.unsent().length) { event.preventDefault(); event.returnValue = '' }
    })

    /* ----- The agenda ----- */

    const rows = new Map()

    async function changeAgenda (body) {
      $('agendaError').hidden = true
      try {
        const data = await api.agenda(body)
        drawAgenda(data.agenda)
        return true
      } catch (e) {
        $('agendaError').textContent = e.message
        $('agendaError').hidden = false
        return false
      }
    }

    function drawAgenda (agenda) {
      if (!agenda) return
      const nodes = agenda.points.map(point => {
        let row = rows.get(point.id)
        if (!row) {
          row = { li: el('li'), box: el('input'), title: el('span', 'title'), meta: el('span', 'meta') }
          row.box.type = 'checkbox'
          row.box.addEventListener('change', async () => {
            if (!(await changeAgenda({ op: 'done', itemId: point.id, done: row.box.checked }))) row.box.checked = !row.box.checked
          })
          const label = el('label')
          label.append(row.box, row.title)
          row.li.append(label, row.meta)
          rows.set(point.id, row)
        }
        row.box.checked = point.done
        row.box.disabled = !point.canTick
        row.li.className = point.done ? 'done' : ''
        row.title.textContent = point.title
        row.meta.textContent = [point.minutes ? point.minutes + ' min' : '', point.person || ''].filter(Boolean).join(' · ')
        return row.li
      })
      for (const id of Array.from(rows.keys())) if (!agenda.points.some(p => p.id === id)) rows.delete(id)
      arrange($('agendaList'), nodes)
      const done = agenda.points.filter(p => p.done).length
      const next = agenda.points.find(p => !p.done)
      $('agendaEmpty').hidden = nodes.length > 0
      $('agendaForm').hidden = !agenda.canAdd
      $('agendaPanel').dataset.points = String(nodes.length)
      $('agendaToggle').textContent = 'Agenda: ' + done + ' of ' + nodes.length + ' done' + (next ? ' · now: ' + next.title : '')
    }

    $('agendaToggle').addEventListener('click', () => {
      const open = $('agendaPanel').classList.toggle('open')
      $('agendaToggle').setAttribute('aria-expanded', String(open))
    })
    $('agendaForm').addEventListener('submit', async event => {
      event.preventDefault()
      const title = $('agendaTitle').value.trim()
      if (!title || !api.agenda) return
      if (await changeAgenda({ op: 'add', title, minutes: $('agendaMinutes').value, person: $('agendaPerson').value })) {
        $('agendaTitle').value = $('agendaMinutes').value = $('agendaPerson').value = ''
        $('agendaTitle').focus()
      }
    })

    draw()

    return {
      stamp: () => sync.stamp(),
      /* The answer of the room's regular question. */
      update (data) {
        if (data.agenda) drawAgenda(data.agenda)
        sync.setServer(data.pad)
        sync.flush() // anything that could not be sent before
      },
      /* Before leaving or ending: send what is there. */
      flush: () => sync.flush(),
      unsent: () => sync.unsent(),
      forgetStored: () => sync.forgetStored()
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createNotesSync, forgetOtherSessions }
  if (typeof window !== 'undefined') window.AgoraPad = { createNotesSync, mount }
})()
