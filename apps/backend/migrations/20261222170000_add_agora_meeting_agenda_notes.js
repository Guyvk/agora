/**
 * Agora: the agenda of a meeting and the shared notes next to the call.
 *
 * agora_meeting_agenda_points  one row per agenda point of a meeting (the event
 *                              post). Removing only marks the row (deleted_at),
 *                              so it can be undone.
 * agora_meeting_notes          one row per note (a line or short block) typed
 *                              during a meeting, by a member (user_id) or a
 *                              guest (guest_id), never both. `version` goes up
 *                              on every change, so a save that is based on old
 *                              text is refused instead of overwriting.
 *                              `client_key` makes a repeated send of the same
 *                              new note (after a lost connection) count once.
 */

exports.up = async function (knex) {
  await knex.schema.createTable('agora_meeting_agenda_points', table => {
    table.bigIncrements('id').primary()
    table.bigInteger('post_id').notNullable()
    table.bigInteger('created_by_id')
    table.text('title').notNullable()
    table.integer('minutes')
    table.string('person', 80)
    table.integer('position').notNullable()
    table.timestamp('done_at')
    table.bigInteger('done_by_id')
    table.timestamp('deleted_at')
    table.bigInteger('deleted_by_id')
    table.timestamp('created_at').notNullable()
    table.timestamp('updated_at').notNullable()
    table.index(['post_id', 'position'])
  })

  await knex.schema.createTable('agora_meeting_notes', table => {
    table.bigIncrements('id').primary()
    table.bigInteger('session_id').notNullable()
    table.bigInteger('user_id')
    table.bigInteger('guest_id')
    table.string('client_key', 64).notNullable()
    table.text('text').notNullable()
    table.integer('version').notNullable().defaultTo(1)
    table.timestamp('deleted_at')
    table.bigInteger('deleted_by_user_id')
    table.bigInteger('deleted_by_guest_id')
    table.timestamp('created_at').notNullable()
    table.timestamp('updated_at').notNullable()
    table.index(['session_id', 'id'])
  })
  await knex.raw('alter table agora_meeting_notes add constraint agora_meeting_notes_member_or_guest check ((user_id is null) <> (guest_id is null))')
  await knex.raw('create unique index agora_meeting_notes_member_key on agora_meeting_notes (session_id, user_id, client_key) where user_id is not null')
  await knex.raw('create unique index agora_meeting_notes_guest_key on agora_meeting_notes (session_id, guest_id, client_key) where guest_id is not null')

  // Like Hylo's own tables: links are checked at the end of a transaction.
  const links = [
    ['agora_meeting_agenda_points', 'post_id', 'posts', 'cascade'],
    ['agora_meeting_agenda_points', 'created_by_id', 'users', 'set null'],
    ['agora_meeting_agenda_points', 'done_by_id', 'users', 'set null'],
    ['agora_meeting_agenda_points', 'deleted_by_id', 'users', 'set null'],
    ['agora_meeting_notes', 'session_id', 'meeting_sessions', 'cascade'],
    ['agora_meeting_notes', 'user_id', 'users', 'cascade'],
    ['agora_meeting_notes', 'guest_id', 'meeting_guests', 'cascade'],
    ['agora_meeting_notes', 'deleted_by_user_id', 'users', 'set null'],
    ['agora_meeting_notes', 'deleted_by_guest_id', 'meeting_guests', 'set null']
  ]
  for (const [table, column, target, onDelete] of links) {
    await knex.raw(`alter table ${table} add constraint ${table}_${column}_foreign foreign key (${column}) references ${target} (id) on delete ${onDelete} deferrable initially deferred`)
  }
}

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('agora_meeting_notes')
  await knex.schema.dropTableIfExists('agora_meeting_agenda_points')
}
