<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import PiecesJuridiquesEditor from '@/components/PiecesJuridiquesEditor/index.vue'
import {
  PIECES_JURIDIQUES_COMING_SOON,
  PIECES_JURIDIQUES_COMING_SOON_HINT,
} from '@/constants/features'

defineOptions({
  name: 'PiecesJuridiquesPage',
})

const route = useRoute()

const initialDossierId = computed(() => {
  const id = route.query.dossierId
  return typeof id === 'string' ? id : ''
})

const initialDocumentId = computed(() => {
  const id = route.query.documentId
  return typeof id === 'string' ? id : ''
})
</script>

<template>
  <div v-if="PIECES_JURIDIQUES_COMING_SOON" class="text-foreground p-6 flex min-h-full items-center justify-center">
    <div class="p-8 text-center rounded-2xl bg-card max-w-md ring-1 ring-border shadow-sm">
      <div class="mx-auto mb-4 rounded-full bg-slate-100 flex size-14 items-center justify-center dark:bg-slate-800">
        <span class="i-carbon:document-add text-2xl text-slate-400" />
      </div>
      <h1 class="text-xl font-semibold">
        Pièces juridiques
      </h1>
      <p class="text-sm text-muted-foreground mt-2">
        {{ PIECES_JURIDIQUES_COMING_SOON_HINT }}
      </p>
      <p class="text-xs text-muted-foreground mt-4">
        La rédaction assistée (modèles, import PDF, impression) sera activée dans une prochaine version.
      </p>
      <RouterLink
        :to="{ name: 'enCours' }"
        class="text-sm text-primary-foreground font-medium mt-6 px-4 py-2.5 rounded-xl bg-primary inline-block"
      >
        Retour aux dossiers en cours
      </RouterLink>
    </div>
  </div>
  <PiecesJuridiquesEditor
    v-else
    :initial-dossier-id="initialDossierId"
    :initial-document-id="initialDocumentId"
  />
</template>
