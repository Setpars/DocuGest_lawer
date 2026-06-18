<script setup lang="ts">
import type { ClientRecord } from '@/types/client'
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { filterDossiersForClient } from '@/services/client-dossier'
import { useDomainClientsStore } from '@/store/modules/domain/clients'

defineOptions({
  name: 'ClientsListPage',
})

const OPEN_STATUTS = ['Ouvert', 'En cours']

const clientsStore = useDomainClientsStore()
const search = ref('')
const filterDossiers = ref<'all' | 'with' | 'open'>('all')
const loading = ref(true)

const clientsWithStats = computed(() => {
  return clientsStore.registry
    .filter(client => !client.id.startsWith('dossier:'))
    .map((client) => {
      const dossiers = filterDossiersForClient(clientsStore.dossiersRaw, client)
      const openCount = dossiers.filter(d => OPEN_STATUTS.includes(d.statut)).length
      return {
        client,
        dossiersCount: dossiers.length,
        openCount,
        avocatsLabel: clientsStore.getClientAvocatsLabel(client),
      }
    })
})

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return clientsWithStats.value.filter((row) => {
    const matchSearch = !q
      || row.client.nom.toLowerCase().includes(q)
      || row.client.numTel.toLowerCase().includes(q)
      || row.client.nationalite.toLowerCase().includes(q)

    const matchFilter
      = filterDossiers.value === 'all'
        || (filterDossiers.value === 'with' && row.dossiersCount > 0)
        || (filterDossiers.value === 'open' && row.openCount > 0)

    return matchSearch && matchFilter
  })
})

onMounted(async () => {
  loading.value = true
  try {
    await clientsStore.loadRegistry()
  }
  finally {
    loading.value = false
  }
})

function canOpenDetail(client: ClientRecord) {
  return client.id && !client.id.startsWith('dossier:')
}
</script>

