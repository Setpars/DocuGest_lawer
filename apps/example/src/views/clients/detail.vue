<script setup lang="ts">
import type { ClientFormData, ClientWithDossiers } from '@/types/client'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import ClientFormFields from '@/components/ClientFormFields/index.vue'
import { PERMISSIONS } from '@/constants/permissions'
import { useDomainClientsStore } from '@/store/modules/domain/clients'
import {

  clientFormFromRecord,

} from '@/types/client'
import { formatAvocatsLabel } from '@/utils/affectation'
import { writeAuditLog } from '@/utils/audit-log'
import { formatDateFr } from '@/utils/date'
import { parseDossierResultat, RESULTAT_ISSUE_META } from '@/utils/dossier-resultat'

defineOptions({
  name: 'ClientDetailPage',
})

const route = useRoute()
const clientsStore = useDomainClientsStore()
const { auth: hasAuth } = useAppAuth()

const canViewActiveDossiers = computed(() =>
  hasAuth(PERMISSIONS.dossiers) || hasAuth(PERMISSIONS.dossiersConsultation),
)

const loading = ref(true)
const error = ref('')
const saveError = ref('')
const client = ref<ClientWithDossiers | null>(null)
const isEditing = ref(false)
const saving = ref(false)
const clientForm = ref<ClientFormData>({
  clientId: null,
  nom: '',
  genre: '',
  nationalite: '',
  adresse: '',
  numTel: '',
  email: '',
})

const clientId = computed(() => String(route.params.clientId ?? ''))

const canEditClient = computed(() =>
  Boolean(clientId.value && !clientId.value.startsWith('dossier:')),
)

const saveBlockedReason = computed(() => {
  if (!clientForm.value.nom.trim()) {
    return 'Le nom est obligatoire.'
  }
  return ''
})

const openDossiers = computed(() =>
  (client.value?.dossiers ?? []).filter(d => d.statut === 'Ouvert' || d.statut === 'En cours'),
)

const clientAvocatsSummary = computed(() => {
  const names = new Set<string>()
  for (const dossier of client.value?.dossiers ?? []) {
    for (const avocat of dossier.avocats) {
      if (avocat.nom && avocat.nom !== 'Avocat inconnu') {
        names.add(avocat.nom)
      }
    }
  }
  return names.size > 0 ? [...names].join(', ') : 'Aucun avocat assigné'
})

function dossierResultatIssue(resultat?: string) {
  return parseDossierResultat(resultat)
}

const statutClass: Record<string, string> = {
  'Ouvert': 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  'En cours': 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  'Suspendu': 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  'Clos': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
}

function applyClientToForm() {
  if (!client.value) {
    return
  }
  clientForm.value = clientFormFromRecord(client.value)
}

function startEdit() {
  if (!canEditClient.value || !client.value) {
    return
  }
  applyClientToForm()
  saveError.value = ''
  isEditing.value = true
}

function cancelEdit() {
  isEditing.value = false
  saveError.value = ''
  applyClientToForm()
}

async function load() {
  loading.value = true
  error.value = ''
  isEditing.value = false
  try {
    if (!clientId.value) {
      error.value = 'Client introuvable.'
      return
    }
    client.value = await clientsStore.fetchClientDetail(clientId.value)
    if (!client.value) {
      error.value = 'Ce client n’existe pas ou a été supprimé.'
    }
    else {
      applyClientToForm()
      if (route.query.edit === '1' && canEditClient.value) {
        isEditing.value = true
      }
    }
  }
  catch {
    error.value = 'Erreur lors du chargement de la fiche client.'
  }
  finally {
    loading.value = false
  }
}

async function saveClient() {
  if (saving.value || saveBlockedReason.value) {
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    clientForm.value.clientId = clientId.value
    await clientsStore.updateClient(clientForm.value)
    await writeAuditLog({
      action: 'modification',
      entity: 'client',
      entityId: clientId.value,
      details: clientForm.value.nom,
    })
    isEditing.value = false
    refreshClientFromStore()
  }
  catch (err) {
    saveError.value = err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.'
  }
  finally {
    saving.value = false
  }
}

