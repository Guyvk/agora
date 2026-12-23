/**
 * Agora: the delayed "you are on a task" email, for background jobs:
 * Queue.classMethod('AgoraTaskMail', 'send', ...). The work is in lib/agora/taskMail.js.
 */
const TaskMail = require('../../lib/agora/taskMail')

module.exports = {
  send: function (data) {
    return TaskMail.send(data)
  }
}
