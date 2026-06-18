<script setup lang="ts">
import type { Unsubscribe } from 'firebase/firestore'
import type { AgendaEntry, AgendaFormData, AgendaType } from '@/types/agenda'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,

  updateDoc,
} from 'firebase/firestore'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { COLLECTIONS } from '@/constants/collections'
import { agendaToFirestore, mapAgendaFromFirestore } from '@/domain/mappers'
import { db } from '@/firebase'
import { useDomainClientsStore } from '@/store/modules/domain/clients'
import { writeAuditLog } from '@/utils/audit-log'
import { dossierPickerFromRaw } from '@/utils/dossier-view-map'
import { userConfirm } from '@/utils/user-prompt'

defineOptions({
  name: 'AgendaManager',
})

const JOURS_SEMAINE = [
  'Dimanche',
  'Lundi',
  'Mardi',
  'Mercredi',
  'Jeudi',
  'Vendredi',
  'Samedi',
] as const

const JOURS_COURTS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'] as const

const MOIS_LABELS = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
] as const

const TYPE_META: Record<AgendaType, { label: string, badge: string, dot: string }> = {
  'rendez-vous': {
    label: 'Rendez-vous',
    badge: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
    dot: 'bg-blue-500',
  },
  'audience': {
    label: 'Audience',
    badge: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200',
    dot: 'bg-violet-500',
  },
}

const route = useRoute()
const clientsStore = useDomainClientsStore()
const agendaCol = collection(db, COLLECTIONS.agenda)

const entries = ref<AgendaEntry[]>([])
const loading = ref(true)
let agendaUnsub: Unsubscribe | null = null

const dossiers = computed(() =>
  clientsStore.dossiersRaw
    .map(item => dossierPickerFromRaw(item))
    .sort((a, b) => a.motif.localeCompare(b.motif, 'fr')),
)
const saving = ref(false)
const viewDate = ref(new Date())
const selectedDate = ref(toDateKey(new Date()))
const showForm = ref(false)
const showDetail = ref(false)
const isEdit = ref(false)
const selected = ref<AgendaEntry | null>(null)

const toast = ref({
  show: false,
  type: 'success' as 'success' | 'error',
  message: '',
})

const form = ref<AgendaFormData>({
  id: null,
  dossierId: '',
  date: toDateKey(new Date()),
  type: 'rendez-vous',
  heure: '09:00',
  jour: jourFromDate(toDateKey(new Date())),
  description: '',
})

const filterDossierId = ref('')

