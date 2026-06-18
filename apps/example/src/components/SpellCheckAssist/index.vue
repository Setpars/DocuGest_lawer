<script setup lang="ts">
defineOptions({
  name: 'SpellCheckAssist',
})

const props = withDefaults(
  defineProps<{
    /** Libellé court pour l’accessibilité */
    fieldLabel?: string
    /** Désactive LanguageTool (hors ligne uniquement) */
    /** Pas d’appel LanguageTool (recommandé sur les formulaires sensibles) */
    offlineOnly?: boolean
    multiline?: boolean
    rows?: number
    placeholder?: string
    inputClass?: string
    /** Valeurs déjà utilisées (liste de suggestions HTML). */
    suggestions?: string[]
    listId?: string
  }>(),
  {
    fieldLabel: 'Champ',
    offlineOnly: true,
    multiline: false,
    rows: 3,
    placeholder: '',
    inputClass: '',
  },
)

const model = defineModel<string>({ required: true })

const {
  issues,
  checking,
  applyOne,
  applyAll,
  dismiss,
} = useSpellCheck(model, { online: !props.offlineOnly })

const hasIssues = computed(() => issues.value.length > 0)

const datalistId = computed(() =>
  props.listId ? `spell-suggest-${props.listId}` : '',
)

const defaultInputClass
  = 'w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800'
</script>

<template>
  <div class="spell-check-assist">
    <textarea
      v-if="multiline"
      v-model="model"
      :rows="rows"
      :placeholder="placeholder"
      :class="[defaultInputClass, inputClass, hasIssues ? 'ring-1 ring-amber-400/60' : '']"
      :aria-label="fieldLabel"
      spellcheck="true"
      lang="fr"
    />
    <input
      v-else
      v-model="model"
      type="text"
      :list="suggestions?.length && datalistId ? datalistId : undefined"
      :placeholder="placeholder"
      :class="[defaultInputClass, inputClass, hasIssues ? 'ring-1 ring-amber-400/60' : '']"
      :aria-label="fieldLabel"
      spellcheck="true"
      lang="fr"
    >
    <datalist
      v-if="!multiline && suggestions?.length && datalistId"
      :id="datalistId"
    >
      <option
        v-for="s in suggestions"
        :key="s"
        :value="s"
      />
    </datalist>

    <p v-if="checking" class="text-xs text-muted-foreground mt-1.5">
      Vérification orthographique…
    </p>

    <div
      v-else-if="hasIssues"
      class="text-xs mt-2 px-3 py-2 border border-amber-200 rounded-lg bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30"
      role="status"
    >
      <div class="mb-2 flex flex-wrap gap-2 items-center justify-between">
        <span class="text-amber-900 font-medium dark:text-amber-200">
          {{ issues.length }} suggestion(s) — {{ fieldLabel }}
        </span>
        <div class="flex gap-1.5">
          <button
            type="button"
            class="text-white px-2 py-0.5 rounded-md bg-amber-600 hover:bg-amber-700"
            @click="applyAll"
          >
            Tout corriger
          </button>
          <button
            type="button"
            class="text-amber-900 px-2 py-0.5 border border-amber-300 rounded-md dark:text-amber-200 dark:border-amber-700"
            @click="dismiss"
          >
            Ignorer
          </button>
        </div>
      </div>
      <ul class="max-h-32 overflow-y-auto space-y-1.5">
        <li
          v-for="(issue, index) in issues"
          :key="`${issue.offset}-${issue.length}-${index}`"
          class="text-amber-900 flex flex-wrap gap-x-2 gap-y-1 items-center dark:text-amber-100"
        >
          <span class="text-amber-700/90 dark:text-amber-300/90">
            « <strong>{{ issue.original }}</strong> » →
          </span>
          <button
            v-for="rep in issue.replacements.slice(0, 2)"
            :key="rep"
            type="button"
            class="text-amber-900 font-medium px-1.5 py-0.5 rounded bg-white ring-1 ring-amber-200 dark:text-amber-100 dark:bg-amber-900/40 hover:bg-amber-100 dark:ring-amber-800"
            @click="applyOne(issue, rep)"
          >
            {{ rep }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
