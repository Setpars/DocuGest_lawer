export type AgendaType = 'rendez-vous' | 'audience'

/** Événement agenda lié à un dossier (#idDossier). */
export interface AgendaEntry {
  id: string
  dossierId: string
  date: string
  type: AgendaType
  heure: string
  jour: string
  description: string
}

export interface AgendaFormData {
  id: string | null
  dossierId: string
  date: string
  type: AgendaType
  heure: string
  jour: string
  description: string
}
