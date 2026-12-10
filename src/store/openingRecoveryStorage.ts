/** One original recovery snapshot per profile, removed with that profile's saves. */
export const openingRecoveryBackupKey = (profileId: string) =>
  `bbmobilenew:openingRecovery:v1:${encodeURIComponent(profileId)}`

export const openingRecoveryDismissalKey = (profileId: string) =>
  `bbmobilenew:openingRecoveryDismissed:v1:${encodeURIComponent(profileId)}`
