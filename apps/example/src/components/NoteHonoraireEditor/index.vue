<script setup lang="ts">
import type { DossierDocument, DossierDocumentForm } from '@/types/dossier-document'
import type { Devise } from '@/utils/currency'
import type { DossierResultatIssue } from '@/utils/dossier-resultat'
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  updateDoc,
  where,
} from 'firebase/firestore'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { NOTE_HONORAIRE_MESSAGES } from '@/constants/note-honoraire'
import { EDITOR_HEADER_CLASS, PAGE_CONTAINER_CLASS, TOAST_FIXED_CLASS } from '@/constants/responsive-layout'
import { db } from '@/firebase'
import { createNoteHonoraireWithCloture } from '@/services/note-honoraire'
import { useDomainClientsStore } from '@/store/modules/domain/clients'
import { BTN_DISABLED } from '@/utils/action-button'
import { DEVISE_OPTIONS, normalizeDevise } from '@/utils/currency'
import { normalizeNoteHonoraireHtml } from '@/utils/document-html-normalize'
import {

  parseDossierResultat,
} from '@/utils/dossier-resultat'
import {
  dossierCanCreateNoteHonoraire,
  dossierHasHonorairesMontant,
} from '@/utils/note-honoraire-guards'
import {
  buildNoteHonoraireHtml,
  formatDestinataireNoteHonoraire,
  patchDestinataireInNoteHtml,
  resolveClientForNoteHonoraire,
} from '@/utils/note-honoraire-template'
import { printEditorDocument } from '@/utils/print-document'
import { userConfirm } from '@/utils/user-prompt'

defineOptions({
  name: 'NoteHonoraireEditor',
})

const props = withDefaults(
  defineProps<{
    initialDossierId?: string
    initialDocumentId?: string
  }>(),
  {
    initialDossierId: '',
    initialDocumentId: '',
  },
)

const route = useRoute()
const clientsStore = useDomainClientsStore()

interface DossierRef {
  id: string
  motif: string
  clientId: string
  clientNom: string
  clientGenre: string
  partieEnCause: string
  juridiction: string
  resumeAffaire: string
  montantHonorairesTotal: number
  deviseHonoraires: string
  noteHonoraireId: string
  statut: string
  dateFermeture: string | null
  resultat: string
}

const documentsCol = collection(db, 'dossier_documents')
const dossiersCol = collection(db, 'dossiers')

const DEFAULT_CONTENT = buildNoteHonoraireHtml({
  motif: '…',
  clientNom: '…',
})

const dossiers = ref<DossierRef[]>([])
const documents = ref<DossierDocument[]>([])
const loading = ref(false)
const saving = ref(false)
const savingHonoraires = ref(false)
const editorRef = ref<HTMLElement | null>(null)

const honorairesForm = ref({
  montant: '',
  devise: 'CDF' as Devise,
})

const toast = ref({
  show: false,
  type: 'success' as 'success' | 'error',
  message: '',
})

const form = ref<DossierDocumentForm>({
  id: null,
  dossierId: '',
  titre: 'Note d\'honoraires',
  contenuHtml: DEFAULT_CONTENT,
})

/** Obligatoire à la création d’une nouvelle note (clôture du dossier). */
const resultatCloture = ref<'' | DossierResultatIssue>('')

