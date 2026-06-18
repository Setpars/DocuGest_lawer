<script setup lang="ts">
import type { ClientFormData } from '@/types/client'
import ClientNameAssist from '@/components/ClientNameAssist/index.vue'
import DynamicSelect from '@/components/DynamicSelect/index.vue'
import { useDomainClientsStore } from '@/store/modules/domain/clients'

defineOptions({
  name: 'ClientFormFields',
})

const props = withDefaults(
  defineProps<{
    modelValue: ClientFormData
    inputClass?: string
    /** Fiche client existante : nom éditable sans changement de client via l’assist. */
    editExisting?: boolean
    hint?: string
  }>(),
  {
    inputClass:
      'w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800',
    editExisting: false,
    hint: 'Recherche par nom, téléphone ou e-mail. Si le client existe déjà, ses informations sont reprises sans modifier sa fiche.',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: ClientFormData]
}>()

const clientsStore = useDomainClientsStore()

const form = computed({
  get: () => props.modelValue,
  set: (value: ClientFormData) => emit('update:modelValue', value),
})

onMounted(() => {
  void clientsStore.loadRegistry()
})
</script>

<template>
  <div class="gap-4 grid sm:grid-cols-2">
    <div class="sm:col-span-2">
      <template v-if="editExisting">
        <label class="text-sm font-medium mb-1.5 block">Nom complet <span class="text-rose-500">*</span></label>
        <input
          v-model="form.nom"
          type="text"
          :class="inputClass"
          autocomplete="name"
          placeholder="Nom du client"
        >
      </template>
      <ClientNameAssist
        v-else
        v-model="form"
        :input-class="inputClass"
      />
      <p v-if="hint" class="text-xs text-slate-500 mt-1">
        {{ hint }}
      </p>
    </div>

    <div>
      <label class="text-sm font-medium mb-1.5 block">Genre</label>
      <select v-model="form.genre" :class="inputClass">
        <option value="">
          — Sélectionner —
        </option>
        <option
          v-for="g in clientsStore.genreSuggestions"
          :key="g"
          :value="g"
        >
          {{ g }}
        </option>
      </select>
    </div>

    <div>
      <label class="text-sm font-medium mb-1.5 block">Nationalité</label>
      <DynamicSelect
        v-model="form.nationalite"
        list-id="client-nationalite"
        :options="clientsStore.nationaliteSuggestions"
        :input-class="inputClass"
        placeholder="Ex. Congolaise"
      />
    </div>

    <div class="sm:col-span-2">
      <label class="text-sm font-medium mb-1.5 block">Adresse</label>
      <DynamicSelect
        v-model="form.adresse"
        list-id="client-adresse"
        :options="clientsStore.adresseSuggestions"
        :input-class="inputClass"
        placeholder="Ex. Av. Kasa-Vubu, Lubumbashi"
      />
    </div>

    <div>
      <label class="text-sm font-medium mb-1.5 block">Téléphone</label>
      <DynamicSelect
        v-model="form.numTel"
        list-id="client-tel"
        type="tel"
        autocomplete="tel"
        :options="clientsStore.numTelSuggestions"
        :input-class="inputClass"
        placeholder="Ex. +243 99 000 00 00"
      />
    </div>

    <div>
      <label class="text-sm font-medium mb-1.5 block">E-mail</label>
      <input
        v-model="form.email"
        type="email"
        autocomplete="email"
        :class="inputClass"
        placeholder="Ex. client@exemple.com"
      >
    </div>
  </div>
</template>
