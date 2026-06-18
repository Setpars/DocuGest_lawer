<script setup lang="ts">
import type { AppUserRole, AuditLogEntry } from '@/types/auth'
import type { AuditUserRef } from '@/utils/audit-log'
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore'
import { computed, onMounted, ref, watch } from 'vue'
import { db } from '@/firebase'
import { formatAuditEntityDisplay, formatAuditRole } from '@/utils/audit-log'
import { formatDateTimeFr } from '@/utils/date'

defineOptions({
  name: 'AuditLogViewer',
})

const auditCol = collection(db, 'audit_logs')
const usersCol = collection(db, 'utilisateurs')

const entries = ref<AuditLogEntry[]>([])
const usersById = ref<Map<string, AuditUserRef>>(new Map())
const loading = ref(false)
const search = ref('')
const filterAction = ref('')
const currentPage = ref(1)
const pageSize = ref(20)

const ACTION_LABELS: Record<string, string> = {
  connexion: 'Connexion',
  deconnexion: 'Déconnexion',
  creation: 'Création',
  modification: 'Modification',
  suppression: 'Suppression',
  consultation: 'Consultation',
}

function mapEntry(docSnap: { id: string, data: () => Record<string, unknown> }): AuditLogEntry {
  const d = docSnap.data()
  return {
    id: docSnap.id,
    userId: String(d.userId ?? ''),
    userLogin: String(d.userLogin ?? ''),
    userRole: (d.userRole ?? '') as AppUserRole | '',
    action: String(d.action ?? ''),
    entity: String(d.entity ?? ''),
    entityId: String(d.entityId ?? ''),
    details: String(d.details ?? ''),
    createdAt: String(d.createdAt ?? ''),
  }
}

async function loadUserDirectory() {
  try {
    const snap = await getDocs(usersCol)
    const map = new Map<string, AuditUserRef>()
    for (const d of snap.docs) {
      const data = d.data()
      map.set(d.id, {
        email: String(data.email ?? ''),
        nom: String(data.nom ?? ''),
      })
    }
    usersById.value = map
  }
  catch {
    usersById.value = new Map()
  }
}

function entityDisplay(e: AuditLogEntry) {
  return formatAuditEntityDisplay(
    {
      entity: e.entity,
      entityId: e.entityId,
      details: e.details,
      userLogin: e.userLogin,
    },
    usersById.value,
  )
}

async function loadLogs() {
  loading.value = true
  try {
    await loadUserDirectory()
    const snap = await getDocs(
      query(auditCol, orderBy('createdAt', 'desc'), limit(500)),
    )
    entries.value = snap.docs.map(mapEntry)
  }
  catch {
    await loadUserDirectory()
    const snap = await getDocs(auditCol)
    entries.value = snap.docs
      .map(mapEntry)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 500)
  }
  finally {
    loading.value = false
  }
}

onMounted(loadLogs)

watch([search, filterAction], () => {
  currentPage.value = 1
})

const filtered = computed(() =>
  entries.value.filter((e) => {
    const q = search.value.toLowerCase()
    const matchSearch = !q || [
      e.userLogin,
      e.details,
      e.entity,
      e.entityId,
      e.action,
      entityDisplay(e),
    ].join(' ').toLowerCase().includes(q)
    const matchAction = !filterAction.value || e.action === filterAction.value
    return matchSearch && matchAction
  }),
)

const totalPages = computed(() =>
  Math.max(1, Math.ceil(filtered.value.length / pageSize.value)),
)

const paginated = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})

function actionLabel(action: string) {
  return ACTION_LABELS[action] ?? action
}

function actionClass(action: string) {
  if (action === 'suppression') {
    return 'bg-destructive/15 text-destructive'
  }
  if (action === 'creation') {
    return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
  }
  if (action === 'modification') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
  }
  if (action === 'connexion') {
    return 'bg-primary/15 text-primary'
  }
  return 'bg-muted text-muted-foreground'
}
</script>

