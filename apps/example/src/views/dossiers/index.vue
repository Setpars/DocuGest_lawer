<script setup lang="ts">
import type { ClientFormData } from '@/types/client'
import type { AffectationRecord, DossierAvocatSummary } from '@/utils/affectation'
import type { Devise } from '@/utils/currency'
import type { DossierListView, DossierStatut } from '@/utils/dossier-view-map'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  updateDoc,
} from 'firebase/firestore'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import ClientFormFields from '@/components/ClientFormFields/index.vue'
import DynamicSelect from '@/components/DynamicSelect/index.vue'
import { usePaiementsRealtime } from '@/composables/usePaiementsRealtime'
import { DOSSIER_MESSAGES } from '@/constants/dossier-messages'
import { PERMISSIONS } from '@/constants/permissions'
import { db } from '@/firebase'
import { useDomainClientsStore } from '@/store/modules/domain/clients'
import {

  clientFormFromDossierFields,
  clientFormFromRecord,
  emptyClientForm,
} from '@/types/client'
import {

  formatAvocatsLabel,
  getAffectationsForDossier,
  resolveDossierAvocats,
} from '@/utils/affectation'
import { collectUniqueStrings } from '@/utils/collect-field-suggestions'
import { DEVISE_OPTIONS, formatMoney } from '@/utils/currency'
import { formatDateFr } from '@/utils/date'
import { getDossierPaiementSummary, hasDossierFinancialData } from '@/utils/dossier-paiement'
import { parseDossierResultat, RESULTAT_ISSUE_META } from '@/utils/dossier-resultat'
import { hasDossierActiveAssignment } from '@/utils/dossier-suivi'
import {

  mapDossierDocFromRaw,
} from '@/utils/dossier-view-map'
import { userConfirm } from '@/utils/user-prompt'

type Dossier = DossierListView

type Affectation = AffectationRecord & {
  date_affectation?: string
  statut?: string
}

const STATUT_META: Record<DossierStatut, { label: string, badgeClass: string }> = {
  'Ouvert': {
    label: 'Ouvert',
    badgeClass: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  },
  'En cours': {
    label: 'En cours',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  },
  'Suspendu': {
    label: 'Suspendu',
    badgeClass: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  },
  'Clos': {
    label: 'Clos',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  },
}

const dossiersCol = collection(db, 'dossiers')
const route = useRoute()
const router = useRouter()
const clientsStore = useDomainClientsStore()
const { auth: hasAuth } = useAppAuth()
const canManageDossiers = computed(() => hasAuth(PERMISSIONS.dossiers))
const canManagePaiements = computed(() => hasAuth(PERMISSIONS.paiements))
const canViewFinances = computed(() =>
  hasAuth(PERMISSIONS.paiements)
  || hasAuth(PERMISSIONS.dossiers)
  || hasAuth(PERMISSIONS.dossiersConsultation),
)
const canNoteHonoraire = computed(() => hasAuth(PERMISSIONS.noteHonoraire))
const canViewClients = computed(() => hasAuth(PERMISSIONS.clients))
const isConsultationOnly = computed(() => !canManageDossiers.value && hasAuth(PERMISSIONS.dossiersConsultation))

const {
  paiements: allPaiements,
  start: startPaiementsRealtime,
} = usePaiementsRealtime(db)
const dossiers = computed(() =>
  clientsStore.dossiersRaw.map(item => mapDossierDocFromRaw(item)),
)
const affectations = computed(() => clientsStore.affectationsRaw as Affectation[])
const avocats = computed(() => clientsStore.avocatsRaw)
const search = ref('')
const filterStatut = ref<'' | DossierStatut>('')
const loading = computed(() => clientsStore.loading && !clientsStore.loaded)
const saving = ref(false)
const isOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)
const selectedJurisdiction = ref<string | null>(null)

const showForm = ref(false)
const showDetail = ref(false)
const isEdit = ref(false)
const selected = ref<Dossier | null>(null)

const toast = ref({
  show: false,
  type: 'success' as 'success' | 'error',
  message: '',
})

const form = ref({
  id: null as string | null,
  motif: '',
  partie_en_cause: '',
  date_ouverture: '',
  date_fermeture: null as string | null,
  resume_affaire: '',
  statut: 'Ouvert' as DossierStatut,
  juridiction: '',
  montantHonorairesTotal: '',
  deviseHonoraires: 'CDF' as Devise,
})

const clientForm = ref<ClientFormData>(emptyClientForm())

const linkedClientDossiersCount = computed(() => {
  const id = clientForm.value.clientId?.trim()
  if (!id || id.startsWith('dossier:')) {
    return 0
  }
  const client = clientsStore.registry.find(item => item.id === id)
  if (!client) {
    return 0
  }
  return clientsStore.getClientDossiersCount(client)
})

const sortKey = ref<keyof Dossier>('date_ouverture')
const sortOrder = ref<'asc' | 'desc'>('desc')
const currentPage = ref(1)
const itemsPerPage = ref(12)

function showToast(type: 'success' | 'error', message: string) {
  toast.value = { show: true, type, message }
  setTimeout(() => {
    toast.value.show = false
  }, 3000)
}

