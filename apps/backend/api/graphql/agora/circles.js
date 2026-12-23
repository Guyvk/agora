/**
 * Agora: the GraphQL part of the Circles page. Schema in circles.graphql; the
 * logic (who sees what) is in lib/agora/circles.js.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { circlesFor } from '../../../lib/agora/circles'

export const agoraCirclesTypeDefs = readFileSync(join(__dirname, 'circles.graphql')).toString()

export function makeAgoraCirclesQueries () {
  return {
    agoraCircles: (root, args, context) => circlesFor(context.currentUserId)
  }
}
