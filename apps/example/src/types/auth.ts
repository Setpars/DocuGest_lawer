/** Rôles métier de l’application (cabinet d’avocats). */
export type AppUserRole = 'secretaire' | 'doyen' | 'finance' | 'super_admin'

export const APP_USER_ROLES: AppUserRole[] = ['secretaire', 'doyen', 'finance', 'super_admin']

/** Rôles avec droits d’administration (utilisateurs, audit Firestore). */
export const ADMIN_ROLES: AppUserRole[] = ['doyen', 'super_admin']

export function isAdminRole(role: AppUserRole | '' | undefined): boolean {
  return !!role && (ADMIN_ROLES as string[]).includes(role)
}

/** Profil Firestore `utilisateurs/{uid}` — uid = Firebase Auth. */
export interface AppUser {
  id: string
  email: string
  nom: string
  role: AppUserRole
  actif: boolean
  createdAt: string
  updatedAt: string
}

export interface AppUserForm {
  id: string | null
  email: string
  nom: string
  role: AppUserRole
  password: string
  actif: boolean
}

/** Session applicative après connexion Firebase. */
export interface AuthSession {
  token: string
  account: string
  avatar: string
  user: AppUser
  permissions: string[]
}

export interface AuditLogEntry {
  id: string
  userId: string
  userLogin: string
  userRole: AppUserRole | ''
  action: string
  entity: string
  entityId: string
  details: string
  createdAt: string
}

export const ROLE_LABELS: Record<AppUserRole, string> = {
  secretaire: 'Secrétaire',
  doyen: 'Doyen (administration)',
  finance: 'Chargé des finances',
  super_admin: 'Super administrateur',
}
