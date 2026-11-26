/**
 * Reasons the collab server gives when it refuses or closes a board connection. They reach the
 * client as the `reason` of an authentication failure or of a document close.
 */
export const collabCloseReasons = {
  /** The user already holds the maximum number of open board connections. */
  tooManyConnections: 'too-many-connections',
  /** The update would take the board document over the maximum size. */
  documentTooLarge: 'document-too-large',
  /** A renewed token carries a different role: the client authenticates again. */
  permissionsChanged: 'permissions-changed',
} as const;

export type CollabCloseReason = (typeof collabCloseReasons)[keyof typeof collabCloseReasons];