function formatDate(value?: string | null) {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

const avocatNameMap = computed(() => {
  const map: Record<string, string> = {}
  for (const item of avocats.value) {
    map[item.id] = item.nom
  }
  return map
})

function getDossierAvocats(dossier: Dossier): DossierAvocatSummary[] {
  return resolveDossierAvocats(
    dossier.id,
    affectations.value,
    avocatNameMap.value,
    dossier.avocatId,
  )
}

function isDossierAssigne(dossier: Dossier): boolean {
  return hasDossierActiveAssignment(dossier.id, affectations.value, dossier.avocatId)
}

function updateOnlineStatus() {
  isOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true
}

function clearDossierDeepLinkQuery() {
  const hasClientId = typeof route.query.clientId === 'string' && route.query.clientId.length > 0
  const hasOpen = route.query.open === 'add'
  const hasDossierId = typeof route.query.dossierId === 'string' && route.query.dossierId.length > 0
  if (!hasClientId && !hasOpen && !hasDossierId) {
    return
  }
  const nextQuery = { ...route.query }
  delete nextQuery.clientId
  delete nextQuery.open
  delete nextQuery.dossierId
  router.replace({ query: nextQuery })
}

async function applyRouteQueryActions() {
  const dossierId = typeof route.query.dossierId === 'string' ? route.query.dossierId : ''
  if (dossierId && !showDetail.value) {
    openDossierFromQuery()
    return
  }

  const shouldOpenAdd = route.query.open === 'add'
  const queryClientId = typeof route.query.clientId === 'string' ? route.query.clientId : ''
  if ((shouldOpenAdd || queryClientId) && canManageDossiers.value && !showForm.value) {
    await openAdd()
  }
}

function openDossierFromQuery() {
  const dossierId = typeof route.query.dossierId === 'string' ? route.query.dossierId : ''
  if (!dossierId) {
    return
  }
  const dossier = dossiers.value.find(item => item.id === dossierId)
  if (dossier) {
    view(dossier)
    return
  }
  if (clientsStore.loaded && !clientsStore.loading) {
    router.push({ name: 'dossierFiche', params: { dossierId } })
  }
}

watch(dossiers, (list) => {
  if (!selected.value) {
    return
  }
  const updated = list.find(item => item.id === selected.value?.id)
  if (updated) {
    selected.value = updated
  }
})

const selectedPaiements = computed(() => {
  if (!selected.value) {
    return []
  }
  return allPaiements.value
    .filter(p => p.dossierId === selected.value!.id)
    .sort((a, b) => String(b.date_paiement).localeCompare(String(a.date_paiement)))
})

const selectedPaiementSummary = computed(() => {
  if (!selected.value) {
    return null
  }
  const ref = {
    id: selected.value.id,
    motif: selected.value.motif,
    clientNom: selected.value.clientNom,
    juridiction: selected.value.juridiction,
    montantHonorairesTotal: selected.value.montantHonorairesTotal,
    deviseHonoraires: selected.value.deviseHonoraires,
  }
  return getDossierPaiementSummary(ref, selectedPaiements.value)
})

const hasSelectedFinancialInfo = computed(() => {
  if (!selected.value) {
    return false
  }
  return hasDossierFinancialData(
    selected.value.montantHonorairesTotal,
    selectedPaiements.value.length,
  )
})

onMounted(() => {
  if (canViewFinances.value) {
    startPaiementsRealtime()
  }
  void clientsStore.loadRegistry().then(() => applyRouteQueryActions())
  updateOnlineStatus()
  window.addEventListener('online', updateOnlineStatus)
  window.addEventListener('offline', updateOnlineStatus)
})

watch(
  () => [route.query.clientId, route.query.open, route.query.dossierId] as const,
  () => {
    void applyRouteQueryActions()
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('online', updateOnlineStatus)
  window.removeEventListener('offline', updateOnlineStatus)
})

watch([search, filterStatut, selectedJurisdiction], () => {
  currentPage.value = 1
})

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

const inputClass
  = 'w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800'

watch(() => form.value.statut, (statut) => {
  if (statut === 'Clos') {
    if (!form.value.date_fermeture) {
      form.value.date_fermeture = todayIsoDate()
    }
  }
  else {
    form.value.date_fermeture = null
  }
})

function getFormValidationErrors(): string[] {
  const missing: string[] = []
  if (!clientForm.value.nom.trim()) {
    missing.push('Nom du client')
  }
  if (!form.value.motif.trim()) {
    missing.push('Intitulé de l’affaire')
  }
  if (!form.value.partie_en_cause.trim()) {
    missing.push('Partie adverse')
  }
  if (!form.value.juridiction.trim()) {
    missing.push('Juridiction')
  }
  if (!form.value.date_ouverture) {
    missing.push('Date d’ouverture')
  }
  return missing
}

const formValidationErrors = computed(() => getFormValidationErrors())

const juridictionOptions = computed(() =>
  collectUniqueStrings([
    ...dossiers.value.map(item => item.juridiction),
    ...clientsStore.juridictionSuggestions,
  ]),
)

const motifOptions = computed(() => clientsStore.motifSuggestions)

const partieEnCauseOptions = computed(() => clientsStore.partieEnCauseSuggestions)

const deviseFormOptions = computed(() => {
  const codes = collectUniqueStrings([
    ...DEVISE_OPTIONS.map(o => o.value),
    ...clientsStore.deviseSuggestions,
  ])
  return codes.map((code) => {
    const known = DEVISE_OPTIONS.find(o => o.value === code)
    return { value: code as Devise, label: known?.label ?? code }
  })
})

const {
  suggestion: juridictionSuggestion,
  onJuridictionManualInput,
  applySuggestion: applyJuridictionSuggestion,
  dismissSuggestion: dismissJuridictionSuggestion,
  resetJuridictionDetection,
  lockJuridictionManual,
  flushJuridictionForSave,
} = useJuridictionFromMotif(
  computed(() => form.value.motif),
  computed({
    get: () => form.value.juridiction,
    set: (value: string) => {
      form.value.juridiction = value
    },
  }),
  juridictionOptions,
)

function resetForm() {
  form.value = {
    id: null,
    motif: '',
    partie_en_cause: '',
    date_ouverture: todayIsoDate(),
    date_fermeture: null,
    resume_affaire: '',
    statut: 'Ouvert',
    juridiction: '',
    montantHonorairesTotal: '',
    deviseHonoraires: 'CDF',
  }
}

async function prefillClientFromRoute() {
  const queryClientId = typeof route.query.clientId === 'string' ? route.query.clientId : ''
  if (!queryClientId || queryClientId.startsWith('dossier:')) {
    return
  }
  await clientsStore.loadRegistry()
  const record = await clientsStore.fetchClientRecord(queryClientId)
  if (record) {
    clientForm.value = clientFormFromRecord(record)
  }
}

async function openAdd() {
  closeDetail()
  isEdit.value = false
  resetForm()
  clientForm.value = emptyClientForm()
  resetJuridictionDetection()
  if (selectedJurisdiction.value) {
    form.value.juridiction = selectedJurisdiction.value
    lockJuridictionManual()
  }
  await prefillClientFromRoute()
  showForm.value = true
}

function edit(dossier: Dossier) {
  isEdit.value = true
  form.value = {
    id: dossier.id,
    motif: dossier.motif || '',
    partie_en_cause: dossier.partie_en_cause || '',
    date_ouverture: dossier.date_ouverture || '',
    date_fermeture: dossier.date_fermeture,
    resume_affaire: dossier.resume_affaire || '',
    statut: dossier.statut || 'Ouvert',
    juridiction: dossier.juridiction || '',
    montantHonorairesTotal: dossier.montantHonorairesTotal ? String(dossier.montantHonorairesTotal) : '',
    deviseHonoraires: dossier.deviseHonoraires || 'CDF',
  }
  resetJuridictionDetection()
  clientForm.value = clientFormFromDossierFields(dossier)
  if (dossier.juridiction?.trim()) {
    lockJuridictionManual()
  }
  showForm.value = true
}

function view(dossier: Dossier) {
  selected.value = dossier
  showDetail.value = true
}

function closeForm() {
  showForm.value = false
  clearDossierDeepLinkQuery()
}

function closeDetail() {
  showDetail.value = false
}

const selectedAvocats = computed(() => {
  if (!selected.value) {
    return []
  }
  return getDossierAvocats(selected.value)
})

const selectedResultatIssue = computed(() =>
  parseDossierResultat(selected.value?.resultat),
)

async function save() {
  if (saving.value) {
    return
  }
  saving.value = true

  try {
    flushJuridictionForSave()

    const missing = getFormValidationErrors()
    if (missing.length > 0) {
      showToast('error', `Champs obligatoires : ${missing.join(', ')}`)
      return
    }

    if (!isOnline.value) {
      showToast('error', 'Connexion indisponible. Vérifiez votre réseau.')
      return
    }

    const clientSnapshot = await clientsStore.syncForDossier(clientForm.value)
    if (!clientSnapshot) {
      showToast('error', 'Le nom du client est obligatoire.')
      return
    }

    const payload = {
      motif: form.value.motif,
      partie_en_cause: form.value.partie_en_cause,
      date_ouverture: form.value.date_ouverture,
      date_fermeture: form.value.statut === 'Clos' ? form.value.date_fermeture : null,
      resume_affaire: form.value.resume_affaire,
      statut: form.value.statut,
      juridiction: form.value.juridiction.trim(),
      clientId: clientSnapshot.clientId,
      clientNom: clientSnapshot.clientNom,
      clientGenre: clientSnapshot.clientGenre,
      clientNationalite: clientSnapshot.clientNationalite,
      clientAdresse: clientSnapshot.clientAdresse,
      clientTelephone: clientSnapshot.clientTelephone,
      montantHonorairesTotal: Number(form.value.montantHonorairesTotal) || 0,
      deviseHonoraires: form.value.deviseHonoraires,
    }

    if (isEdit.value && form.value.id) {
      await updateDoc(doc(db, 'dossiers', form.value.id), payload)
      showToast('success', 'Dossier modifié avec succès')
    }
    else {
      await addDoc(dossiersCol, {
        ...payload,
        createdAt: new Date().toISOString(),
      })
      showToast('success', 'Dossier créé avec succès')
    }

    closeForm()
  }
  catch (error: unknown) {
    const code = String((error as { code?: string })?.code || '')
    if (code.includes('unavailable') || code.includes('failed-precondition')) {
      showToast('error', 'Service indisponible. Réessayez dans quelques instants.')
    }
    else {
      const message = error instanceof Error ? error.message : 'Erreur lors de l’enregistrement'
      showToast('error', message)
    }
  }
  finally {
    saving.value = false
  }
}

async function remove(id: string) {
  const dossier = dossiers.value.find(item => item.id === id)
  const affs = getAffectationsForDossier(affectations.value, id)
  const avocatNoms = dossier
    ? getDossierAvocats(dossier).map(item => item.nom).join(', ')
    : ''

  const message = avocatNoms
    ? `Supprimer le dossier « ${dossier?.motif ?? ''} » ?\n\nLe suivi par ${avocatNoms} sera également annulé.`
    : `Supprimer définitivement le dossier « ${dossier?.motif ?? ''} » ?`

  if (!userConfirm(message)) {
    return
  }

  try {
    await Promise.all(
      affs.map(item => deleteDoc(doc(db, 'affectations', item.id))),
    )
    await deleteDoc(doc(db, 'dossiers', id))
    showToast('success', 'Dossier supprimé')
    if (selected.value?.id === id) {
      showDetail.value = false
    }
  }
  catch {
    showToast('error', 'Erreur lors de la suppression')
  }
}

const totals = computed(() => {
  const list = dossiers.value
  const assignes = list.filter(item => isDossierAssigne(item)).length
  return {
    total: list.length,
    ouvert: list.filter(item => item.statut === 'Ouvert').length,
    enCours: list.filter(item => item.statut === 'En cours').length,
    assignes,
    sansAvocat: list.length - assignes,
  }
})

const filtered = computed(() => {
  const q = search.value.toLowerCase().trim()
  return dossiers.value.filter((dossier) => {
    const avocatNoms = getDossierAvocats(dossier).map(item => item.nom).join(' ')

    const matchSearch = !q || [
      dossier.motif,
      dossier.partie_en_cause,
      dossier.resume_affaire,
      dossier.juridiction,
      dossier.statut,
      dossier.clientNom,
      avocatNoms,
    ].some(value => String(value).toLowerCase().includes(q))

    const matchJurisdiction = !selectedJurisdiction.value || dossier.juridiction === selectedJurisdiction.value
    const matchStatut = !filterStatut.value || dossier.statut === filterStatut.value
    return matchSearch && matchJurisdiction && matchStatut
  })
})

const sorted = computed(() => {
  const data = [...filtered.value]
  data.sort((a, b) => {
    const aVal = a[sortKey.value] ?? ''
    const bVal = b[sortKey.value] ?? ''
    return sortOrder.value === 'asc'
      ? String(aVal).localeCompare(String(bVal), 'fr', { sensitivity: 'base' })
      : String(bVal).localeCompare(String(aVal), 'fr', { sensitivity: 'base' })
  })
  return data
})

const totalPages = computed(() => Math.max(1, Math.ceil(sorted.value.length / itemsPerPage.value)))

const paginated = computed(() => {
  const start = (currentPage.value - 1) * itemsPerPage.value
  return sorted.value.slice(start, start + itemsPerPage.value)
})

const visiblePages = computed(() => {
  const total = totalPages.value
  const current = currentPage.value
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1)
  }
  const pages = new Set([1, total, current, current - 1, current + 1])
  return [...pages].filter(page => page >= 1 && page <= total).sort((a, b) => a - b)
})