function showToast(type: 'success' | 'error', message: string) {
  toast.value = { show: true, type, message }
  setTimeout(() => {
    toast.value.show = false
  }, 3000)
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

function syncResultatFromDossier(dossierId: string) {
  if (form.value.id) {
    return
  }
  const dossier = dossiers.value.find(item => item.id === dossierId)
  resultatCloture.value = parseDossierResultat(dossier?.resultat) ?? ''
}

function mapDossier(currentDoc: { id: string, data: () => Record<string, unknown> | object }): DossierRef {
  const data = currentDoc.data() as Record<string, unknown>
  return {
    id: currentDoc.id,
    motif: String(data.motif ?? data.titre ?? 'Sans intitulé'),
    clientId: String(data.clientId ?? ''),
    clientNom: String(data.clientNom ?? data.nom_client ?? data.client ?? ''),
    clientGenre: String(data.clientGenre ?? ''),
    partieEnCause: String(data.partie_en_cause ?? data.reference ?? ''),
    juridiction: String(data.juridiction ?? ''),
    resumeAffaire: String(data.resume_affaire ?? data.description ?? ''),
    montantHonorairesTotal: Number(data.montantHonorairesTotal ?? 0),
    deviseHonoraires: normalizeDevise(data.deviseHonoraires),
    noteHonoraireId: String(data.noteHonoraireId ?? ''),
    statut: String(data.statut ?? 'Ouvert'),
    dateFermeture: data.date_fermeture ? String(data.date_fermeture) : null,
    resultat: String(data.resultat ?? ''),
  }
}

function mapDocument(currentDoc: { id: string, data: () => Record<string, unknown> | object }): DossierDocument {
  const data = currentDoc.data() as Record<string, unknown>
  return {
    id: currentDoc.id,
    dossierId: String(data.dossierId ?? ''),
    type: (data.type === 'piece_juridique' ? 'piece_juridique' : 'note_honoraire') as DossierDocument['type'],
    pieceKind: data.pieceKind as DossierDocument['pieceKind'],
    titre: String(data.titre ?? 'Note d\'honoraires'),
    contenuHtml: String(data.contenuHtml ?? ''),
    createdAt: String(data.createdAt ?? ''),
    updatedAt: String(data.updatedAt ?? ''),
  }
}

function getDossierLabel(dossierId: string): string {
  const dossier = dossiers.value.find(item => item.id === dossierId)
  if (!dossier) {
    return 'Dossier inconnu'
  }
  return `${dossier.motif}${dossier.clientNom ? ` — ${dossier.clientNom}` : ''}`
}

function formatDate(value?: string) {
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
    hour: '2-digit',
    minute: '2-digit',
  })
}

async function loadDossiers() {
  const snap = await getDocs(dossiersCol)
  dossiers.value = snap.docs.map(currentDoc => mapDossier(currentDoc))
}

