<script setup lang="ts">
import type { AppUser, AppUserForm, AppUserRole } from '@/types/auth'
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
} from 'firebase/firestore'
import { computed, onMounted, ref } from 'vue'
import { db } from '@/firebase'
import {
  AuthFirebaseError,
  createUserAccountAsAdmin,
  sendUserPasswordReset,
  updateUserProfile,
} from '@/services/auth-firebase'
import { ROLE_LABELS, isAdminRole } from '@/types/auth'
import { writeAuditLog } from '@/utils/audit-log'
import { formatDateFr } from '@/utils/date'
import { rebuildLoginDirectoryFromUsers, removeLoginDirectoryEntry } from '@/utils/login-directory'
import { assertPasswordPolicy, PASSWORD_POLICY_HINT } from '@/utils/password-policy'
import { userConfirm } from '@/utils/user-prompt'

defineOptions({
  name: 'UtilisateurManager',
})

const usersCol = collection(db, 'utilisateurs')
const accountStore = useAppAccountStore()

const users = ref<AppUser[]>([])
const loading = ref(false)
const saving = ref(false)
const search = ref('')
const showForm = ref(false)
const isEdit = ref(false)

const isAdmin = computed(() => isAdminRole(accountStore.role))

const toast = ref({
  show: false,
  type: 'success' as 'success' | 'error',
  message: '',
})

const form = ref<AppUserForm>({
  id: null,
  email: '',
  nom: '',
  role: 'secretaire',
  password: '',
  actif: true,
})

const roleOptions: AppUserRole[] = ['secretaire', 'doyen', 'finance', 'super_admin']

function showToast(type: 'success' | 'error', message: string) {
  toast.value = { show: true, type, message }
  setTimeout(() => {
    toast.value.show = false
  }, 4000)
}

function mapUser(docSnap: { id: string, data: () => Record<string, unknown> }): AppUser {
  const data = docSnap.data()
  const role = String(data.role ?? 'secretaire') as AppUserRole
  return {
    id: docSnap.id,
    email: String(data.email ?? ''),
    nom: String(data.nom ?? ''),
    role: roleOptions.includes(role) ? role : 'secretaire',
    actif: data.actif !== false,
    createdAt: String(data.createdAt ?? ''),
    updatedAt: String(data.updatedAt ?? ''),
  }
}

async function loadUsers() {
  if (!isAdmin.value) {
    return
  }
  loading.value = true
  try {
    const snap = await getDocs(usersCol)
    users.value = snap.docs.map(mapUser).sort((a, b) => a.email.localeCompare(b.email, 'fr'))
    void rebuildLoginDirectoryFromUsers().catch(() => {})
  }
  catch {
    showToast('error', 'Impossible de charger les utilisateurs')
  }
  finally {
    loading.value = false
  }
}

onMounted(loadUsers)

const filteredUsers = computed(() =>
  users.value.filter(u =>
    [u.email, u.nom, ROLE_LABELS[u.role]].join(' ').toLowerCase().includes(search.value.toLowerCase()),
  ),
)

function resetForm() {
  form.value = {
    id: null,
    email: '',
    nom: '',
    role: 'secretaire',
    password: '',
    actif: true,
  }
}

function openAdd() {
  if (!isAdmin.value) {
    return
  }
  isEdit.value = false
  resetForm()
  showForm.value = true
}

function openEdit(u: AppUser) {
  if (!isAdmin.value) {
    return
  }
  isEdit.value = true
  form.value = {
    id: u.id,
    email: u.email,
    nom: u.nom,
    role: u.role,
    password: '',
    actif: u.actif,
  }
  showForm.value = true
}

function closeForm() {
  showForm.value = false
}

async function save() {
  if (!isAdmin.value) {
    showToast('error', 'Seul un administrateur peut gérer les comptes utilisateurs')
    return
  }

  const email = form.value.email.trim().toLowerCase()
  if (!email || !form.value.nom.trim()) {
    showToast('error', 'E-mail et nom sont obligatoires')
    return
  }
  if (!isEdit.value) {
    try {
      assertPasswordPolicy(form.value.password)
    }
    catch (e) {
      showToast('error', (e as Error).message)
      return
    }
  }

  const duplicate = users.value.find(
    u => u.email.toLowerCase() === email && u.id !== form.value.id,
  )
  if (duplicate) {
    showToast('error', 'Cet e-mail est déjà utilisé')
    return
  }

  saving.value = true
  try {
    if (isEdit.value && form.value.id) {
      await updateUserProfile(form.value.id, {
        nom: form.value.nom,
        role: form.value.role,
        actif: form.value.actif,
        email,
      })
      showToast('success', 'Utilisateur mis à jour')
      await writeAuditLog({
        action: 'modification',
        entity: 'utilisateur',
        entityId: form.value.id,
        details: `${email} — ${ROLE_LABELS[form.value.role]}`,
      })
    }
    else {
      const uid = await createUserAccountAsAdmin({
        email,
        password: form.value.password,
        nom: form.value.nom,
        role: form.value.role,
        actif: form.value.actif,
      })
      await writeAuditLog({
        action: 'creation',
        entity: 'utilisateur',
        entityId: uid,
        details: `Création ${email} (${ROLE_LABELS[form.value.role]})`,
      })
      showToast('success', 'Compte Firebase créé avec le rôle sélectionné')
    }
    closeForm()
    await loadUsers()
  }
  catch (err) {
    if (err instanceof AuthFirebaseError) {
      showToast('error', err.message)
    }
    else {
      showToast('error', 'Erreur lors de l’enregistrement')
    }
  }
  finally {
    saving.value = false
  }
}

