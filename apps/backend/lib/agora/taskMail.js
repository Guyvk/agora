/**
 * Agora: the "you are on a task" email for action points added from meeting minutes. It waits
 * until the time to undo has passed (a delayed background job), and is then only sent for
 * tasks that are still there, to the people who are still on them. So a decision that was
 * undone sends nothing.
 */
const TaskNotify = require('./taskNotify')

/** Longer than taskSuggestions.UNDO_SECONDS, so no undo can come after the email. */
const MAIL_DELAY_MS = 90000

const knex = () => bookshelf.knex

/** The job itself. items: [{ taskId, userIds }]; many: one email per person listing the tasks. */
async function send ({ byUserId, many = false, items = [] } = {}) {
  const byGroup = {}
  for (const item of items) {
    const task = await knex()('agora_tasks as t').join('groups as g', 'g.id', 't.group_id')
      .where('t.id', item.taskId).whereNull('t.removed_at')
      .first('t.id', 't.title', 't.group_id', 'g.slug', 'g.name')
    if (!task) continue
    const now = (await knex()('agora_task_assignees').where({ task_id: task.id }).pluck('user_id')).map(String)
    const userIds = (item.userIds || []).map(String).filter(id => now.includes(id))
    if (!many) {
      await TaskNotify.assigned({ task: { id: Number(task.id), title: task.title, groupId: task.group_id, groupName: task.name, groupSlug: task.slug }, userIds, byUserId })
      continue
    }
    const byPerson = byGroup[task.group_id] = byGroup[task.group_id] || {}
    for (const id of userIds) (byPerson[id] = byPerson[id] || []).push(task.title)
  }
  for (const [groupId, byPerson] of Object.entries(byGroup)) await TaskNotify.assignedMany({ groupId, byUserId, byPerson })
}

/** Queues the email. If the queue does not answer, it goes out now. Never throws. */
function later (payload) {
  let queued
  try {
    queued = Promise.resolve(Queue.classMethod('AgoraTaskMail', 'send', payload, MAIL_DELAY_MS))
  } catch (err) {
    queued = Promise.reject(err)
  }
  return queued
    .catch(err => {
      console.error('Agora tasks: the email could not be queued, sending it now:', err && err.message)
      return send(payload)
    })
    .catch(err => console.error('Agora tasks: assignment emails stopped:', err && err.message))
}

module.exports = { later, send, MAIL_DELAY_MS }