async function loadDocumentsForDossier(dossierId: string) {
  if (!dossierId) {
    documents.value = []
    return
  }
  const snap = await getDocs(
    query(documentsCol, where('dossierId', '==', dossierId)),
  )
  documents.value = snap.docs
    .map(currentDoc => mapDocument(currentDoc))
    .filter(item => item.type === 'note_honoraire')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

function getClientRegistryForDossier(dossier: DossierRef) {
  if (!dossier.clientId) {
    return null
  }
  const client = clientsStore.registry.find(item => item.id === dossier.clientId)
  if (!client?.nom.trim()) {
    return null
  }
  return { nom: client.nom.trim(), genre: client.genre }
}

function buildNoteHtmlForDossier(dossier: DossierRef) {
  return buildNoteHonoraireHtml({
    motif: dossier.motif,
    clientNom: dossier.clientNom,
    clientGenre: dossier.clientGenre,
    clientFromRegistry: getClientRegistryForDossier(dossier),
    partieEnCause: dossier.partieEnCause,
    juridiction: dossier.juridiction,
    resumeAffaire: dossier.resumeAffaire,
    referenceAffaire: dossier.motif,
    montantTotal: dossier.montantHonorairesTotal,
    devise: dossier.deviseHonoraires,
  })
}

function resolveDestinataireForDossier(dossier: DossierRef) {
  const client = resolveClientForNoteHonoraire({
    clientNom: dossier.clientNom,
    clientGenre: dossier.clientGenre,
    partieEnCause: dossier.partieEnCause,
    clientFromRegistry: getClientRegistryForDossier(dossier),
  })
  return formatDestinataireNoteHonoraire(client.nom, {
    genre: client.genre,
    partieEnCause: dossier.partieEnCause,
  })
}

function resolveLinkedDossierId() {
  return props.initialDossierId
    || (typeof route.query.dossierId === 'string' ? route.query.dossierId : '')
}

const linkedDossierId = computed(() => resolveLinkedDossierId())

const isDossierLocked = computed(() => Boolean(linkedDossierId.value))

const dossierDocuments = computed(() =>
  documents.value.filter(item => item.dossierId === form.value.dossierId),
)

const selectedDossierForNote = computed(() =>
  dossiers.value.find(item => item.id === form.value.dossierId),
)

function getDossierById(dossierId: string) {
  return dossiers.value.find(item => item.id === dossierId)
}

function dossierNeedsHonorairesSetup(dossierId: string) {
  if (!dossierId || form.value.id) {
    return false
  }
  const dossier = getDossierById(dossierId)
  if (!dossier) {
    return false
  }
  const noteCount = documents.value.filter(
    item => item.dossierId === dossierId && item.type === 'note_honoraire',
  ).length
  if (noteCount > 0) {
    return false
  }
  return !dossierHasHonorairesMontant(dossier.montantHonorairesTotal)
}

function syncHonorairesFormFromDossier() {
  const dossier = getDossierById(form.value.dossierId)
  if (!dossier) {
    return
  }
  honorairesForm.value.montant = dossier.montantHonorairesTotal > 0
    ? String(dossier.montantHonorairesTotal)
    : ''
  honorairesForm.value.devise = normalizeDevise(dossier.deviseHonoraires) as Devise
}

async function bindDossierFromRoute(dossierId: string) {
  if (!dossierId) {
    return
  }
  form.value.dossierId = dossierId
  await loadDocumentsForDossier(dossierId)
  syncHonorairesFormFromDossier()

  const documentId = props.initialDocumentId
    || (typeof route.query.documentId === 'string' ? route.query.documentId : '')

  if (documentId) {
    const found = documents.value.find(item => item.id === documentId)
    if (found) {
      await loadDocument(found)
    }
    return
  }
  if (documents.value.length > 0) {
    await loadDocument(documents.value[0])
    return
  }
  if (!dossierNeedsHonorairesSetup(dossierId)) {
    applyDossierTemplate(dossierId)
    syncResultatFromDossier(dossierId)
  }
}

async function loadData() {
  loading.value = true
  try {
    await clientsStore.loadRegistry()
    await loadDossiers()
    await bindDossierFromRoute(resolveLinkedDossierId())
  }
  catch {
    showToast('error', 'Erreur lors du chargement')
  }
  finally {
    loading.value = false
  }
}

async function saveHonorairesSetup() {
  const dossierId = form.value.dossierId
  if (!dossierId || savingHonoraires.value) {
    return
  }

  const montant = Number(honorairesForm.value.montant)
  if (!dossierHasHonorairesMontant(montant)) {
    showToast('error', NOTE_HONORAIRE_MESSAGES.missingMontant)
    return
  }

  savingHonoraires.value = true
  try {
    await updateDoc(doc(db, 'dossiers', dossierId), {
      montantHonorairesTotal: montant,
      deviseHonoraires: honorairesForm.value.devise,
      updatedAt: new Date().toISOString(),
    })
    const dossier = dossiers.value.find(item => item.id === dossierId)
    if (dossier) {
      dossier.montantHonorairesTotal = montant
      dossier.deviseHonoraires = honorairesForm.value.devise
    }
    applyDossierTemplate(dossierId)
    syncResultatFromDossier(dossierId)
    showToast('success', 'Montant enregistré — vous pouvez maintenant rédiger la note')
  }
  catch {
    showToast('error', 'Erreur lors de l’enregistrement du montant')
  }
  finally {
    savingHonoraires.value = false
  }
}

onMounted(loadData)

watch(
  () => [route.query.dossierId, route.query.documentId, props.initialDossierId, props.initialDocumentId] as const,
  async () => {
    if (loading.value) {
      return
    }
    await bindDossierFromRoute(resolveLinkedDossierId())
  },
)

watch(() => form.value.dossierId, async (dossierId) => {
  if (isDossierLocked.value && dossierId !== linkedDossierId.value) {
    form.value.dossierId = linkedDossierId.value
    return
  }
  await loadDocumentsForDossier(dossierId)
  syncHonorairesFormFromDossier()
  if (!form.value.id && dossierDocuments.value.length > 0) {
    await loadDocument(dossierDocuments.value[0])
    return
  }
  if (!dossierNeedsHonorairesSetup(dossierId)) {
    applyDossierTemplate(dossierId)
    syncResultatFromDossier(dossierId)
  }
})

function applyDossierTemplate(dossierId: string, force = false) {
  if (!dossierId) {
    return
  }
  const dossier = dossiers.value.find(item => item.id === dossierId)
  if (!dossier) {
    return
  }

  const client = resolveClientForNoteHonoraire({
    clientNom: dossier.clientNom,
    clientGenre: dossier.clientGenre,
    partieEnCause: dossier.partieEnCause,
    clientFromRegistry: getClientRegistryForDossier(dossier),
  })

  if (!client.nom) {
    showToast('error', 'Renseignez le client du dossier avant d’établir la note (pas la partie adverse).')
    return
  }

  form.value.titre = `Note d'honoraires — ${dossier.motif}`
  const html = normalizeNoteHonoraireHtml(buildNoteHtmlForDossier(dossier))
  form.value.contenuHtml = html
  syncEditorContent(html)
  if (force && form.value.id) {
    showToast('success', `Note régénérée — adressée à ${resolveDestinataireForDossier(dossier)}`)
  }
}

function syncEditorContent(html: string) {
  nextTick(() => {
    if (editorRef.value) {
      editorRef.value.innerHTML = html
    }
  })
}

function syncFromEditor() {
  if (editorRef.value) {
    form.value.contenuHtml = editorRef.value.innerHTML
  }
}

function execCmd(command: string, value?: string) {
  document.execCommand(command, false, value)
  editorRef.value?.focus()
  syncFromEditor()
}

function newDocument() {
  const dossierId = form.value.dossierId
  if (dossierId) {
    const check = evaluateCreateNoteEligibility(dossierId)
    if (!check.ok) {
      showToast('error', check.reason)
      if (dossierDocuments.value.length > 0) {
        void loadDocument(dossierDocuments.value[0])
      }
      return
    }
  }

  form.value = {
    id: null,
    dossierId,
    titre: 'Note d\'honoraires',
    contenuHtml: DEFAULT_CONTENT,
  }
  if (dossierId) {
    applyDossierTemplate(dossierId)
    syncResultatFromDossier(dossierId)
  }
  else {
    resultatCloture.value = ''
    syncEditorContent(DEFAULT_CONTENT)
  }
}

function evaluateCreateNoteEligibility(dossierId: string) {
  const dossier = dossiers.value.find(item => item.id === dossierId)
  return dossierCanCreateNoteHonoraire({
    montantHonorairesTotal: dossier?.montantHonorairesTotal,
    noteHonoraireId: dossier?.noteHonoraireId,
    existingNotesCount: dossierDocuments.value.length,
  })
}

async function loadDocument(document: DossierDocument) {
  const contenuHtml = normalizeNoteHonoraireHtml(document.contenuHtml)
  form.value = {
    id: document.id,
    dossierId: document.dossierId,
    titre: document.titre,
    contenuHtml,
  }
  syncEditorContent(contenuHtml)
}

async function saveDocument() {
  if (saving.value) {
    return
  }
  syncFromEditor()

  if (!form.value.dossierId) {
    showToast('error', 'Sélectionnez un dossier')
    return
  }
  if (!form.value.titre.trim()) {
    showToast('error', 'Le titre du document est obligatoire')
    return
  }
  if (!form.value.id && !resultatCloture.value) {
    showToast('error', 'Indiquez si l’affaire est gagnée ou perdue')
    return
  }

  if (!form.value.id) {
    const check = evaluateCreateNoteEligibility(form.value.dossierId)
    if (!check.ok) {
      showToast('error', check.reason)
      return
    }
  }

  const contenuHtml = normalizeNoteHonoraireHtml(form.value.contenuHtml)
  form.value.contenuHtml = contenuHtml

  saving.value = true
  try {
    const now = new Date().toISOString()

    if (form.value.id) {
      const payload = {
        dossierId: form.value.dossierId,
        type: 'note_honoraire' as const,
        titre: form.value.titre.trim(),
        contenuHtml,
        updatedAt: now,
      }
      await updateDoc(doc(db, 'dossier_documents', form.value.id), payload)
      showToast('success', 'Note honoraire mise à jour dans le dossier')
    }
    else {
      const issue = resultatCloture.value as DossierResultatIssue
      const { noteId, affectationsCloturees } = await createNoteHonoraireWithCloture(db, {
        dossierId: form.value.dossierId,
        resultat: issue,
        titre: form.value.titre.trim(),
        contenuHtml,
      })
      form.value.id = noteId
      const dossier = dossiers.value.find(item => item.id === form.value.dossierId)
      if (dossier) {
        dossier.statut = 'Clos'
        dossier.resultat = issue
        dossier.noteHonoraireId = noteId
        if (!dossier.dateFermeture) {
          dossier.dateFermeture = todayIsoDate()
        }
      }
      const issueLabel = resultatCloture.value === 'gagné' ? 'gagnée' : 'perdue'
      const affHint = affectationsCloturees > 0
        ? ` — ${affectationsCloturees} affectation(s) terminée(s)`
        : ''
      showToast('success', `Note enregistrée — dossier ${issueLabel}${affHint}`)
    }

    await loadDossiers()
    await loadDocumentsForDossier(form.value.dossierId)
  }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur lors de l’enregistrement'
    showToast('error', message)
  }
  finally {
    saving.value = false
  }
}