function goToPage(page: number) {
  if (page < 1 || page > totalPages.value) {
    return
  }
  currentPage.value = page
}

function selectJurisdiction(jurisdiction: string | null) {
  selectedJurisdiction.value = jurisdiction
  currentPage.value = 1
}

function getSuiviLabel(dossier: Dossier): string {
  return formatAvocatsLabel(getDossierAvocats(dossier))
}

function editFromDetail() {
  if (!selected.value) {
    return
  }
  const dossier = selected.value
  closeDetail()
  edit(dossier)
}

function noteHonoraireQueryForDossier(dossier: Dossier) {
  const query: Record<string, string> = { dossierId: dossier.id }
  if (dossier.noteHonoraireId) {
    query.documentId = dossier.noteHonoraireId
  }
  return query
}
</script>

<template>
  <div class="text-slate-900 bg-slate-50 min-h-full dark:text-slate-100 dark:bg-slate-950">
    <div
      v-if="toast.show"
      class="text-sm text-white font-medium px-4 py-3 rounded-xl shadow-lg left-4 right-4 top-4 fixed z-[2100] sm:max-w-md sm:left-auto sm:right-6 sm:top-6"
      :class="toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500'"
    >
      {{ toast.message }}
    </div>

    <div v-if="!isOnline" class="mx-auto px-6 pt-6 max-w-[1600px]">
      <div class="text-sm text-amber-800 font-medium px-4 py-3 rounded-xl bg-amber-100 dark:text-amber-200 dark:bg-amber-900/30">
        Connexion perdue. Les enregistrements peuvent être retardés.
      </div>
    </div>

    <div class="mx-auto p-4 max-w-[1600px] sm:p-6">
      <div class="mb-6 px-4 py-4 rounded-2xl bg-white flex flex-col gap-4 ring-1 ring-slate-200 shadow-sm sm:px-6 sm:py-5 dark:bg-slate-900 lg:flex-row dark:ring-slate-700 lg:items-center lg:justify-between">
        <div>
          <h1 class="text-2xl font-semibold">
            {{ isConsultationOnly ? 'Consultation des dossiers' : 'Gestion des dossiers' }}
          </h1>
          <p class="text-sm text-slate-500 mt-1 dark:text-slate-400">
            {{
              isConsultationOnly
                ? 'Consultez la liste des affaires et accédez aux détails et à la situation financière.'
                : 'Créez et suivez les affaires. Un dossier n’est pris en charge que lorsqu’un avocat lui est assigné.'
            }}
          </p>
          <p class="text-sm text-slate-600 mt-2 dark:text-slate-300">
            <span class="font-medium">{{ totals.assignes }}</span> assigné(s)
            · <span class="font-medium">{{ totals.sansAvocat }}</span> en attente d’avocat
          </p>
        </div>

        <div v-if="canManageDossiers" class="flex flex-wrap gap-3 items-center">
          <button
            type="button"
            class="text-sm text-white font-medium px-4 py-2.5 rounded-xl bg-blue-600"
            @click="openAdd"
          >
            + Nouveau dossier
          </button>
        </div>
      </div>

      <div class="mb-6 gap-4 grid sm:grid-cols-2 xl:grid-cols-4">
        <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
          <div class="text-sm text-slate-500">
            Total
          </div>
          <div class="text-2xl font-semibold mt-2">
            {{ totals.total }}
          </div>
          <p class="text-xs text-slate-500 mt-1">
            Dossiers enregistrés
          </p>
        </div>
        <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
          <div class="text-sm text-slate-500">
            Ouverts / En cours
          </div>
          <div class="text-2xl text-blue-600 font-semibold mt-2">
            {{ totals.ouvert + totals.enCours }}
          </div>
          <p class="text-xs text-slate-500 mt-1">
            Affaires actives
          </p>
        </div>
        <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
          <div class="text-sm text-slate-500">
            Assignés
          </div>
          <div class="text-2xl text-emerald-600 font-semibold mt-2">
            {{ totals.assignes }}
          </div>
          <p class="text-xs text-slate-500 mt-1">
            Suivis par un avocat
          </p>
        </div>
        <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
          <div class="text-sm text-slate-500">
            Sans avocat
          </div>
          <div class="text-2xl text-amber-600 font-semibold mt-2">
            {{ totals.sansAvocat }}
          </div>
          <p class="text-xs text-slate-500 mt-1">
            Disponibles à l’assignation
          </p>
        </div>
      </div>

      <div class="mb-6 p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
        <div class="gap-3 grid md:grid-cols-[1fr_auto_auto] md:items-center">
          <input
            v-model="search"
            placeholder="Rechercher (motif, client, juridiction, avocat…)"
            class="text-sm px-4 py-2.5 outline-none border border-slate-300 rounded-xl bg-slate-50 w-full dark:border-slate-700 focus:border-blue-500 dark:bg-slate-800"
          >
          <select
            v-model="filterStatut"
            class="text-sm px-4 py-2.5 border border-slate-300 rounded-xl dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="">
              Tous les statuts
            </option>
            <option value="Ouvert">
              Ouvert
            </option>
            <option value="En cours">
              En cours
            </option>
            <option value="Suspendu">
              Suspendu
            </option>
            <option value="Clos">
              Clos
            </option>
          </select>
          <div class="text-sm text-slate-500">
            {{ sorted.length }} résultat(s)
          </div>
        </div>
      </div>

      <div class="gap-6 grid lg:grid-cols-[280px_1fr]">
        <aside class="rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
          <div class="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
            <h2 class="text-sm text-slate-500 tracking-wide font-semibold uppercase">
              Juridictions
            </h2>
          </div>

          <div class="p-4 max-h-[60vh] overflow-y-auto">
            <button
              type="button"
              class="text-sm mb-2 px-3 py-2 text-left rounded-xl flex w-full transition items-center justify-between"
              :class="!selectedJurisdiction ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' : 'hover:bg-slate-50 dark:hover:bg-slate-800'"
              @click="selectJurisdiction(null)"
            >
              <span>Tous les dossiers</span>
              <span class="text-xs font-medium">{{ dossiers.length }}</span>
            </button>

            <button
              v-for="jurisdiction in juridictionOptions"
              :key="jurisdiction"
              type="button"
              class="text-sm mb-2 px-3 py-2 text-left rounded-xl flex w-full transition items-center justify-between"
              :class="selectedJurisdiction === jurisdiction ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' : 'hover:bg-slate-50 dark:hover:bg-slate-800'"
              @click="selectJurisdiction(jurisdiction)"
            >
              <span class="pr-2 truncate">{{ jurisdiction }}</span>
              <span class="text-xs px-2 py-0.5 rounded-full bg-slate-100 shrink-0 dark:bg-slate-800">
                {{ dossiers.filter((item) => item.juridiction === jurisdiction).length }}
              </span>
            </button>
          </div>
        </aside>

        <main>
          <div v-if="loading" class="text-slate-500 p-8 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
            Chargement des dossiers…
          </div>

          <div v-else-if="paginated.length === 0" class="p-12 text-center rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
            <p class="text-slate-500">
              Aucun dossier ne correspond à vos critères.
            </p>
            <button
              v-if="canManageDossiers"
              class="text-sm text-white mt-4 px-4 py-2 rounded-xl bg-blue-600"
              @click="openAdd"
            >
              Créer un dossier
            </button>
          </div>

          <div v-else class="p-5 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
            <div class="gap-4 grid 2xl:grid-cols-4 sm:grid-cols-2 xl:grid-cols-3">
              <article
                v-for="dossier in paginated"
                :key="dossier.id"
                class="p-4 border border-slate-200 rounded-2xl bg-slate-50 flex flex-col transition dark:border-slate-700 dark:bg-slate-800 hover:shadow-lg hover:-translate-y-0.5"
              >
                <button type="button" class="text-left flex flex-col gap-3 w-full items-start" @click="view(dossier)">
                  <div class="flex gap-2 w-full items-start justify-between">
                    <span
                      class="text-xs font-medium px-2.5 py-0.5 rounded-full"
                      :class="STATUT_META[dossier.statut]?.badgeClass ?? STATUT_META.Ouvert.badgeClass"
                    >
                      {{ dossier.statut }}
                    </span>
                    <span
                      v-if="dossier.statut !== 'Clos'"
                      class="text-xs font-medium px-2.5 py-0.5 rounded-full"
                      :class="isDossierAssigne(dossier)
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'"
                    >
                      {{ isDossierAssigne(dossier) ? 'Assigné' : 'Sans avocat' }}
                    </span>
                  </div>

                  <h3 class="text-slate-900 font-semibold line-clamp-2 dark:text-slate-100">
                    {{ dossier.motif }}
                  </h3>
                  <p class="text-xs text-slate-500">
                    {{ dossier.juridiction }}
                  </p>
                  <p class="text-sm text-slate-600 dark:text-slate-300">
                    <span class="text-slate-500">Client :</span>
                    <RouterLink
                      v-if="dossier.clientId && canViewClients"
                      :to="{ name: 'clientDetail', params: { clientId: dossier.clientId } }"
                      class="text-primary font-medium hover:underline"
                      @click.stop
                    >
                      {{ dossier.clientNom || '—' }}
                    </RouterLink>
                    <span v-else>{{ dossier.clientNom || '—' }}</span>
                  </p>
                  <p class="text-xs text-slate-500">
                    <span class="text-slate-600 font-medium dark:text-slate-400">Suivi :</span>
                    {{ getSuiviLabel(dossier) }}
                  </p>
                </button>

                <div class="mt-4 pt-3 border-t border-slate-200 flex flex-wrap gap-2 dark:border-slate-700">
                  <RouterLink
                    :to="{ name: 'dossierFiche', params: { dossierId: dossier.id } }"
                    class="text-xs text-violet-800 font-medium px-2.5 py-1.5 rounded-lg bg-violet-100 dark:text-violet-200 dark:bg-violet-900/40"
                  >
                    Fiche suivi
                  </RouterLink>
                  <button class="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700" @click="view(dossier)">
                    Détail
                  </button>
                  <button
                    v-if="canManageDossiers"
                    class="text-xs text-blue-700 font-medium px-2.5 py-1.5 rounded-lg bg-blue-100 dark:bg-blue-900/40"
                    @click="edit(dossier)"
                  >
                    Modifier
                  </button>
                  <button
                    v-if="canManageDossiers"
                    class="text-xs text-rose-700 font-medium px-2.5 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-900/40"
                    @click="remove(dossier.id)"
                  >
                    Supprimer
                  </button>
                </div>
              </article>
            </div>

            <div v-if="totalPages > 1" class="mt-6 pt-4 border-t border-slate-200 flex flex-wrap gap-3 items-center justify-between dark:border-slate-700">
              <p class="text-sm text-slate-500">
                Page {{ currentPage }} / {{ totalPages }}
              </p>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  class="text-sm px-3 py-2 border rounded-xl dark:border-slate-700 disabled:opacity-50"
                  :disabled="currentPage === 1"
                  @click="goToPage(currentPage - 1)"
                >
                  Précédent
                </button>
                <button
                  v-for="page in visiblePages"
                  :key="page"
                  type="button"
                  class="text-sm px-3 py-2 rounded-xl"
                  :class="page === currentPage ? 'bg-blue-600 text-white' : 'border border-slate-300 dark:border-slate-700'"
                  @click="goToPage(page)"
                >
                  {{ page }}
                </button>
                <button
                  type="button"
                  class="text-sm px-3 py-2 border rounded-xl dark:border-slate-700 disabled:opacity-50"
                  :disabled="currentPage === totalPages"
                  @click="goToPage(currentPage + 1)"
                >
                  Suivant
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="showDetail"
        class="app-modal-overlay"
        @click="closeDetail"
      >
        <div class="app-modal-overlay__wrap app-modal-overlay__wrap--center">
          <div class="app-modal-overlay__dialog max-w-4xl" @click.stop>
            <div class="px-4 py-4 border-b border-slate-200 flex shrink-0 flex-col gap-3 sm:px-6 dark:border-slate-700 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <h2 class="text-xl font-semibold truncate">
                  {{ selected?.motif }}
                </h2>
                <p class="text-sm text-slate-500">
                  {{ selected?.juridiction }}
                </p>
              </div>
              <button type="button" class="text-sm px-3 py-2 border rounded-xl shrink-0" @click="closeDetail">
                Fermer
              </button>
            </div>

            <div class="overscroll-contain flex-1 min-h-0 overflow-y-auto">
              <div class="gap-0 grid lg:grid-cols-[1.3fr_1fr]">
                <div class="p-4 border-b border-slate-200 space-y-4 sm:p-6 lg:border-b-0 lg:border-r dark:border-slate-700">
                  <div class="flex flex-wrap gap-2">
                    <span
                      v-if="selected"
                      class="text-xs font-medium px-3 py-1 rounded-full"
                      :class="STATUT_META[selected.statut]?.badgeClass"
                    >
                      {{ selected.statut }}
                    </span>
                    <span
                      class="text-xs font-medium px-3 py-1 rounded-full"
                      :class="selectedAvocats.length
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'"
                    >
                      {{ selectedAvocats.length ? `${selectedAvocats.length} avocat(s) assigné(s)` : 'En attente d’assignation' }}
                    </span>
                    <span
                      v-if="selectedResultatIssue"
                      class="text-xs font-medium px-3 py-1 rounded-full"
                      :class="RESULTAT_ISSUE_META[selectedResultatIssue].badgeClass"
                    >
                      {{ RESULTAT_ISSUE_META[selectedResultatIssue].label }}
                    </span>
                  </div>

                  <div
                    v-if="selectedAvocats.length"
                    class="p-4 border border-emerald-200 rounded-xl bg-emerald-50/80 dark:border-emerald-900 dark:bg-emerald-950/30"
                  >
                    <div class="text-xs text-emerald-800 font-semibold uppercase dark:text-emerald-200">
                      Avocat(s) en charge
                    </div>
                    <ul class="text-sm mt-2 space-y-1.5">
                      <li
                        v-for="avocat in selectedAvocats"
                        :key="avocat.id"
                        class="text-emerald-900 font-medium dark:text-emerald-100"
                      >
                        {{ avocat.nom }}
                        <span v-if="avocat.role" class="text-emerald-700 font-normal dark:text-emerald-300">
                          — {{ avocat.role }}
                        </span>
                      </li>
                    </ul>
                  </div>

                  <div class="gap-3 grid sm:grid-cols-2">
                    <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                      <div class="text-xs text-slate-500 uppercase">
                        Ouverture
                      </div>
                      <div class="font-medium mt-1">
                        {{ formatDate(selected?.date_ouverture) }}
                      </div>
                    </div>
                    <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                      <div class="text-xs text-slate-500 uppercase">
                        Fermeture
                      </div>
                      <div class="font-medium mt-1">
                        {{ formatDate(selected?.date_fermeture) }}
                      </div>
                    </div>
                    <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800 sm:col-span-2">
                      <div class="text-xs text-slate-500 uppercase">
                        Partie en cause
                      </div>
                      <div class="font-medium mt-1">
                        {{ selected?.partie_en_cause }}
                      </div>
                    </div>
                  </div>

                  <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                    <div class="text-xs text-slate-500 mb-2 uppercase">
                      Résumé de l’affaire
                    </div>
                    <p class="text-sm text-slate-700 leading-relaxed dark:text-slate-300">
                      {{ selected?.resume_affaire || 'Aucun résumé renseigné.' }}
                    </p>
                  </div>
                </div>

                <div class="p-4 space-y-4 sm:p-6">
                  <div class="flex flex-wrap gap-2 items-center justify-between">
                    <div class="text-sm text-slate-700 font-semibold dark:text-slate-200">
                      Informations client
                    </div>
                    <RouterLink
                      v-if="selected?.clientId && canViewClients"
                      :to="{ name: 'clientDetail', params: { clientId: selected.clientId } }"
                      class="text-xs text-primary font-medium hover:underline"
                      @click="closeDetail"
                    >
                      Fiche client complète →
                    </RouterLink>
                  </div>

                  <div class="p-4 border border-slate-200 rounded-xl dark:border-slate-700">
                    <div class="text-xs text-slate-500">
                      Nom
                    </div>
                    <div class="font-medium mt-1">
                      {{ selected?.clientNom || '—' }}
                    </div>
                  </div>

                  <div class="gap-3 grid sm:grid-cols-2">
                    <div class="p-4 border border-slate-200 rounded-xl dark:border-slate-700">
                      <div class="text-xs text-slate-500">
                        Genre
                      </div>
                      <div class="font-medium mt-1">
                        {{ selected?.clientGenre || '—' }}
                      </div>
                    </div>
                    <div class="p-4 border border-slate-200 rounded-xl dark:border-slate-700">
                      <div class="text-xs text-slate-500">
                        Nationalité
                      </div>
                      <div class="font-medium mt-1">
                        {{ selected?.clientNationalite || '—' }}
                      </div>
                    </div>
                  </div>

                  <div class="p-4 border border-slate-200 rounded-xl dark:border-slate-700">
                    <div class="text-xs text-slate-500">
                      Adresse
                    </div>
                    <div class="font-medium mt-1">
                      {{ selected?.clientAdresse || '—' }}
                    </div>
                  </div>

                  <div class="p-4 border border-slate-200 rounded-xl dark:border-slate-700">
                    <div class="text-xs text-slate-500">
                      Téléphone
                    </div>
                    <div class="font-medium mt-1">
                      {{ selected?.clientTelephone || '—' }}
                    </div>
                  </div>

                  <div
                    v-if="canViewFinances && selected && !hasSelectedFinancialInfo"
                    class="text-sm text-amber-900 p-4 border border-amber-200 rounded-xl bg-amber-50/80 dark:text-amber-100 dark:border-amber-900 dark:bg-amber-950/40"
                  >
                    <p class="font-medium">
                      Aucune information financière disponible pour ce dossier.
                    </p>
                    <p class="text-xs text-amber-800/90 mt-1 dark:text-amber-200/90">
                      Aucun montant d’honoraires ni paiement enregistré pour l’instant.
                    </p>
                  </div>

                  <div
                    v-else-if="canViewFinances && selectedPaiementSummary && hasSelectedFinancialInfo"
                    class="p-4 border border-violet-200 rounded-xl bg-violet-50/50 dark:border-violet-900 dark:bg-violet-900/20"
                  >
                    <div class="text-sm text-violet-900 font-semibold mb-3 dark:text-violet-200">
                      Situation financière
                    </div>
                    <dl class="text-sm gap-2 grid">
                      <div class="flex gap-2 justify-between">
                        <dt class="text-slate-500">
                          Montant dû
                        </dt>
                        <dd class="font-medium">
                          {{ formatMoney(selectedPaiementSummary.montantDu, selectedPaiementSummary.devise) }}
                        </dd>
                      </div>
                      <div class="flex gap-2 justify-between">
                        <dt class="text-slate-500">
                          Total versé
                        </dt>
                        <dd class="text-emerald-700 font-medium dark:text-emerald-300">
                          {{ formatMoney(selectedPaiementSummary.montantVerse, selectedPaiementSummary.devise) }}
                        </dd>
                      </div>
                      <div class="pt-2 border-t border-violet-200 flex gap-2 justify-between dark:border-violet-800">
                        <dt class="text-slate-500">
                          Solde restant
                        </dt>
                        <dd class="text-amber-800 font-semibold dark:text-amber-200">
                          {{ formatMoney(selectedPaiementSummary.reste, selectedPaiementSummary.devise) }}
                        </dd>
                      </div>
                    </dl>
                    <div v-if="selectedPaiements.length" class="mt-4">
                      <p class="text-xs text-slate-500 font-semibold mb-2 uppercase">
                        Historique des paiements
                      </p>
                      <ul class="text-xs max-h-40 overflow-y-auto space-y-2">
                        <li
                          v-for="p in selectedPaiements"
                          :key="p.id"
                          class="px-3 py-2 border border-violet-100 rounded-lg bg-white/80 dark:border-violet-900 dark:bg-slate-900/50"
                        >
                          <div class="font-medium flex gap-2 justify-between">
                            <span>{{ formatDateFr(p.date_paiement) }}</span>
                            <span>{{ formatMoney(p.montant_payer, p.devise) }}</span>
                          </div>
                          <p class="text-slate-500 mt-0.5">
                            {{ p.type_paiement }} · {{ p.description || 'Sans référence' }}
                          </p>
                        </li>
                      </ul>
                    </div>
                    <p v-else class="text-xs text-slate-500 mt-3">
                      Aucun paiement enregistré.
                    </p>
                  </div>

                  <div
                    v-else
                    class="p-4 border border-violet-200 rounded-xl bg-violet-50/50 dark:border-violet-900 dark:bg-violet-900/20"
                  >
                    <div class="text-xs text-slate-500">
                      Honoraires — montant total à payer
                    </div>
                    <div class="text-violet-900 font-semibold mt-1 dark:text-violet-200">
                      <template v-if="selected && selected.montantHonorairesTotal > 0">
                        {{ formatMoney(selected.montantHonorairesTotal, selected.deviseHonoraires) }}
                      </template>
                      <span v-else class="text-amber-700 font-normal dark:text-amber-300">Non défini — à renseigner dans Modifier</span>
                    </div>
                  </div>

                  <p
                    v-if="selected && selected.statut !== 'Clos' && !isDossierAssigne(selected)"
                    class="text-xs text-amber-900 p-3 border border-amber-200 rounded-xl bg-amber-50 dark:text-amber-100 dark:border-amber-900 dark:bg-amber-950/40"
                  >
                    {{
                      !hasSelectedFinancialInfo
                        ? DOSSIER_MESSAGES.unassignedNoDocuments
                        : DOSSIER_MESSAGES.unassigned
                    }}
                  </p>
                </div>
              </div>
            </div>

            <div class="px-4 py-4 border-t border-slate-200 flex shrink-0 flex-col gap-2 sm:px-6 dark:border-slate-700 sm:flex-row sm:flex-wrap sm:justify-end">
              <RouterLink
                v-if="selected"
                :to="{ name: 'dossierFiche', params: { dossierId: selected.id } }"
                class="text-sm text-white font-medium px-4 py-2.5 text-center rounded-xl bg-violet-600 w-full hover:bg-violet-700 sm:w-auto"
                @click="closeDetail"
              >
                {{ canViewFinances && isConsultationOnly ? 'Voir la situation financière' : 'Fiche de suivi complète' }}
              </RouterLink>
              <RouterLink
                v-if="selected && canManagePaiements"
                :to="{ name: 'paiement', query: { dossierId: selected.id, open: 'add' } }"
                class="text-sm text-violet-800 font-medium px-4 py-2.5 text-center rounded-xl bg-violet-100 w-full dark:text-violet-200 dark:bg-violet-900/40 sm:w-auto"
                @click="closeDetail"
              >
                Enregistrer un paiement
              </RouterLink>
              <RouterLink
                v-if="selected && canNoteHonoraire && !selected.noteHonoraireId"
                :to="{ name: 'noteHonoraire', query: { dossierId: selected.id } }"
                class="text-sm text-emerald-800 font-medium px-4 py-2.5 text-center rounded-xl bg-emerald-100 w-full dark:text-emerald-200 dark:bg-emerald-900/40 sm:w-auto"
                @click="closeDetail"
              >
                Établir note honoraire
              </RouterLink>
              <RouterLink
                v-else-if="selected && canNoteHonoraire && selected.noteHonoraireId"
                :to="{ name: 'noteHonoraire', query: noteHonoraireQueryForDossier(selected) }"
                class="text-sm text-emerald-800 font-medium px-4 py-2.5 text-center rounded-xl bg-emerald-100 w-full dark:text-emerald-200 dark:bg-emerald-900/40 sm:w-auto"
                @click="closeDetail"
              >
                Ouvrir la note honoraire
              </RouterLink>
              <button
                v-if="selected && canManageDossiers"
                type="button"
                class="text-sm text-blue-700 font-medium px-4 py-2.5 rounded-xl bg-blue-100 w-full dark:bg-blue-900/40 sm:w-auto"
                @click="editFromDetail"
              >
                Modifier
              </button>
              <button type="button" class="text-sm px-4 py-2.5 border rounded-xl w-full sm:w-auto" @click="closeDetail">
                Fermer
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="showForm"
        class="app-modal-overlay"
        @click="closeForm"
      >
        <div class="app-modal-overlay__wrap app-modal-overlay__wrap--center">
          <div class="app-modal-overlay__dialog max-w-3xl" @click.stop>
            <div class="px-4 py-4 border-b border-slate-200 shrink-0 sm:px-6 dark:border-slate-700">
              <h2 class="text-xl font-semibold">
                {{ isEdit ? 'Modifier le dossier' : 'Nouveau dossier' }}
              </h2>
              <p class="text-sm text-slate-500 mt-1">
                {{ isEdit ? 'Mettez à jour les informations ci-dessous.' : 'Renseignez les sections dans l’ordre. L’assignation de l’avocat se fait ensuite dans Avocats.' }}
              </p>
            </div>

            <div class="px-4 py-5 overscroll-contain flex-1 min-h-0 overflow-y-auto sm:px-6">
              <div class="space-y-8">
                <!-- 1. Client -->
                <section class="space-y-4">
                  <header class="pb-2 border-b border-slate-200 flex gap-3 items-center dark:border-slate-700">
                    <span class="text-sm text-blue-800 font-semibold rounded-full bg-blue-100 flex shrink-0 h-8 w-8 items-center justify-center dark:text-blue-200 dark:bg-blue-900/50">1</span>
                    <div>
                      <h3 class="text-sm font-semibold">
                        Client
                      </h3>
                      <p class="text-xs text-slate-500">
                        Détection automatique par nom, téléphone ou e-mail. Un client existant est lié sans recréer sa fiche.
                      </p>
                    </div>
                  </header>
                  <p
                    v-if="!isEdit && clientForm.clientId && linkedClientDossiersCount > 0"
                    class="text-sm text-blue-900 mb-4 px-4 py-3 border border-blue-200 rounded-xl bg-blue-50 dark:text-blue-100 dark:border-blue-900 dark:bg-blue-950/40"
                  >
                    Ce client possède déjà
                    <strong>{{ linkedClientDossiersCount }}</strong>
                    dossier{{ linkedClientDossiersCount > 1 ? 's' : '' }}.
                    L’enregistrement ajoutera un <strong>nouveau dossier</strong> sans modifier les existants.
                  </p>
                  <ClientFormFields
                    v-model="clientForm"
                    :edit-existing="isEdit"
                    :hint="isEdit
                      ? 'La fiche client centrale n’est pas modifiée depuis le dossier. Modifiez le client depuis sa fiche dédiée.'
                      : undefined"
                    :input-class="inputClass"
                  />
                </section>

                <!-- 2. Affaire -->
                <section class="space-y-4">
                  <header class="pb-2 border-b border-slate-200 flex gap-3 items-center dark:border-slate-700">
                    <span class="text-sm text-blue-800 font-semibold rounded-full bg-blue-100 flex shrink-0 h-8 w-8 items-center justify-center dark:text-blue-200 dark:bg-blue-900/50">2</span>
                    <div>
                      <h3 class="text-sm font-semibold">
                        L’affaire
                      </h3>
                      <p class="text-xs text-slate-500">
                        Objet du litige et partie adverse
                      </p>
                    </div>
                  </header>
                  <div class="space-y-4">
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">
                        Intitulé / motif <span class="text-rose-500">*</span>
                      </label>
                      <SpellCheckAssist
                        v-model="form.motif"
                        field-label="Intitulé de l’affaire"
                        list-id="dossier-motif"
                        :suggestions="motifOptions"
                        placeholder="Ex. Recouvrement créance — Tribunal de commerce de Lubumbashi"
                        :input-class="inputClass"
                      />
                      <p class="text-xs text-slate-500 mt-1">
                        Mentionnez le tribunal ou la ville pour la détection automatique de la juridiction.
                      </p>
                    </div>
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">
                        Partie adverse <span class="text-rose-500">*</span>
                      </label>
                      <SpellCheckAssist
                        v-model="form.partie_en_cause"
                        field-label="Partie adverse"
                        list-id="partie-en-cause"
                        :suggestions="partieEnCauseOptions"
                        placeholder="Ex. Société XYZ SARL"
                        :input-class="inputClass"
                      />
                    </div>
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">Résumé des faits</label>
                      <SpellCheckAssist
                        v-model="form.resume_affaire"
                        field-label="Résumé des faits"
                        multiline
                        :rows="3"
                        placeholder="Contexte, demandes du client, éléments utiles pour l’avocat (facultatif)"
                        :input-class="inputClass"
                      />
                    </div>
                  </div>
                </section>

                <!-- 3. Suivi -->
                <section class="space-y-4">
                  <header class="pb-2 border-b border-slate-200 flex gap-3 items-center dark:border-slate-700">
                    <span class="text-sm text-blue-800 font-semibold rounded-full bg-blue-100 flex shrink-0 h-8 w-8 items-center justify-center dark:text-blue-200 dark:bg-blue-900/50">3</span>
                    <div>
                      <h3 class="text-sm font-semibold">
                        Cadre &amp; suivi
                      </h3>
                      <p class="text-xs text-slate-500">
                        Juridiction, statut et dates
                      </p>
                    </div>
                  </header>
                  <div class="gap-4 grid sm:grid-cols-2">
                    <div class="sm:col-span-2">
                      <label class="text-sm font-medium mb-1.5 block">
                        Juridiction <span class="text-rose-500">*</span>
                      </label>
                      <DynamicSelect
                        v-model="form.juridiction"
                        list-id="dossier-juridiction"
                        :options="juridictionOptions"
                        :input-class="inputClass"
                        placeholder="Ex. Tribunal de commerce de Lubumbashi"
                        @input="onJuridictionManualInput"
                      />
                      <div
                        v-if="juridictionSuggestion && form.juridiction.trim() !== juridictionSuggestion.juridiction.trim()"
                        class="text-xs mt-2 px-3 py-2 border border-blue-200 rounded-lg bg-blue-50 flex flex-wrap gap-2 items-start justify-between dark:border-blue-900 dark:bg-blue-950/40"
                      >
                        <div class="flex-1 min-w-0">
                          <p class="text-blue-900 font-medium dark:text-blue-200">
                            Juridiction détectée
                            <span class="text-blue-700/80 font-normal dark:text-blue-300/80">
                              ({{ juridictionSuggestion.confidence === 'high' ? 'fiabilité élevée' : juridictionSuggestion.confidence === 'medium' ? 'fiabilité moyenne' : 'à vérifier' }})
                            </span>
                          </p>
                          <p class="text-blue-800 mt-0.5 dark:text-blue-300">
                            {{ juridictionSuggestion.juridiction }}
                          </p>
                          <p class="text-blue-600/90 mt-0.5 dark:text-blue-400/90">
                            {{ juridictionSuggestion.reason }}
                          </p>
                        </div>
                        <div class="flex shrink-0 gap-1.5">
                          <button
                            type="button"
                            class="text-white px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700"
                            @click="applyJuridictionSuggestion"
                          >
                            Appliquer
                          </button>
                          <button
                            type="button"
                            class="text-blue-800 px-2.5 py-1 border border-blue-300 rounded-lg dark:text-blue-200 dark:border-blue-700"
                            @click="dismissJuridictionSuggestion"
                          >
                            Ignorer
                          </button>
                        </div>
                      </div>
                    </div>
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">Statut</label>
                      <select v-model="form.statut" :class="inputClass">
                        <option value="Ouvert">
                          Ouvert
                        </option>
                        <option value="En cours">
                          En cours
                        </option>
                        <option value="Suspendu">
                          Suspendu
                        </option>
                        <option value="Clos">
                          Clos
                        </option>
                      </select>
                      <p class="text-xs text-slate-500 mt-1">
                        Par défaut « Ouvert » à la création.
                      </p>
                    </div>
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">
                        Date d’ouverture <span class="text-rose-500">*</span>
                      </label>
                      <input v-model="form.date_ouverture" type="date" :class="inputClass">
                    </div>
                    <div v-if="form.statut === 'Clos'" class="sm:col-span-2">
                      <label class="text-sm font-medium mb-1.5 block">Date de clôture</label>
                      <input v-model="form.date_fermeture" type="date" :class="inputClass">
                    </div>
                  </div>
                </section>

                <!-- 4. Honoraires -->
                <section class="p-4 border border-violet-200 rounded-xl bg-violet-50/40 space-y-4 dark:border-violet-900 dark:bg-violet-900/10">
                  <header class="flex gap-3 items-center">
                    <span class="text-sm text-violet-900 font-semibold rounded-full bg-violet-200 flex shrink-0 h-8 w-8 items-center justify-center dark:text-violet-100 dark:bg-violet-800">4</span>
                    <div>
                      <h3 class="text-sm text-violet-900 font-semibold dark:text-violet-200">
                        Honoraires
                      </h3>
                      <p class="text-xs text-slate-600 dark:text-slate-400">
                        Facultatif à la création — requis avant les paiements et la note d’honoraires.
                      </p>
                    </div>
                  </header>
                  <div class="gap-4 grid sm:grid-cols-2">
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">Montant total convenu</label>
                      <input
                        v-model="form.montantHonorairesTotal"
                        type="number"
                        min="0"
                        step="1"
                        :class="inputClass"
                        placeholder="Ex. 9 750 000"
                      >
                    </div>
                    <div>
                      <label class="text-sm font-medium mb-1.5 block">Devise</label>
                      <select v-model="form.deviseHonoraires" :class="inputClass">
                        <option
                          v-for="opt in deviseFormOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </option>
                      </select>
                    </div>
                  </div>
                </section>
              </div>
            </div>

            <div class="px-4 py-4 border-t border-slate-200 shrink-0 sm:px-6 dark:border-slate-700">
              <p
                v-if="formValidationErrors.length > 0"
                class="text-xs text-amber-700 mb-3 dark:text-amber-300"
                role="status"
              >
                À compléter : {{ formValidationErrors.join(' · ') }}
              </p>
              <div class="flex flex-wrap gap-3 justify-end">
                <button type="button" class="px-4 py-2.5 border rounded-xl dark:border-slate-700" @click="closeForm">
                  Annuler
                </button>
                <button
                  type="button"
                  class="text-white px-4 py-2.5 rounded-xl bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed"
                  :disabled="saving"
                  @click="save"
                >
                  {{ saving ? 'Enregistrement…' : (isEdit ? 'Enregistrer les modifications' : 'Créer le dossier') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