<template>
  <div class="text-foreground p-4 min-h-full sm:p-6">
    <div class="mx-auto max-w-6xl">
      <header class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold">
            Clients
          </h1>
          <p class="text-sm text-muted-foreground mt-1">
            Recherche et modification des fiches — création via un nouveau dossier.
          </p>
        </div>
        <RouterLink
          :to="{ name: 'dossiers', query: { open: 'add' } }"
          class="text-sm text-primary-foreground font-medium px-4 py-2.5 rounded-xl bg-primary"
        >
          + Nouveau dossier
        </RouterLink>
      </header>

      <div class="mb-6 flex flex-col gap-3 sm:flex-row">
        <input
          v-model="search"
          type="search"
          placeholder="Rechercher (nom, téléphone, nationalité…)"
          class="text-sm px-4 py-2.5 border border-border rounded-xl bg-card flex-1"
        >
        <select
          v-model="filterDossiers"
          class="text-sm px-4 py-2.5 border border-border rounded-xl bg-card"
        >
          <option value="all">
            Tous les clients
          </option>
          <option value="with">
            Avec au moins un dossier
          </option>
          <option value="open">
            Avec dossier ouvert / en cours
          </option>
        </select>
      </div>

      <div
        v-if="loading"
        class="text-muted-foreground p-8 text-center rounded-2xl bg-card ring-1 ring-border"
      >
        Chargement…
      </div>

      <div
        v-else-if="filtered.length === 0"
        class="text-muted-foreground p-8 text-center rounded-2xl bg-card ring-1 ring-border"
      >
        Aucun client trouvé.
      </div>

      <template v-else>
        <ul class="space-y-3 md:hidden">
          <li
            v-for="row in filtered"
            :key="row.client.id"
            class="p-4 rounded-2xl bg-card ring-1 ring-border"
          >
            <p class="font-semibold">
              {{ row.client.nom }}
            </p>
            <dl class="text-sm text-muted-foreground mt-2 gap-1 grid">
              <div v-if="row.client.numTel">
                <span class="text-xs uppercase">Tél.</span>
                {{ row.client.numTel }}
              </div>
              <div v-if="row.client.nationalite">
                <span class="text-xs uppercase">Nationalité</span>
                {{ row.client.nationalite }}
              </div>
              <div class="pt-1 flex flex-wrap gap-3">
                <span>{{ row.dossiersCount }} dossier(s)</span>
                <span>{{ row.openCount }} actif(s)</span>
              </div>
              <div v-if="row.avocatsLabel" class="text-xs">
                {{ row.avocatsLabel }}
              </div>
            </dl>
            <div v-if="canOpenDetail(row.client)" class="mt-3 flex flex-wrap gap-2">
              <RouterLink
                :to="{ name: 'clientDetail', params: { clientId: row.client.id } }"
                class="text-xs font-medium px-2.5 py-1.5 border border-border rounded-lg hover:bg-accent"
              >
                Fiche
              </RouterLink>
              <RouterLink
                :to="{ name: 'dossiers', query: { clientId: row.client.id, open: 'add' } }"
                class="text-xs font-medium px-2.5 py-1.5 border border-border rounded-lg hover:bg-accent"
              >
                + Dossier
              </RouterLink>
              <RouterLink
                :to="{ name: 'clientDetail', params: { clientId: row.client.id }, query: { edit: '1' } }"
                class="text-xs text-primary-foreground font-medium px-2.5 py-1.5 rounded-lg bg-primary"
              >
                Modifier
              </RouterLink>
            </div>
          </li>
        </ul>

        <div class="rounded-2xl bg-card hidden ring-1 ring-border overflow-x-auto md:block">
          <table class="text-sm text-left min-w-[640px] w-full">
            <thead class="text-xs text-muted-foreground border-b border-border bg-muted/40 uppercase">
              <tr>
                <th class="px-4 py-3">
                  Nom
                </th>
                <th class="px-4 py-3 hidden sm:table-cell">
                  Téléphone
                </th>
                <th class="px-4 py-3 hidden md:table-cell">
                  Nationalité
                </th>
                <th class="px-4 py-3 text-center">
                  Dossiers
                </th>
                <th class="px-4 py-3 text-center">
                  Actifs
                </th>
                <th class="px-4 py-3 hidden lg:table-cell">
                  Avocat(s) en charge
                </th>
                <th class="px-4 py-3 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody class="divide-border divide-y">
              <tr
                v-for="row in filtered"
                :key="row.client.id"
                class="hover:bg-accent/40"
              >
                <td class="font-medium px-4 py-3">
                  {{ row.client.nom }}
                </td>
                <td class="text-muted-foreground px-4 py-3 hidden sm:table-cell">
                  {{ row.client.numTel || '—' }}
                </td>
                <td class="text-muted-foreground px-4 py-3 hidden md:table-cell">
                  {{ row.client.nationalite || '—' }}
                </td>
                <td class="px-4 py-3 text-center">
                  {{ row.dossiersCount }}
                </td>
                <td class="px-4 py-3 text-center">
                  <span
                    class="text-xs font-medium px-2 py-0.5 rounded-full inline-flex min-w-[1.5rem] justify-center"
                    :class="row.openCount > 0
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                      : 'bg-muted text-muted-foreground'"
                  >
                    {{ row.openCount }}
                  </span>
                </td>
                <td class="text-muted-foreground px-4 py-3 max-w-[14rem] hidden truncate lg:table-cell" :title="row.avocatsLabel">
                  {{ row.avocatsLabel }}
                </td>
                <td class="px-4 py-3 text-right">
                  <div v-if="canOpenDetail(row.client)" class="flex flex-wrap gap-2 justify-end">
                    <RouterLink
                      :to="{ name: 'clientDetail', params: { clientId: row.client.id } }"
                      class="text-xs font-medium px-2.5 py-1 border border-border rounded-lg hover:bg-accent"
                    >
                      Fiche
                    </RouterLink>
                    <RouterLink
                      :to="{ name: 'dossiers', query: { clientId: row.client.id, open: 'add' } }"
                      class="text-xs font-medium px-2.5 py-1 border border-border rounded-lg hover:bg-accent"
                    >
                      + Dossier
                    </RouterLink>
                    <RouterLink
                      :to="{ name: 'clientDetail', params: { clientId: row.client.id }, query: { edit: '1' } }"
                      class="text-xs text-primary-foreground font-medium px-2.5 py-1 rounded-lg bg-primary"
                    >
                      Modifier
                    </RouterLink>
                  </div>
                  <span v-else class="text-xs text-muted-foreground">Fiche à consolider</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </div>
</template>
