/** Confirmation utilisateur (suppression, etc.). */
export function userConfirm(message: string): boolean {
  // eslint-disable-next-line no-alert -- dialogue natif volontaire, sans dépendance UI
  return window.confirm(message)
}

/** Alerte utilisateur simple. */
export function userAlert(message: string): void {
  // eslint-disable-next-line no-alert -- dialogue natif volontaire, sans dépendance UI
  window.alert(message)
}