async function remove(u: AppUser) {
  if (!isAdmin.value) {
    return
  }
  if (u.id === accountStore.userId) {
    showToast('error', 'Vous ne pouvez pas supprimer votre propre compte')
    return
  }
  if (!userConfirm(
    `Retirer le profil de « ${u.email} » ? Le compte Firebase Auth reste actif : désactivez-le ou supprimez-le dans la console Firebase si nécessaire.`,
  )) {
    return
  }
  try {
    await deleteDoc(doc(db, 'utilisateurs', u.id))
    await removeLoginDirectoryEntry(u.email)
    await writeAuditLog({
      action: 'suppression',
      entity: 'utilisateur',
      entityId: u.id,
      details: `Profil supprimé ${u.email}`,
    })
    showToast('success', 'Profil utilisateur supprimé')
    await loadUsers()
  }
  catch {
    showToast('error', 'Erreur lors de la suppression')
  }
}

async function toggleActif(u: AppUser) {
  if (!isAdmin.value) {
    return
  }
  if (u.id === accountStore.userId && u.actif) {
    showToast('error', 'Vous ne pouvez pas désactiver votre propre compte')
    return
  }
  try {
    await updateUserProfile(u.id, { actif: !u.actif })
    await writeAuditLog({
      action: 'modification',
      entity: 'utilisateur',
      entityId: u.id,
      details: u.actif ? `Désactivation ${u.email}` : `Activation ${u.email}`,
    })
    await loadUsers()
  }
  catch {
    showToast('error', 'Impossible de modifier le statut')
  }
}

async function sendReset(u: AppUser) {
  try {
    await sendUserPasswordReset(u.email)
    showToast('success', `E-mail de réinitialisation envoyé à ${u.email}`)
  }
  catch (err) {
    if (err instanceof AuthFirebaseError) {
      showToast('error', err.message)
    }
    else {
      showToast('error', 'Envoi impossible')
    }
  }
}
</script>