async function removeDocument(id: string) {
  if (!userConfirm('Supprimer cette note honoraire du dossier ?')) {
    return
  }
  try {
    await deleteDoc(doc(db, 'dossier_documents', id))
    showToast('success', 'Document supprimé')
    if (form.value.id === id) {
      newDocument()
    }
    await loadDocumentsForDossier(form.value.dossierId)
  }
  catch {
    showToast('error', 'Erreur lors de la suppression')
  }
}

function printDocument() {
  syncFromEditor()
  const dossier = selectedDossierForNote.value
  if (dossier) {
    const destinataire = resolveDestinataireForDossier(dossier)
    const patched = patchDestinataireInNoteHtml(form.value.contenuHtml, destinataire)
    if (patched !== form.value.contenuHtml) {
      form.value.contenuHtml = patched
      syncEditorContent(patched)
    }
  }
  printEditorDocument({
    title: form.value.titre,
    dossierMeta: getDossierLabel(form.value.dossierId),
    contenuHtml: form.value.contenuHtml,
    documentKind: 'note_honoraire',
  })
}

const createNoteEligibility = computed(() => {
  if (!form.value.dossierId) {
    return { ok: true as const }
  }
  return evaluateCreateNoteEligibility(form.value.dossierId)
})

const newDocBlockedReason = computed(() => {
  if (loading.value) {
    return 'Chargement en cours…'
  }
  if (dossiers.value.length === 0) {
    return 'Aucun dossier disponible'
  }
  if (!form.value.dossierId) {
    return 'Sélectionnez un dossier'
  }
  if (!createNoteEligibility.value.ok) {
    return createNoteEligibility.value.reason
  }
  if (dossierDocuments.value.length > 0) {
    return 'Une note existe déjà — ouvrez-la pour la modifier'
  }
  return ''
})