function refreshClientFromStore() {
  if (!clientId.value || loading.value) {
    return
  }
  const next = clientsStore.getClientDetail(clientId.value)
  if (!next) {
    if (!clientsStore.loading) {
      error.value = 'Ce client n’existe pas ou a été supprimé.'
    }
    return
  }
  error.value = ''
  client.value = next
  if (!isEditing.value) {
    applyClientToForm()
  }
}

watch(clientId, () => {
  void load()
})

watch(
  () => [clientsStore.registry, clientsStore.dossiersRaw, clientsStore.affectationsRaw] as const,
  () => {
    if (client.value && clientId.value) {
      refreshClientFromStore()
    }
  },
  { deep: true },
)

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="text-foreground p-4 min-h-full sm:p-6">
    <div class="mx-auto max-w-5xl">
      <header class="mb-6 flex flex-wrap gap-3 items-center">
        <RouterLink
          :to="{ name: 'Clients' }"
          class="text-sm px-3 py-2 border border-border rounded-xl hover:bg-accent"
        >
          ← Liste clients
        </RouterLink>
        <h1 class="text-2xl font-semibold">
          Fiche client
        </h1>
      </header>

      <div v-if="loading" class="text-muted-foreground p-8 text-center rounded-2xl bg-card ring-1 ring-border">
        Chargement…
      </div>

      <div
        v-else-if="error"
        class="text-rose-800 p-6 border border-rose-200 rounded-2xl bg-rose-50 dark:text-rose-200 dark:border-rose-900 dark:bg-rose-950/40"
      >
        {{ error }}
      </div>

      <template v-else-if="client">
        <section class="mb-6 p-6 rounded-2xl bg-card ring-1 ring-border">
          <div class="flex flex-wrap gap-3 items-start justify-between">
            <div>
              <p class="text-xs text-primary tracking-wide font-semibold uppercase">
                Informations personnelles
              </p>
              <h2 v-if="!isEditing" class="text-xl font-semibold mt-1">
                {{ client.nom }}
              </h2>
              <h2 v-else class="text-xl font-semibold mt-1">
                Modifier le client
              </h2>
            </div>
            <div v-if="canEditClient && !isEditing" class="flex gap-2">
              <button
                type="button"
                class="text-sm font-medium px-3 py-2 border border-border rounded-xl hover:bg-accent"
                @click="startEdit"
              >
                Modifier
              </button>
            </div>
          </div>

          <p
            v-if="!canEditClient"
            class="text-sm text-amber-900 mt-3 px-3 py-2 border border-amber-200 rounded-xl bg-amber-50 dark:text-amber-100 dark:border-amber-900 dark:bg-amber-950/30"
          >
            Fiche déduite d’un dossier sans enregistrement client dédié. Ouvrez le dossier pour mettre à jour le client.
          </p>

          <form
            v-if="isEditing"
            class="mt-4"
            @submit.prevent="saveClient"
          >
            <ClientFormFields
              v-model="clientForm"
              edit-existing
              hint="Les dossiers liés à ce client seront mis à jour automatiquement."
              input-class="w-full rounded-xl border border-border bg-background px-4 py-2.5 text-sm"
            />
            <p v-if="saveError" class="text-sm text-rose-600 mt-3 dark:text-rose-400">
              {{ saveError }}
            </p>
            <div class="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                class="text-sm text-primary-foreground font-medium px-4 py-2 rounded-xl bg-primary disabled:opacity-50"
                :disabled="saving || Boolean(saveBlockedReason)"
                :title="saveBlockedReason"
              >
                {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
              </button>
              <button
                type="button"
                class="text-sm px-4 py-2 border border-border rounded-xl"
                :disabled="saving"
                @click="cancelEdit"
              >
                Annuler
              </button>
            </div>
          </form>

          <dl v-else class="mt-4 gap-3 grid sm:grid-cols-2">
            <div>
              <dt class="text-xs text-muted-foreground uppercase">
                Genre
              </dt>
              <dd class="font-medium mt-0.5">
                {{ client.genre || '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground uppercase">
                Nationalité
              </dt>
              <dd class="font-medium mt-0.5">
                {{ client.nationalite || '—' }}
              </dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-xs text-muted-foreground uppercase">
                Adresse
              </dt>
              <dd class="font-medium mt-0.5">
                {{ client.adresse || '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground uppercase">
                Téléphone
              </dt>
              <dd class="font-medium mt-0.5">
                {{ client.numTel || '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground uppercase">
                E-mail
              </dt>
              <dd class="font-medium mt-0.5">
                {{ client.email || '—' }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground uppercase">
                Total dossiers
              </dt>
              <dd class="text-2xl text-primary font-semibold mt-0.5">
                {{ client.dossiersCount }}
              </dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-xs text-muted-foreground uppercase">
                Avocat(s) en charge
              </dt>
              <dd class="font-medium mt-0.5">
                {{ clientAvocatsSummary }}
              </dd>
            </div>
          </dl>
        </section>

        <section
          v-if="openDossiers.length > 0"
          class="mb-6 px-5 py-4 border border-amber-200 rounded-2xl bg-amber-50 flex flex-wrap gap-3 items-center justify-between dark:border-amber-900 dark:bg-amber-950/30"
        >
          <p class="text-sm text-amber-900 dark:text-amber-100">
            <span class="font-semibold">{{ openDossiers.length }}</span>
            dossier{{ openDossiers.length > 1 ? 's' : '' }} ouvert(s) ou en cours
          </p>
          <RouterLink
            v-if="canViewActiveDossiers"
            :to="{ name: 'enCours' }"
            class="text-sm text-white font-medium px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700"
          >
            Voir les dossiers actifs
          </RouterLink>
        </section>

        <section class="rounded-2xl bg-card ring-1 ring-border">
          <div class="px-6 py-4 border-b border-border flex flex-wrap gap-3 items-start justify-between">
            <div>
              <h3 class="font-semibold">
                Tous les dossiers du client ({{ client.dossiersCount }})
              </h3>
              <p class="text-sm text-muted-foreground mt-1">
                Un client peut avoir plusieurs dossiers. Chaque dossier reste indépendant.
              </p>
            </div>
            <RouterLink
              v-if="canEditClient"
              :to="{ name: 'dossiers', query: { clientId, open: 'add' } }"
              class="text-sm text-primary-foreground font-medium px-4 py-2 rounded-xl bg-primary shrink-0"
            >
              + Nouveau dossier
            </RouterLink>
          </div>

          <div v-if="client.dossiers.length === 0" class="text-sm text-muted-foreground p-8 text-center">
            Aucun dossier lié pour le moment.
          </div>

          <ul v-else class="divide-border divide-y">
            <li
              v-for="dossier in client.dossiers"
              :key="dossier.id"
              class="px-6 py-4 flex flex-wrap gap-3 items-center justify-between"
            >
              <div class="flex-1 min-w-0">
                <p class="font-medium">
                  {{ dossier.motif }}
                </p>
                <p class="text-sm text-muted-foreground mt-0.5">
                  {{ dossier.juridiction || 'Juridiction non renseignée' }}
                  · Ouverture : {{ formatDateFr(dossier.date_ouverture) }}
                </p>
                <p class="text-sm mt-1">
                  <span class="text-muted-foreground">Avocat(s) :</span>
                  {{ formatAvocatsLabel(dossier.avocats) }}
                </p>
              </div>
              <div class="flex flex-wrap gap-2 items-center">
                <span
                  class="text-xs font-medium px-3 py-1 rounded-full"
                  :class="statutClass[dossier.statut] ?? 'bg-slate-100 text-slate-700'"
                >
                  {{ dossier.statut }}
                </span>
                <span
                  v-if="dossierResultatIssue(dossier.resultat)"
                  class="text-xs font-medium px-3 py-1 rounded-full"
                  :class="RESULTAT_ISSUE_META[dossierResultatIssue(dossier.resultat)!].badgeClass"
                >
                  {{ RESULTAT_ISSUE_META[dossierResultatIssue(dossier.resultat)!].label }}
                </span>
              </div>
              <RouterLink
                :to="{
                  name: 'dossierFiche',
                  params: { dossierId: dossier.id },
                  query: { from: 'client', clientId },
                }"
                class="text-sm text-primary-foreground font-medium px-3 py-2 rounded-xl bg-primary"
              >
                Fiche de suivi
              </RouterLink>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>