function toDateKey(date: Date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function jourFromDate(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00`)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return JOURS_SEMAINE[date.getDay()]
}

function showToast(type: 'success' | 'error', message: string) {
  toast.value = { show: true, type, message }
  setTimeout(() => {
    toast.value.show = false
  }, 3000)
}

function mapEntry(currentDoc: { id: string, data: () => Record<string, unknown> | object }): AgendaEntry {
  const data = currentDoc.data() as Record<string, unknown>
  const date = String(data.date ?? '')
  return mapAgendaFromFirestore(currentDoc.id, data, jourFromDate(date))
}

function getDossierLabel(dossierId: string): string {
  if (!dossierId) {
    return '—'
  }
  const dossier = dossiers.value.find(item => item.id === dossierId)
  if (!dossier) {
    return dossierId.slice(0, 8)
  }
  const client = dossier.clientNom ? ` — ${dossier.clientNom}` : ''
  return `${dossier.motif || 'Dossier'}${client}`
}

function sortEntries(list: AgendaEntry[]) {
  return [...list].sort((a, b) => {
    const cmpDate = a.date.localeCompare(b.date)
    if (cmpDate !== 0) {
      return cmpDate
    }
    return a.heure.localeCompare(b.heure)
  })
}

function startAgendaRealtime() {
  agendaUnsub?.()
  loading.value = true
  agendaUnsub = onSnapshot(
    agendaCol,
    (snap) => {
      entries.value = sortEntries(snap.docs.map(currentDoc => mapEntry(currentDoc)))
      loading.value = false
    },
    () => {
      showToast('error', 'Impossible de synchroniser l’agenda')
      loading.value = false
    },
  )
}

onMounted(() => {
  const qDossier = typeof route.query.dossierId === 'string' ? route.query.dossierId : ''
  if (qDossier) {
    filterDossierId.value = qDossier
  }
  void clientsStore.loadRegistry()
  startAgendaRealtime()
})

onBeforeUnmount(() => {
  agendaUnsub?.()
  agendaUnsub = null
})

const calendarYear = computed(() => viewDate.value.getFullYear())
const calendarMonth = computed(() => viewDate.value.getMonth())
const monthLabel = computed(() => `${MOIS_LABELS[calendarMonth.value]} ${calendarYear.value}`)

const calendarDays = computed(() => {
  const year = calendarYear.value
  const month = calendarMonth.value
  const first = new Date(year, month, 1)
  const cursor = new Date(year, month, 1 - first.getDay())
  const cells: Array<{
    dateKey: string
    day: number
    inMonth: boolean
    isToday: boolean
    isSelected: boolean
    count: number
  }> = []
  const todayKey = toDateKey(new Date())

  for (let i = 0; i < 42; i++) {
    const dateKey = toDateKey(cursor)
    cells.push({
      dateKey,
      day: cursor.getDate(),
      inMonth: cursor.getMonth() === month,
      isToday: dateKey === todayKey,
      isSelected: dateKey === selectedDate.value,
      count: countForDate(dateKey),
    })
    cursor.setDate(cursor.getDate() + 1)
  }

  return cells
})

const visibleEntries = computed(() => {
  if (!filterDossierId.value) {
    return entries.value
  }
  return entries.value.filter(item => item.dossierId === filterDossierId.value)
})

function countForDate(dateKey: string) {
  return visibleEntries.value.filter(item => item.date === dateKey).length
}

const selectedDayEntries = computed(() =>
  visibleEntries.value
    .filter(item => item.date === selectedDate.value)
    .sort((a, b) => a.heure.localeCompare(b.heure)),
)

const monthStats = computed(() => {
  const prefix = `${calendarYear.value}-${String(calendarMonth.value + 1).padStart(2, '0')}`
  const monthEntries = visibleEntries.value.filter(item => item.date.startsWith(prefix))
  return {
    total: monthEntries.length,
    rdv: monthEntries.filter(item => item.type === 'rendez-vous').length,
    audiences: monthEntries.filter(item => item.type === 'audience').length,
  }
})

function prevMonth() {
  viewDate.value = new Date(calendarYear.value, calendarMonth.value - 1, 1)
}

function nextMonth() {
  viewDate.value = new Date(calendarYear.value, calendarMonth.value + 1, 1)
}

function goToday() {
  const today = new Date()
  viewDate.value = new Date(today.getFullYear(), today.getMonth(), 1)
  selectedDate.value = toDateKey(today)
}

function selectDay(dateKey: string) {
  selectedDate.value = dateKey
}

function formatDisplayDate(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00`)
  if (Number.isNaN(date.getTime())) {
    return dateKey
  }
  return date.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function openCreate() {
  isEdit.value = false
  form.value = {
    id: null,
    dossierId: filterDossierId.value,
    date: selectedDate.value,
    type: 'rendez-vous',
    heure: '09:00',
    jour: jourFromDate(selectedDate.value),
    description: '',
  }
  showForm.value = true
}

function openEdit(entry: AgendaEntry) {
  isEdit.value = true
  form.value = {
    id: entry.id,
    dossierId: entry.dossierId,
    date: entry.date,
    type: entry.type,
    heure: entry.heure,
    jour: entry.jour,
    description: entry.description,
  }
  showForm.value = true
  showDetail.value = false
}

function openDetail(entry: AgendaEntry) {
  selected.value = entry
  showDetail.value = true
}

function closeForm() {
  showForm.value = false
}

function closeDetail() {
  showDetail.value = false
  selected.value = null
}

function onFormDateChange() {
  form.value.jour = jourFromDate(form.value.date)
}

async function saveEntry() {
  if (saving.value) {
    return
  }
  if (!form.value.date) {
    showToast('error', 'La date est obligatoire')
    return
  }
  if (!form.value.heure) {
    showToast('error', 'L’heure est obligatoire')
    return
  }
  if (!form.value.dossierId) {
    showToast('error', 'Le dossier lié est obligatoire')
    return
  }

  saving.value = true
  try {
    const payload = agendaToFirestore({
      dossierId: form.value.dossierId,
      date: form.value.date,
      type: form.value.type,
      heure: form.value.heure,
      jour: jourFromDate(form.value.date),
      description: form.value.description.trim(),
    })

    if (form.value.id) {
      await updateDoc(doc(db, COLLECTIONS.agenda, form.value.id), payload)
      await writeAuditLog({
        action: 'modification',
        entity: 'agenda',
        entityId: form.value.id,
        details: `${payload.type} ${payload.date} ${payload.heure}`,
      })
      showToast('success', 'Événement mis à jour')
    }
    else {
      const ref = await addDoc(agendaCol, payload)
      await writeAuditLog({
        action: 'creation',
        entity: 'agenda',
        entityId: ref.id,
        details: `${payload.type} ${payload.date}`,
      })
      showToast('success', 'Événement ajouté à l’agenda')
    }

    closeForm()
    selectedDate.value = form.value.date
    viewDate.value = new Date(`${form.value.date}T12:00:00`)
  }
  catch {
    showToast('error', 'Erreur lors de l’enregistrement')
  }
  finally {
    saving.value = false
  }
}

async function removeEntry(id: string) {
  if (!userConfirm('Supprimer cet événement de l’agenda ?')) {
    return
  }
  try {
    await deleteDoc(doc(db, COLLECTIONS.agenda, id))
    await writeAuditLog({ action: 'suppression', entity: 'agenda', entityId: id })
    showToast('success', 'Événement supprimé')
    closeDetail()
  }
  catch {
    showToast('error', 'Erreur lors de la suppression')
  }
}
</script>

<template>
  <div class="text-slate-900 bg-slate-50 min-h-screen dark:text-slate-100 dark:bg-slate-950">
    <div
      v-if="toast.show"
      class="text-sm text-white font-medium px-4 py-3 rounded-xl shadow-lg left-4 right-4 top-4 fixed z-[2100] sm:max-w-md sm:left-auto sm:right-6 sm:top-6"
      :class="toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500'"
    >
      {{ toast.message }}
    </div>

    <div class="mx-auto p-4 max-w-[1400px] sm:p-6">
      <header class="mb-6 px-4 py-4 rounded-2xl bg-white flex flex-col gap-4 ring-1 ring-slate-200 shadow-sm sm:px-6 sm:py-5 dark:bg-slate-900 lg:flex-row dark:ring-slate-700 lg:items-center lg:justify-between">
        <div>
          <h1 class="text-2xl font-semibold">
            Agenda
          </h1>
          <p class="text-sm text-slate-500 mt-1 dark:text-slate-400">
            Rendez-vous et audiences rattachés à un dossier.
          </p>
        </div>
        <div class="flex flex-wrap gap-3 items-center">
          <select
            v-model="filterDossierId"
            class="text-sm px-3 py-2 border rounded-xl min-w-0 w-full dark:border-slate-700 dark:bg-slate-800 sm:max-w-xs"
          >
            <option value="">
              Tous les dossiers
            </option>
            <option v-for="d in dossiers" :key="d.id" :value="d.id">
              {{ d.motif }}{{ d.clientNom ? ` — ${d.clientNom}` : '' }}
            </option>
          </select>
          <button
            type="button"
            class="text-sm text-white font-medium px-4 py-2.5 rounded-xl bg-blue-600"
            @click="openCreate"
          >
            Nouvel événement
          </button>
        </div>
      </header>

      <div v-if="loading" class="text-slate-500 p-12 text-center rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm dark:bg-slate-900 dark:ring-slate-700">
        Chargement de l’agenda…
      </div>

      <div v-else class="gap-6 grid lg:grid-cols-[1fr_minmax(0,320px)]">
        <section class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm sm:p-6 dark:bg-slate-900 dark:ring-slate-700">
          <div class="mb-4 flex flex-wrap gap-3 items-center justify-between">
            <div class="flex gap-2 items-center">
              <button type="button" class="text-sm px-3 py-1.5 border rounded-lg dark:border-slate-700" @click="prevMonth">
                ‹
              </button>
              <h2 class="text-base font-semibold text-center flex-1 min-w-0 capitalize sm:text-lg sm:min-w-[10rem]">
                {{ monthLabel }}
              </h2>
              <button type="button" class="text-sm px-3 py-1.5 border rounded-lg dark:border-slate-700" @click="nextMonth">
                ›
              </button>
            </div>
            <button type="button" class="text-sm px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800" @click="goToday">
              Aujourd’hui
            </button>
          </div>

          <div class="text-xs mb-4 flex flex-wrap gap-3">
            <span class="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800">{{ monthStats.total }} événement(s)</span>
            <span class="text-blue-800 px-3 py-1 rounded-full bg-blue-100 dark:text-blue-200 dark:bg-blue-900/40">{{ monthStats.rdv }} RDV</span>
            <span class="text-violet-800 px-3 py-1 rounded-full bg-violet-100 dark:text-violet-200 dark:bg-violet-900/40">{{ monthStats.audiences }} audiences</span>
          </div>

          <div class="text-xs text-slate-500 font-medium mb-2 text-center gap-1 grid grid-cols-7">
            <div v-for="label in JOURS_COURTS" :key="label">
              {{ label }}
            </div>
          </div>

          <div class="gap-1 grid grid-cols-7">
            <button
              v-for="cell in calendarDays"
              :key="cell.dateKey"
              type="button"
              class="text-xs p-1 text-left border rounded-lg flex flex-col min-h-[3.25rem] transition-colors relative sm:text-sm sm:p-2 sm:rounded-xl md:min-h-[88px] sm:min-h-[72px]"
              :class="[
                cell.inMonth ? 'border-slate-200 dark:border-slate-700' : 'border-transparent opacity-40',
                cell.isSelected ? 'border-blue-400 bg-blue-50 ring-2 ring-blue-200 dark:border-blue-700 dark:bg-blue-900/30 dark:ring-blue-800' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50',
                cell.isToday && !cell.isSelected ? 'ring-1 ring-emerald-400' : '',
              ]"
              @click="selectDay(cell.dateKey)"
            >
              <span class="font-medium" :class="cell.isToday ? 'text-emerald-600' : ''">{{ cell.day }}</span>
              <div v-if="cell.count > 0" class="mt-auto flex flex-wrap gap-0.5">
                <span
                  v-for="n in Math.min(cell.count, 3)"
                  :key="n"
                  class="rounded-full bg-blue-500 h-1.5 w-1.5"
                />
                <span v-if="cell.count > 3" class="text-[10px] text-slate-500">+{{ cell.count - 3 }}</span>
              </div>
            </button>
          </div>
        </section>

        <aside class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm sm:p-6 dark:bg-slate-900 dark:ring-slate-700">
          <h2 class="text-lg font-semibold capitalize">
            {{ formatDisplayDate(selectedDate) }}
          </h2>
          <p class="text-sm text-slate-500 mt-1">
            {{ selectedDayEntries.length }} événement(s)
          </p>

          <p v-if="selectedDayEntries.length === 0" class="text-sm text-slate-500 mt-6 p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
            Aucun rendez-vous ni audience ce jour.
          </p>

          <ul v-else class="mt-4 max-h-[520px] overflow-y-auto space-y-3">
            <li
              v-for="entry in selectedDayEntries"
              :key="entry.id"
              class="p-3 border border-slate-200 rounded-xl cursor-pointer transition-colors dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-700"
              @click="openDetail(entry)"
            >
              <div class="flex gap-2 items-start justify-between">
                <span class="text-sm font-semibold tabular-nums">{{ entry.heure }}</span>
                <span class="text-xs font-medium px-2 py-0.5 rounded-full" :class="TYPE_META[entry.type].badge">
                  {{ TYPE_META[entry.type].label }}
                </span>
              </div>
              <p class="text-xs text-slate-500 mt-1">
                {{ entry.jour }}
              </p>
              <p v-if="entry.dossierId" class="text-xs text-blue-700 font-medium mt-1 dark:text-blue-300">
                {{ getDossierLabel(entry.dossierId) }}
              </p>
              <p v-if="entry.description" class="text-sm text-slate-700 mt-2 line-clamp-2 dark:text-slate-300">
                {{ entry.description }}
              </p>
            </li>
          </ul>
        </aside>
      </div>
    </div>

    <AppModalOverlay :open="showForm" max-width="max-w-lg" @close="closeForm">
      <div class="app-modal-overlay__header">
        <h2 class="text-xl font-semibold">
          {{ isEdit ? 'Modifier l’événement' : 'Nouvel événement' }}
        </h2>
      </div>
      <div class="app-modal-overlay__body p-6 space-y-4">
        <div>
          <label class="text-sm font-medium mb-1 block">Dossier <span class="text-rose-500">*</span></label>
          <select
            v-model="form.dossierId"
            class="text-sm px-3 py-2.5 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="" disabled>
              Sélectionner un dossier
            </option>
            <option v-for="d in dossiers" :key="d.id" :value="d.id">
              {{ d.motif }}{{ d.clientNom ? ` — ${d.clientNom}` : '' }}
            </option>
          </select>
        </div>
        <div>
          <label class="text-sm font-medium mb-1 block">Date</label>
          <input
            v-model="form.date"
            type="date"
            class="text-sm px-3 py-2.5 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800"
            @change="onFormDateChange"
          >
        </div>
        <div>
          <label class="text-sm font-medium mb-1 block">Jour</label>
          <input
            v-model="form.jour"
            type="text"
            readonly
            class="text-sm px-3 py-2.5 border rounded-xl bg-slate-50 w-full dark:border-slate-700 dark:bg-slate-800"
          >
        </div>
        <div>
          <label class="text-sm font-medium mb-1 block">Heure</label>
          <input
            v-model="form.heure"
            type="time"
            class="text-sm px-3 py-2.5 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800"
          >
        </div>
        <div>
          <label class="text-sm font-medium mb-1 block">Type</label>
          <select v-model="form.type" class="text-sm px-3 py-2.5 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800">
            <option value="rendez-vous">
              Rendez-vous
            </option>
            <option value="audience">
              Audience
            </option>
          </select>
        </div>
        <div>
          <label class="text-sm font-medium mb-1 block">Description</label>
          <textarea
            v-model="form.description"
            rows="4"
            class="text-sm px-3 py-2.5 border rounded-xl w-full dark:border-slate-700 dark:bg-slate-800"
            placeholder="Lieu, parties, objet…"
          />
        </div>
      </div>
      <div class="app-modal-overlay__footer flex gap-2 justify-end">
        <button type="button" class="text-sm px-4 py-2 border border-border rounded-xl" @click="closeForm">
          Annuler
        </button>
        <button
          type="button"
          class="text-sm text-primary-foreground font-medium px-4 py-2 rounded-xl bg-primary disabled:opacity-50"
          :disabled="saving"
          @click="saveEntry"
        >
          {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
        </button>
      </div>
    </AppModalOverlay>

    <AppModalOverlay :open="!!(showDetail && selected)" max-width="max-w-md" @close="closeDetail">
      <template v-if="selected">
        <div class="app-modal-overlay__header">
          <span class="text-xs font-medium px-2 py-0.5 rounded-full" :class="TYPE_META[selected.type].badge">
            {{ TYPE_META[selected.type].label }}
          </span>
          <h2 class="text-xl font-semibold mt-2">
            {{ selected.heure }} — {{ selected.jour }}
          </h2>
          <p class="text-sm text-muted-foreground capitalize">
            {{ formatDisplayDate(selected.date) }}
          </p>
        </div>
        <div class="app-modal-overlay__body p-6 space-y-3">
          <p v-if="selected.dossierId" class="text-sm font-medium">
            Dossier : {{ getDossierLabel(selected.dossierId) }}
          </p>
          <p class="text-sm text-muted-foreground whitespace-pre-wrap">
            {{ selected.description || 'Aucune description.' }}
          </p>
        </div>
        <div class="app-modal-overlay__footer flex flex-wrap gap-2 justify-end">
          <button type="button" class="text-sm text-destructive rounded-xl" @click="removeEntry(selected.id)">
            Supprimer
          </button>
          <button type="button" class="text-sm px-4 py-2 border border-border rounded-xl" @click="closeDetail">
            Fermer
          </button>
          <button type="button" class="text-sm text-primary-foreground px-4 py-2 rounded-xl bg-primary" @click="openEdit(selected)">
            Modifier
          </button>
        </div>
      </template>
    </AppModalOverlay>
  </div>
</template>