const printBlockedReason = computed(() => {
  if (loading.value) {
    return 'Chargement en cours…'
  }
  if (!form.value.dossierId) {
    return 'Sélectionnez un dossier pour imprimer'
  }
  if (!form.value.titre.trim()) {
    return 'Renseignez le titre du document'
  }
  return ''
})

const isNewNote = computed(() => !form.value.id)

const needsHonorairesSetup = computed(() => {
  const dossier = selectedDossierForNote.value
  if (!dossier || form.value.id) {
    return false
  }
  if (dossierDocuments.value.length > 0) {
    return false
  }
  return !dossierHasHonorairesMontant(dossier.montantHonorairesTotal)
})

const showNoteWorkflow = computed(() =>
  Boolean(form.value.dossierId) && !needsHonorairesSetup.value,
)

const honorairesSaveBlockedReason = computed(() => {
  if (savingHonoraires.value) {
    return 'Enregistrement en cours…'
  }
  if (!form.value.dossierId) {
    return 'Aucun dossier lié'
  }
  const montant = Number(honorairesForm.value.montant)
  if (!dossierHasHonorairesMontant(montant)) {
    return NOTE_HONORAIRE_MESSAGES.missingMontant
  }
  return ''
})

const canSaveHonoraires = computed(() => !honorairesSaveBlockedReason.value)

const destinatairePreview = computed(() => {
  const d = selectedDossierForNote.value
  if (!d) {
    return ''
  }
  const client = resolveClientForNoteHonoraire({
    clientNom: d.clientNom,
    clientGenre: d.clientGenre,
    partieEnCause: d.partieEnCause,
    clientFromRegistry: getClientRegistryForDossier(d),
  })
  if (!client.nom) {
    return ''
  }
  return formatDestinataireNoteHonoraire(client.nom, {
    genre: client.genre,
    partieEnCause: d.partieEnCause,
  })
})

const saveBlockedReason = computed(() => {
  if (saving.value) {
    return ''
  }
  if (loading.value) {
    return 'Chargement en cours…'
  }
  if (needsHonorairesSetup.value) {
    return NOTE_HONORAIRE_MESSAGES.missingMontant
  }
  if (!form.value.dossierId) {
    return 'Ouvrez la note depuis un dossier'
  }
  if (!form.value.titre.trim()) {
    return 'Le titre du document est obligatoire'
  }
  if (isNewNote.value && !createNoteEligibility.value.ok) {
    return createNoteEligibility.value.reason
  }
  if (isNewNote.value && !resultatCloture.value) {
    return 'Indiquez si l’affaire est gagnée ou perdue'
  }
  return ''
})

const canNewDoc = computed(() => !newDocBlockedReason.value)
const canPrint = computed(() => !printBlockedReason.value)
const canSave = computed(() => !saving.value && !saveBlockedReason.value)

onMounted(() => {
  nextTick(() => syncEditorContent(form.value.contenuHtml))
})
</script>