<template>
  <div class="text-slate-900 bg-slate-50 min-h-screen dark:text-slate-100 dark:bg-slate-950">
    <div
      v-if="toast.show"
      class="text-sm text-white font-medium px-4 py-3 rounded-xl shadow-lg left-4 right-4 top-4 fixed z-[9999] sm:max-w-md sm:left-auto sm:right-6 sm:top-6"
      :class="toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500'"
    >
      {{ toast.message }}
    </div>

    <div v-if="!isAdmin" class="mx-auto p-12 text-center max-w-2xl">
      <p class="text-lg text-rose-600 font-medium">
        Accès réservé aux administrateurs (doyen ou super administrateur).
      </p>
    </div>

    <div v-else class="mx-auto p-6 max-w-7xl">
      <div class="mb-6 px-6 py-5 rounded-2xl bg-white flex flex-wrap gap-4 ring-1 ring-slate-200 shadow-sm items-center justify-between dark:bg-slate-900 dark:ring-slate-700">
        <div>
          <h1 class="text-2xl font-semibold">
            Utilisateurs & rôles
          </h1>
          <p class="text-sm text-slate-500 mt-1 dark:text-slate-400">
            Création des comptes Firebase (e-mail / mot de passe) et attribution du type : secrétaire, doyen, finances ou super administrateur.
          </p>
        </div>
        <button
          type="button"
          class="text-sm text-white font-medium px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700"
          @click="openAdd"
        >
          + Nouvel utilisateur
        </button>
      </div>

      <div class="mb-4 p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
        <input
          v-model="search"
          placeholder="Rechercher par e-mail, nom…"
          class="text-sm px-4 py-2.5 outline-none border border-slate-300 rounded-xl bg-slate-50 w-full dark:border-slate-700 focus:border-blue-500 dark:bg-slate-800 md:max-w-md"
        >
      </div>

      <div class="rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm overflow-hidden dark:bg-slate-900 dark:ring-slate-700">
        <div v-if="loading" class="text-slate-500 p-8 text-center">
          Chargement…
        </div>
        <div v-else-if="filteredUsers.length === 0" class="text-slate-500 p-12 text-center">
          Aucun utilisateur.
        </div>
        <div v-else class="overflow-x-auto">
          <table class="text-sm text-left w-full">
            <thead class="text-xs text-slate-500 bg-slate-50 uppercase dark:bg-slate-800">
              <tr>
                <th class="px-6 py-3">
                  E-mail
                </th>
                <th class="px-6 py-3">
                  Nom
                </th>
                <th class="px-6 py-3">
                  Type de compte
                </th>
                <th class="px-6 py-3">
                  Statut
                </th>
                <th class="px-6 py-3">
                  Créé le
                </th>
                <th class="px-6 py-3 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody class="divide-slate-200 divide-y dark:divide-slate-700">
              <tr v-for="u in filteredUsers" :key="u.id" class="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td class="font-medium px-6 py-4">
                  {{ u.email }}
                </td>
                <td class="px-6 py-4">
                  {{ u.nom }}
                </td>
                <td class="px-6 py-4">
                  <span class="text-xs text-indigo-800 font-medium px-2.5 py-1 rounded-full bg-indigo-100 dark:text-indigo-200 dark:bg-indigo-900/40">
                    {{ ROLE_LABELS[u.role] }}
                  </span>
                </td>
                <td class="px-6 py-4">
                  <button
                    type="button"
                    class="text-xs font-medium px-2.5 py-1 rounded-full"
                    :class="u.actif ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
                    @click="toggleActif(u)"
                  >
                    {{ u.actif ? 'Actif' : 'Inactif' }}
                  </button>
                </td>
                <td class="text-slate-500 px-6 py-4">
                  {{ u.createdAt ? formatDateFr(u.createdAt) : '—' }}
                </td>
                <td class="px-6 py-4 text-right">
                  <div class="flex flex-wrap gap-2 justify-end">
                    <button type="button" class="text-sm px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800" @click="sendReset(u)">
                      Réinit. MDP
                    </button>
                    <button type="button" class="text-sm px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800" @click="openEdit(u)">
                      Modifier
                    </button>
                    <button type="button" class="text-sm text-rose-700 px-3 py-1.5 rounded-lg bg-rose-100 dark:text-rose-300 dark:bg-rose-900/30" @click="remove(u)">
                      Supprimer
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="mt-6 gap-4 grid md:grid-cols-2 xl:grid-cols-4">
        <div v-for="r in roleOptions" :key="r" class="p-4 rounded-xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
          <h3 class="text-slate-800 font-semibold dark:text-slate-100">
            {{ ROLE_LABELS[r] }}
          </h3>
          <p class="text-xs text-slate-500 mt-2 dark:text-slate-400">
            <template v-if="r === 'secretaire'">
              Dossiers (clients intégrés), agenda, pièces juridiques, notes honoraires
            </template>
            <template v-else-if="r === 'doyen'">
              Avocats (détail dossiers, historique), rapports BI, utilisateurs, audit
            </template>
            <template v-else-if="r === 'super_admin'">
              Accès complet à toutes les vues et modules de l’application
            </template>
            <template v-else>
              Paiements et suivi financier
            </template>
          </p>
        </div>
      </div>
    </div>

    <AppModalOverlay :open="showForm && isAdmin" max-width="max-w-lg" @close="closeForm">
      <div class="app-modal-overlay__body p-6">
        <h2 class="text-lg font-semibold mb-4">
          {{ isEdit ? 'Modifier l’utilisateur' : 'Nouvel utilisateur (Firebase Auth)' }}
        </h2>
        <form class="space-y-4" @submit.prevent="save">
          <div>
            <label class="text-sm font-medium mb-1 block">E-mail (connexion)</label>
            <input
              v-model="form.email"
              type="email"
              :disabled="isEdit"
              class="text-sm px-3 py-2 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800 disabled:opacity-60"
              required
            >
          </div>
          <div>
            <label class="text-sm font-medium mb-1 block">Nom complet</label>
            <input v-model="form.nom" class="text-sm px-3 py-2 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800" required>
          </div>
          <div>
            <label class="text-sm font-medium mb-1 block">Type de compte</label>
            <select v-model="form.role" class="text-sm px-3 py-2 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800">
              <option v-for="r in roleOptions" :key="r" :value="r">
                {{ ROLE_LABELS[r] }}
              </option>
            </select>
          </div>
          <div v-if="!isEdit">
            <label class="text-sm font-medium mb-1 block">Mot de passe initial</label>
            <input
              v-model="form.password"
              type="password"
              class="text-sm px-3 py-2 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800"
              required
              placeholder="Mot de passe sécurisé"
            >
            <p class="text-xs text-slate-500 mt-1">
              {{ PASSWORD_POLICY_HINT }}
            </p>
          </div>
          <p v-else class="text-xs text-slate-500">
            Pour changer le mot de passe, utilisez le bouton « Réinit. MDP » (e-mail Firebase).
          </p>
          <label class="text-sm flex gap-2 items-center">
            <input v-model="form.actif" type="checkbox" class="rounded">
            Compte actif (connexion autorisée)
          </label>
          <div class="pt-2 flex gap-2 justify-end">
            <button type="button" class="text-sm px-4 py-2 rounded-xl ring-1 ring-slate-300" @click="closeForm">
              Annuler
            </button>
            <button type="submit" class="text-sm text-white px-4 py-2 rounded-xl bg-blue-600" :disabled="saving">
              {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </div>
        </form>
      </div>
    </AppModalOverlay>
  </div>
</template>