<template>
  <div class="audit-page text-foreground">
    <div class="mx-auto p-6 max-w-7xl">
      <div class="mb-6 px-6 py-5 rounded-2xl bg-card ring-1 ring-border shadow-sm">
        <h1 class="text-2xl font-semibold">
          Journal d’audit
        </h1>
        <p class="text-sm text-muted-foreground mt-1">
          Historique des actions (connexions, créations, modifications, suppressions).
        </p>
      </div>

      <div class="mb-4 p-4 rounded-2xl bg-card gap-3 grid ring-1 ring-border shadow-sm md:grid-cols-3">
        <input
          v-model="search"
          placeholder="Rechercher…"
          class="text-sm text-foreground px-3 py-2 outline-none border border-border rounded-xl bg-background focus:border-primary md:col-span-2"
        >
        <select
          v-model="filterAction"
          class="text-sm text-foreground px-3 py-2 outline-none border border-border rounded-xl bg-background focus:border-primary"
        >
          <option value="">
            Toutes les actions
          </option>
          <option v-for="(label, key) in ACTION_LABELS" :key="key" :value="key">
            {{ label }}
          </option>
        </select>
      </div>

      <p class="text-sm text-muted-foreground mb-2">
        {{ filtered.length }} entrée(s) — page {{ currentPage }} / {{ totalPages }}
      </p>

      <div class="rounded-2xl bg-card ring-1 ring-border shadow-sm overflow-hidden">
        <div v-if="loading" class="text-muted-foreground p-8 text-center">
          Chargement…
        </div>
        <div v-else-if="paginated.length === 0" class="text-muted-foreground p-12 text-center">
          Aucune entrée d’audit.
        </div>
        <div v-else class="overflow-x-auto">
          <table class="text-sm text-left w-full">
            <thead class="text-xs text-muted-foreground tracking-wide bg-muted/50 uppercase">
              <tr>
                <th class="font-medium px-4 py-3">
                  Date
                </th>
                <th class="font-medium px-4 py-3">
                  Utilisateur
                </th>
                <th class="font-medium px-4 py-3">
                  Rôle
                </th>
                <th class="font-medium px-4 py-3">
                  Action
                </th>
                <th class="font-medium px-4 py-3">
                  Entité
                </th>
                <th class="font-medium px-4 py-3">
                  Détails
                </th>
              </tr>
            </thead>
            <tbody class="divide-border divide-y">
              <tr
                v-for="e in paginated"
                :key="e.id"
                class="transition-colors hover:bg-muted/30"
              >
                <td class="text-muted-foreground px-4 py-3 whitespace-nowrap">
                  {{ e.createdAt ? formatDateTimeFr(e.createdAt) : '—' }}
                </td>
                <td class="font-medium px-4 py-3">
                  {{ e.userLogin || '—' }}
                </td>
                <td class="px-4 py-3">
                  {{ formatAuditRole(e.userRole) }}
                </td>
                <td class="px-4 py-3">
                  <span class="text-xs font-medium px-2.5 py-0.5 rounded-full" :class="actionClass(e.action)">
                    {{ actionLabel(e.action) }}
                  </span>
                </td>
                <td class="px-4 py-3">
                  {{ entityDisplay(e) }}
                </td>
                <td
                  class="text-muted-foreground px-4 py-3 max-w-xs truncate"
                  :title="e.details"
                >
                  {{ e.details || '—' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          v-if="totalPages > 1"
          class="p-4 border-t border-border flex gap-2 justify-center"
        >
          <button
            type="button"
            class="text-sm text-foreground font-medium px-3 py-1.5 border border-border rounded-lg bg-background transition-colors hover:bg-muted disabled:opacity-40"
            :disabled="currentPage <= 1"
            @click="currentPage--"
          >
            Précédent
          </button>
          <button
            type="button"
            class="text-sm text-foreground font-medium px-3 py-1.5 border border-border rounded-lg bg-background transition-colors hover:bg-muted disabled:opacity-40"
            :disabled="currentPage >= totalPages"
            @click="currentPage++"
          >
            Suivant
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.audit-page {
  /* Hérite du fond de la zone principale de l’app (--g-main-area-bg) */
  min-height: 100%;
}
</style>