<template>
  <div class="text-slate-900 bg-white min-h-screen">
    <div
      v-if="toast.show"
      :class="[TOAST_FIXED_CLASS, toast.type === 'success' ? 'bg-emerald-500' : 'bg-rose-500']"
    >
      {{ toast.message }}
    </div>

    <div :class="PAGE_CONTAINER_CLASS">
      <header class="note-no-print" :class="EDITOR_HEADER_CLASS">
        <div>
          <h1 class="text-2xl font-semibold">
            Note honoraire
          </h1>
          <p class="text-sm text-slate-500 mt-1 dark:text-slate-400">
            Modèle cabinet CCEAJ (Likasi). La note est toujours adressée au client du dossier (payeur des honoraires), jamais à la partie adverse.
          </p>
        </div>
        <div v-if="showNoteWorkflow" class="flex flex-wrap gap-2 items-end">
          <AppButtonGuard :blocked="!canNewDoc" :reason="newDocBlockedReason">
            <button
              type="button"
              class="text-sm px-4 py-2.5 border rounded-xl dark:border-slate-700"
              :class="BTN_DISABLED"
              :disabled="!canNewDoc"
              @click="newDocument"
            >
              Nouveau
            </button>
          </AppButtonGuard>
          <AppButtonGuard :blocked="!canPrint" :reason="printBlockedReason">
            <button
              type="button"
              class="text-sm px-4 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-700"
              :class="BTN_DISABLED"
              :disabled="!canPrint"
              @click="printDocument"
            >
              Imprimer
            </button>
          </AppButtonGuard>
          <AppButtonGuard :blocked="!canSave" :reason="saveBlockedReason || (saving ? 'Enregistrement en cours…' : '')">
            <button
              type="button"
              class="text-sm text-white font-medium px-4 py-2.5 rounded-xl bg-blue-600"
              :class="BTN_DISABLED"
              :disabled="!canSave"
              @click="saveDocument"
            >
              {{ saving ? 'Enregistrement…' : 'Enregistrer dans le dossier' }}
            </button>
          </AppButtonGuard>
        </div>
      </header>

      <div v-if="loading" class="text-slate-500 p-10 text-center rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
        Chargement…
      </div>

      <div
        v-else-if="!form.dossierId && !isDossierLocked"
        class="p-10 text-center rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm"
      >
        <p class="text-lg font-semibold">
          Aucun dossier sélectionné
        </p>
        <p class="text-sm text-slate-500 mx-auto mt-2 max-w-md dark:text-slate-400">
          La note d’honoraires doit être créée depuis un dossier. Ouvrez un dossier et cliquez sur « Note d’honoraires ».
        </p>
        <RouterLink
          :to="{ name: 'dossiers' }"
          class="text-sm text-primary-foreground font-medium mt-6 px-4 py-2.5 rounded-xl bg-primary inline-block"
        >
          Voir les dossiers
        </RouterLink>
      </div>

      <div
        v-else-if="needsHonorairesSetup && selectedDossierForNote"
        class="mx-auto max-w-2xl"
      >
        <section class="p-6 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
          <p class="text-xs text-primary tracking-wide font-semibold uppercase">
            Étape 1 — Honoraires du dossier
          </p>
          <h2 class="text-xl font-semibold mt-1">
            {{ selectedDossierForNote.motif }}
          </h2>
          <p class="text-sm text-slate-500 mt-1 dark:text-slate-400">
            Client : <strong>{{ selectedDossierForNote.clientNom || '—' }}</strong>
            <span v-if="selectedDossierForNote.juridiction"> · {{ selectedDossierForNote.juridiction }}</span>
          </p>
          <p class="text-sm text-slate-600 mt-4 dark:text-slate-300">
            Avant de rédiger la note, renseignez le montant des honoraires. Ce montant sera enregistré sur le dossier et repris automatiquement dans la note.
          </p>

          <div class="mt-6 gap-4 grid sm:grid-cols-[1fr_auto]">
            <div>
              <label class="text-sm font-medium mb-1.5 block">
                Montant des honoraires <span class="text-rose-500">*</span>
              </label>
              <input
                v-model="honorairesForm.montant"
                type="number"
                min="0"
                step="0.01"
                class="text-sm px-4 py-2.5 border border-slate-200 rounded-xl bg-white w-full"
                placeholder="Ex. 500000"
                @keyup.enter="saveHonorairesSetup"
              >
            </div>
            <div>
              <label class="text-sm font-medium mb-1.5 block">Devise</label>
              <select
                v-model="honorairesForm.devise"
                class="text-sm px-4 py-2.5 border border-slate-200 rounded-xl bg-white min-w-[120px] w-full"
              >
                <option
                  v-for="option in DEVISE_OPTIONS"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>
          </div>

          <div class="mt-6 flex flex-wrap gap-3">
            <AppButtonGuard
              :blocked="!canSaveHonoraires"
              :reason="honorairesSaveBlockedReason"
              show-hint
            >
              <button
                type="button"
                class="text-sm text-white font-medium px-5 py-2.5 rounded-xl bg-blue-600"
                :class="BTN_DISABLED"
                :disabled="!canSaveHonoraires"
                @click="saveHonorairesSetup"
              >
                {{ savingHonoraires ? 'Enregistrement…' : 'Valider et continuer' }}
              </button>
            </AppButtonGuard>
            <RouterLink
              :to="{ name: 'dossierFiche', params: { dossierId: form.dossierId } }"
              class="text-sm px-4 py-2.5 border border-slate-300 rounded-xl dark:border-slate-700"
            >
              Retour au dossier
            </RouterLink>
          </div>
        </section>
      </div>

      <div v-else-if="showNoteWorkflow" class="gap-6 grid lg:grid-cols-[minmax(0,280px)_1fr]">
        <aside class="note-no-print space-y-4">
          <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
            <label class="text-sm font-medium mb-2 block">Dossier concerné <span class="text-rose-500">*</span></label>
            <template v-if="isDossierLocked && selectedDossierForNote">
              <p class="text-sm px-3 py-2.5 border border-slate-200 rounded-xl bg-white">
                {{ selectedDossierForNote.motif }}
                <span class="text-slate-500">— {{ selectedDossierForNote.clientNom || 'Sans client' }}</span>
              </p>
              <RouterLink
                :to="{ name: 'dossierFiche', params: { dossierId: form.dossierId } }"
                class="text-xs text-primary font-medium mt-2 inline-block hover:underline"
              >
                Voir la fiche dossier
              </RouterLink>
            </template>
            <select
              v-else
              v-model="form.dossierId"
              class="text-sm px-3 py-2.5 border border-slate-200 rounded-xl bg-white w-full"
            >
              <option value="">
                Choisir un dossier
              </option>
              <option v-for="dossier in dossiers" :key="dossier.id" :value="dossier.id">
                {{ dossier.motif }} — {{ dossier.clientNom || 'Sans client' }}
              </option>
            </select>
            <p
              v-if="destinatairePreview"
              class="text-xs text-blue-900 mt-2 px-3 py-2 rounded-lg bg-blue-50 dark:text-blue-200 dark:bg-blue-950/40"
            >
              Adressée à : <strong>{{ destinatairePreview }}</strong>
              <span v-if="selectedDossierForNote?.partieEnCause" class="text-blue-700/80 dark:text-blue-300/80">
                (partie adverse : {{ selectedDossierForNote.partieEnCause }})
              </span>
            </p>
            <button
              v-if="form.dossierId"
              type="button"
              class="text-xs text-primary font-medium mt-2 hover:underline"
              @click="applyDossierTemplate(form.dossierId, true)"
            >
              {{ isNewNote ? 'Actualiser le modèle' : 'Corriger le destinataire (client)' }}
            </button>
            <p
              v-if="form.dossierId && selectedDossierForNote && selectedDossierForNote.montantHonorairesTotal > 0"
              class="text-xs text-emerald-900 mt-2 px-3 py-2 rounded-lg bg-emerald-50 dark:text-emerald-100 dark:bg-emerald-950/40"
            >
              Honoraires : <strong>{{ selectedDossierForNote.montantHonorairesTotal }} {{ selectedDossierForNote.deviseHonoraires }}</strong>
            </p>
            <p
              v-if="form.dossierId && dossierDocuments.length > 0 && isNewNote"
              class="text-xs text-blue-900 mt-2 px-3 py-2 border border-blue-200 rounded-lg bg-blue-50 dark:text-blue-100 dark:border-blue-900 dark:bg-blue-950/40"
            >
              Une note d’honoraires existe déjà pour ce dossier. Seule la modification est possible.
            </p>
          </div>

          <div
            v-if="isNewNote && form.dossierId"
            class="p-4 border border-violet-200 rounded-2xl bg-violet-50/80 shadow-sm dark:border-violet-900 dark:bg-violet-950/30"
          >
            <p class="text-sm text-violet-900 font-semibold mb-2 dark:text-violet-200">
              Issue de l’affaire <span class="text-rose-500">*</span>
            </p>
            <p class="text-xs text-violet-800/90 mb-3 dark:text-violet-300/90">
              À l’enregistrement, le dossier sera clôturé, les affectations en cours prendront fin et les compteurs gagnées / perdues des avocats seront mis à jour.
            </p>
            <div class="flex flex-col gap-2">
              <label class="text-sm px-3 py-2.5 border border-emerald-200 rounded-xl bg-white flex gap-2 cursor-pointer items-center">
                <input
                  v-model="resultatCloture"
                  type="radio"
                  value="gagné"
                  class="text-emerald-600"
                >
                <span class="text-emerald-800 font-medium dark:text-emerald-200">Gagnée</span>
                <span class="text-xs text-slate-500">— décision favorable au client</span>
              </label>
              <label class="text-sm px-3 py-2.5 border border-rose-200 rounded-xl bg-white flex gap-2 cursor-pointer items-center">
                <input
                  v-model="resultatCloture"
                  type="radio"
                  value="perdu"
                  class="text-rose-600"
                >
                <span class="text-rose-800 font-medium dark:text-rose-200">Perdue</span>
                <span class="text-xs text-slate-500">— décision défavorable</span>
              </label>
            </div>
          </div>

          <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
            <label class="text-sm font-medium mb-2 block">Titre du document</label>
            <input
              v-model="form.titre"
              class="text-sm px-3 py-2.5 border border-slate-200 rounded-xl bg-white w-full"
              placeholder="Note d'honoraires — …"
            >
          </div>

          <div class="p-4 rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
            <h2 class="text-sm font-semibold mb-3">
              Documents du dossier
            </h2>
            <p v-if="!form.dossierId" class="text-xs text-slate-500">
              Sélectionnez un dossier.
            </p>
            <p v-else-if="dossierDocuments.length === 0" class="text-xs text-slate-500">
              Aucune note enregistrée pour ce dossier.
            </p>
            <ul v-else class="max-h-64 overflow-y-auto space-y-2">
              <li
                v-for="item in dossierDocuments"
                :key="item.id"
                class="text-sm px-3 py-2 border rounded-xl"
                :class="form.id === item.id ? 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-900/30' : 'border-slate-200 dark:border-slate-700'"
              >
                <button type="button" class="text-left w-full" @click="loadDocument(item)">
                  <div class="font-medium">
                    {{ item.titre }}
                  </div>
                  <div class="text-xs text-slate-500">
                    {{ formatDate(item.updatedAt) }}
                  </div>
                </button>
                <button
                  type="button"
                  class="text-xs text-rose-600 mt-2"
                  @click="removeDocument(item.id)"
                >
                  Supprimer
                </button>
              </li>
            </ul>
          </div>
        </aside>

        <section class="rounded-2xl bg-white ring-1 ring-slate-200 shadow-sm">
          <div class="note-no-print p-2 border-b border-slate-200 bg-white flex flex-wrap gap-1">
            <button type="button" class="text-sm font-bold px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('bold')">
              G
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg italic hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('italic')">
              I
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg underline hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('underline')">
              S
            </button>
            <span class="mx-1 bg-slate-200 w-px dark:bg-slate-700" />
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('formatBlock', 'h1')">
              Titre
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('formatBlock', 'p')">
              Paragraphe
            </button>
            <span class="mx-1 bg-slate-200 w-px dark:bg-slate-700" />
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('insertUnorderedList')">
              • Liste
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('insertOrderedList')">
              1. Liste
            </button>
            <span class="mx-1 bg-slate-200 w-px dark:bg-slate-700" />
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('justifyLeft')">
              ←
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('justifyCenter')">
              ↔
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('justifyRight')">
              →
            </button>
            <span class="mx-1 bg-slate-200 w-px dark:bg-slate-700" />
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('undo')">
              Annuler
            </button>
            <button type="button" class="text-sm px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" @click="execCmd('redo')">
              Rétablir
            </button>
          </div>

          <div
            id="note-honoraire-print-area"
            class="text-slate-900 p-4 bg-white min-h-[min(400px,60vh)] sm:p-8 sm:min-h-[600px]"
          >
            <div
              ref="editorRef"
              contenteditable="true"
              class="note-editor outline-none max-w-none min-h-[min(320px,50vh)] prose prose-slate sm:min-h-[560px]"
              @input="syncFromEditor"
              @blur="syncFromEditor"
            />
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.note-editor {
  background: #fff;
  color: #0f172a;
}

.note-editor :deep(*) {
  background-color: transparent;
}

.note-editor :deep(table),
.note-editor :deep(thead),
.note-editor :deep(tr),
.note-editor :deep(th),
.note-editor :deep(td) {
  background-color: #fff !important;
}

.note-editor :deep(table) {
  width: 100%;
  border-collapse: collapse;
}

.note-editor :deep(th),
.note-editor :deep(td) {
  border: 1px solid #cbd5e1;
  padding: 0.5rem;
}

@media print {
  .note-no-print {
    display: none !important;
  }
}
</style>
