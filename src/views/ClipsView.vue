<template>
  <div class="flex flex-col h-full" :class="uiV3 ? 'uf-clips-v3' : 'px-4 pt-4 pb-4 gap-3'">
    <template v-if="uiV3">
      <MatchesTabsV3 active="clips" :count="v3CountLine">
        <button type="button" class="uf-link" @click="toggleAllGames">{{ showAllGames ? `${theme.shortName} only` : 'All games' }}</button>
        <button type="button" class="uf-link" @click="router.push('/cloud-storage?kind=clip')">Cloud copies</button>
        <button type="button" class="uf-link" @click="router.push({ path: '/settings', query: { tab: 'recording', section: 'storage' } })">Storage on this PC</button>
      </MatchesTabsV3>
      <div class="uf-cl-filters">
        <div class="uf-cl-row" role="group" aria-label="Clip type">
          <UfTabs :items="v3FilterItems" :model-value="activeFilter" size="filter" label="Clip type" @update:model-value="activeFilter = $event" />
          <span style="flex: 1" />
          <span class="uf-cl-opt"><span class="uf-t4">Group</span><UfTabs :items="v3GroupItems" :model-value="groupMode" size="filter" label="Group clips" @update:model-value="setGroupMode" /></span>
          <span class="uf-cl-opt"><span class="uf-t4">Sort</span><UfTabs :items="v3SortItems" :model-value="sortOrder" size="filter" label="Sort clips" @update:model-value="setSortOrder" /></span>
        </div>
        <p v-if="hasSessionFilter" class="uf-t4 uf-cl-note">Showing clips from this match only · <button type="button" class="uf-link" @click="clearSessionFilter">Show all clips</button></p>
        <p v-if="!hasProAccess" class="uf-t4 uf-cl-note">Cloud uploads are 720p on Free. <button type="button" class="uf-link" @click="openUpgrade">Upgrade for HD</button></p>
      </div>
    </template>
    <template v-else>
    <LibraryPageHeader title="Clips" description="Find, edit and share the moments worth keeping.">
      <span>{{ clips.length }} clips · {{ showAllGames ? 'All games' : theme.shortName }}</span>
      <div class="flex flex-wrap items-center gap-2">
        <button
          class="rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
          :class="showAllGames ? 'border-white/15 text-gray-300' : 'border-white/[0.08] text-gray-600 hover:text-gray-400'"
          @click="toggleAllGames"
        >
          {{ showAllGames ? `${theme.shortName} only` : 'All games' }}
        </button>
        <div class="flex items-center rounded-xl border border-white/[0.08] bg-white/[0.03] p-1">
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            :class="viewMode === 'grid' ? 'bg-white/[0.08] text-white' : 'text-gray-500 hover:text-gray-300'"
            title="Grid view"
            aria-label="Grid view" :aria-pressed="viewMode === 'grid'"
            @click="viewMode = 'grid'"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M4.75 5.75h5.5v5.5h-5.5zM13.75 5.75h5.5v5.5h-5.5zM4.75 14.75h5.5v5.5h-5.5zM13.75 14.75h5.5v5.5h-5.5z" />
            </svg>
          </button>
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            :class="viewMode === 'list' ? 'bg-white/[0.08] text-white' : 'text-gray-500 hover:text-gray-300'"
            title="List view"
            aria-label="List view" :aria-pressed="viewMode === 'list'"
            @click="viewMode = 'list'"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M8 6.75h12M8 12h12M8 17.25h12M4.75 6.75h.5M4.75 12h.5M4.75 17.25h.5" />
            </svg>
          </button>
        </div>
        <span class="hidden xl:inline text-xs text-gray-500"><kbd class="font-mono text-gray-400">{{ saveClipHotkey }}</kbd> to bookmark during match</span>
      </div>
    </LibraryPageHeader>
    <CloudUsageNotice kind="clips" />


    <!-- Filter row -->
    <div class="panel-elevated flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 flex-shrink-0">
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-for="f in filters"
          :key="f.value"
          class="rounded-md border px-3 py-2 text-xs font-medium transition-colors"
          :class="activeFilter === f.value
            ? filterActiveClass
            : 'border-white/[0.10] text-gray-500 hover:border-white/[0.12] hover:text-gray-300'"
          :aria-pressed="activeFilter === f.value"
          @click="activeFilter = f.value"
        >
          {{ f.label }}
        </button>
      </div>
      <div class="flex items-center gap-2">
        <label class="text-[12px] font-medium uppercase tracking-[0.18em] text-gray-600">Group</label>
        <select
          v-model="groupMode"
          class="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-200 outline-none transition-colors focus:border-red-500/30"
        >
          <option value="match">By match</option>
          <option value="date">By date</option>
        </select>
        <template v-if="groupMode === 'match' && matchGroups.length > 1">
          <button type="button" class="text-[12px] text-gray-600 hover:text-gray-400" @click="expandAllMatches">Expand all</button>
          <button type="button" class="text-[12px] text-gray-600 hover:text-gray-400" @click="collapseAllMatches">Collapse</button>
        </template>
        <label class="text-[12px] font-medium uppercase tracking-[0.18em] text-gray-600">Sort</label>
        <select
          v-model="sortOrder"
          class="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-200 outline-none transition-colors focus:border-red-500/30"
        >
          <option v-for="option in sortOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </div>
    </div>

    <div
      v-if="hasSessionFilter"
      class="flex flex-shrink-0 items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2"
    >
      <p class="text-xs text-cyan-200/90">Showing clips from this match only</p>
      <button
        type="button"
        class="rounded-lg border border-cyan-500/30 px-2.5 py-1 text-[12px] font-semibold text-cyan-200 hover:bg-cyan-500/15 transition-colors"
        @click="clearSessionFilter"
      >
        Clear
      </button>
    </div>

    <p v-if="!hasProAccess" class="flex-shrink-0 text-[12px] text-gray-600">
      Cloud uploads are 720p on Free.
      <button type="button" class="text-red-400/90 hover:text-red-300 transition-colors" @click="openUpgrade">Upgrade for HD</button>
    </p>
    </template>

    <!-- Toast notification -->
    <template v-if="!uiV3">
    <Transition name="toast-slide">
      <div
        v-if="showToast"
        class="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border px-3.5 py-2.5 shadow-xl backdrop-blur-md pointer-events-none"
        :class="toastType === 'success'
          ? 'border-green-500/30 bg-green-500/15'
          : 'border-red-500/30 bg-red-500/15'"
      >
        <svg v-if="toastType === 'success'" class="h-3.5 w-3.5 flex-shrink-0 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/>
        </svg>
        <svg v-else class="h-3.5 w-3.5 flex-shrink-0 text-red-400" fill="currentColor" viewBox="0 0 20 20">
          <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/>
        </svg>
        <span class="text-xs font-semibold text-white">{{ toastMessage }}</span>
      </div>
    </Transition>
    </template>
    <Teleport v-else to="body">
      <Transition name="toast-slide">
        <div v-if="showToast" class="ui-v3 uf-cl-toast" :class="toastType === 'success' ? 'uf-cl-toast-ok' : 'uf-cl-toast-bad'" role="status">
          <span class="uf-t4">{{ toastMessage }}</span>
        </div>
      </Transition>
    </Teleport>

    <!-- Upload error banner -->
    <div
      v-if="uploadError && !uiV3"
      class="flex flex-shrink-0 items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2"
    >
      <svg class="h-3.5 w-3.5 flex-shrink-0 text-red-400" fill="currentColor" viewBox="0 0 20 20">
        <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/>
      </svg>
      <p class="flex-1 text-xs text-red-400">{{ uploadError }}</p>
      <button class="text-red-400/60 transition-colors hover:text-red-400" @click="uploadError = null">
        <svg class="h-3 w-3" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd"/></svg>
      </button>
    </div>

    <template v-if="uiV3">
      <div class="uf-cl-body">
        <p v-if="uploadError" role="alert" class="uf-t4 uf-cl-error">{{ uploadError }} <button type="button" class="uf-link" @click="uploadError = null">Dismiss</button></p>
        <div v-if="clips.length > 0" class="uf-cl-stats">
          <span class="uf-t4">{{ clipStats.total }} clip{{ clipStats.total !== 1 ? 's' : '' }} · {{ clipStats.duration }} total<template v-if="clipStats.favs > 0"> · ★ {{ clipStats.favs }} favourite{{ clipStats.favs !== 1 ? 's' : '' }}</template></span>
          <span style="flex: 1" />
          <template v-if="bulkMode && selectedIds.size > 0">
            <button type="button" class="uf-link" @click="selectAll">Select all</button>
            <template v-if="confirmBulkDelete">
              <span class="uf-t4" style="color: var(--uf-loss)">{{ clipsBulkDeleteMessage(clips.filter(c => selectedIds.has(c.id))) }}</span>
              <button type="button" class="uf-link" style="color: var(--uf-loss)" @click="bulkDelete">Delete from PC</button>
              <button type="button" class="uf-link" @click="confirmBulkDelete = false">Keep</button>
            </template>
            <button v-else type="button" class="uf-link uf-cl-del" @click="confirmBulkDelete = true"><UfIcon name="trash" :size="14" />Delete {{ selectedIds.size }}</button>
          </template>
          <button type="button" class="uf-link" @click="toggleBulkMode">{{ bulkMode ? 'Done selecting' : 'Select clips' }}</button>
        </div>

        <!-- First-ever load: placeholder tiles in the grid's real shape (16:9 thumb, title, meta). -->
        <div v-if="clipsLoading" aria-busy="true" aria-label="Loading clips" class="uf-cl-sections">
          <section>
            <div class="uf-cl-head" style="cursor: default"><UfSkeleton :w="140" :h="12" /></div>
            <div class="uf-cl-grid">
              <div v-for="i in 6" :key="i" class="uf-cl-skel-tile">
                <UfSkeleton h="auto" class="uf-cl-skel-thumb" />
                <UfSkeleton w="70%" :h="15" />
                <UfSkeleton w="40%" :h="13" />
              </div>
            </div>
          </section>
        </div>
        <div v-else-if="clipsLoadError" role="alert" class="uf-cl-state">
          <p class="uf-t3">{{ clipsLoadError }}</p>
          <button type="button" class="uf-btn-secondary" @click="loadClips">Retry loading clips</button>
        </div>
        <div v-else-if="displayedClips.length === 0 && clips.length > 0" class="uf-cl-state">
          <p class="uf-t3">No clips match this filter</p>
          <button type="button" class="uf-link" @click="activeFilter = 'all'">Show all clips</button>
        </div>
        <EmptyArt v-else-if="displayedClips.length === 0 && recordingOff" title="Clips need recording turned on"
          text="UpForge records your matches with OBS, then F9 saves a moment. Setup takes about 2 minutes.">
          <UfButton variant="primary" icon="settings" @click="router.push({ path: '/settings', query: { tab: 'recording', setup: 'obs' } })">Turn on recording</UfButton>
          <UfButton v-if="cloudClipCount" variant="secondary" icon="matches" @click="router.push('/cloud-storage?kind=clip')">Browse {{ cloudClipCount }} cloud {{ cloudClipCount === 1 ? 'clip' : 'clips' }}</UfButton>
        </EmptyArt>
        <EmptyArt v-else-if="displayedClips.length === 0"
          :title="showAllGames ? 'No clips on this PC yet' : `No ${theme.shortName} clips on this PC yet`"
          :text="`Press ${saveClipHotkey} during a match to bookmark a moment. UpForge saves the clip when the match ends and it shows up here.`">
          <UfButton v-if="cloudClipCount" variant="secondary" icon="matches" @click="router.push('/cloud-storage?kind=clip')">Browse {{ cloudClipCount }} cloud {{ cloudClipCount === 1 ? 'clip' : 'clips' }}</UfButton>
          <button v-if="!showAllGames" type="button" class="uf-link" @click="toggleAllGames">Show clips from all games</button>
        </EmptyArt>
        <div v-else class="uf-cl-sections">
          <section v-for="(section, si) in librarySections" :key="section.key" class="uf-rise" :class="`uf-d${Math.min(si + 1, 6)}s`">
            <button type="button" class="uf-cl-head" :aria-expanded="section.matchKey ? isMatchExpanded(section.matchKey) : true"
              @click="section.matchKey && toggleMatchSection(section.matchKey)">
              <span class="uf-cl-head-text">
                <span class="uf-label">{{ section.label }}</span>
                <span v-if="section.sublabel" class="uf-t4">{{ section.sublabel }}</span>
              </span>
              <span class="uf-t4">{{ section.clips.length }}</span>
            </button>
            <div v-if="section.matchKey && isMatchExpanded(section.matchKey)" class="uf-cl-match">
              <div v-if="section.topMoments.length || bestPlayIn(section.clips)" class="uf-cl-moments">
                <button v-if="bestPlayIn(section.clips)" type="button" class="uf-link" data-test="clip-best-play" @click="openPlayer(bestPlayIn(section.clips)!)">
                  {{ BEST_PLAY_LABEL }}: {{ clipMomentLabel(bestPlayIn(section.clips)!) }}
                </button>
                <span v-if="section.topMoments.length" class="uf-t4">Top moments</span>
                <button v-for="moment in section.topMoments" :key="moment.id" type="button" class="uf-link" :title="v3ClipTitle(moment)" @click="openPlayer(moment)">
                  {{ clipMomentLabel(moment) }}
                </button>
              </div>
              <div class="uf-cl-moments">
                <button type="button" class="uf-link" @click="matchGroupForKey(section.matchKey!) && selectRoutineKillsInMatch(matchGroupForKey(section.matchKey!)!)">Select routine kills</button>
                <button type="button" class="uf-link" @click="matchGroupForKey(section.matchKey!) && keepHighlightsInMatch(matchGroupForKey(section.matchKey!)!)">Keep highlights</button>
                <template v-if="confirmKeepHighlightsKey === section.matchKey">
                  <span class="uf-t4">Delete the unstarred kill clips from this PC? Starred clips stay.</span>
                  <button type="button" class="uf-link" style="color: var(--uf-loss)" @click="matchGroupForKey(section.matchKey!) && confirmKeepHighlightsDelete(matchGroupForKey(section.matchKey!)!)">Yes</button>
                  <button type="button" class="uf-link" @click="confirmKeepHighlightsKey = null">No</button>
                </template>
                <!-- Deleting a whole match's clips lives in Select mode, away from Keep / View. -->
                <template v-if="bulkMode && confirmMatchDeleteKey === section.matchKey">
                  <span class="uf-t4" style="color: var(--uf-loss)">{{ clipsBulkDeleteMessage(section.clips) }}</span>
                  <button type="button" class="uf-link" style="color: var(--uf-loss)" @click="matchGroupForKey(section.matchKey!) && deleteMatchClips(matchGroupForKey(section.matchKey!)!)">Delete from PC</button>
                  <button type="button" class="uf-link" @click="confirmMatchDeleteKey = null">Keep</button>
                </template>
                <button v-else-if="bulkMode" type="button" class="uf-link uf-cl-del" @click="confirmMatchDeleteKey = section.matchKey"><UfIcon name="trash" :size="14" />Delete all {{ section.clips.length }} from this match</button>
              </div>
            </div>
            <div v-if="!section.matchKey || isMatchExpanded(section.matchKey)" class="uf-cl-grid">
              <ClipTileV3
                v-for="clip in section.clips"
                :key="clip.id"
                :clip="clip"
                :thumb="thumbnails[clip.id]"
                :title="v3ClipTitle(clip)"
                :label="bestPlayIdSet.has(clip.id) ? `${BEST_PLAY_LABEL} · ${triggerLabel(clip.trigger)}` : triggerLabel(clip.trigger)"
                :duration="formatDuration(clip.durationSeconds)"
                :ago="timeAgo(clip.savedAt)"
                :draggable-file="!cloudOnly"
                :bulk="bulkMode"
                :selected="selectedIds.has(clip.id)"
                :uploading="uploadingClipId === clip.id"
                :analysing="analysingClipId === clip.id"
                :busy="!!uploadingClipId || !!analysingClipId"
                :can-analyse="canAnalyseClip(clip)"
                :upload-title="uploadButtonTitle"
                @open="openPlayer(clip)"
                @toggle="toggleSelect(clip.id)"
                @favourite="toggleFavorite(clip)"
                @upload="uploadClip(clip)"
                @analyse="analyseClip(clip)"
                @delete="deleteClip(clip.id)"
                @dragout="startClipDrag(clip.id)"
                :match-label="clipMatchLinks.get(clip.id)?.label"
                @match="openClipMatch(clip)"
              />
            </div>
          </section>
        </div>
      </div>
    </template>
    <template v-else>
    <!-- Stats bar -->
    <div v-if="clips.length > 0" class="flex items-center gap-3 text-[12px] text-gray-600 px-1 flex-shrink-0">
      <span>{{ clipStats.total }} clip{{ clipStats.total !== 1 ? 's' : '' }}</span>
      <span class="text-gray-800">·</span>
      <span>{{ clipStats.duration }} total</span>
      <span v-if="clipStats.favs > 0" class="text-gray-800">·</span>
      <span v-if="clipStats.favs > 0" class="text-yellow-500/80">★ {{ clipStats.favs }} favourite{{ clipStats.favs !== 1 ? 's' : '' }}</span>
      <div class="flex-1" />
      <!-- Bulk mode toggle -->
      <button
        class="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
        :class="bulkMode ? 'border-red-500/30 bg-red-500/15 text-red-400' : 'border-white/[0.08] text-gray-600 hover:text-gray-400'"
        @click="toggleBulkMode"
      >
        <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/>
        </svg>
        {{ bulkMode ? 'Cancel' : 'Select' }}
      </button>
      <template v-if="bulkMode && selectedIds.size > 0">
        <button class="rounded-lg border border-white/[0.08] px-2.5 py-1 text-[12px] text-gray-600 hover:text-gray-400 transition-colors" @click="selectAll">All</button>
        <template v-if="confirmBulkDelete">
          <span class="text-[12px] text-red-400/80">Delete {{ selectedIds.size }}?</span>
          <button class="rounded-lg border border-white/[0.08] px-2.5 py-1 text-[12px] text-gray-500 hover:text-gray-300 transition-colors" @click="confirmBulkDelete = false">Cancel</button>
          <button class="rounded-lg border border-red-500/40 bg-red-500/25 px-2.5 py-1 text-[12px] font-semibold text-red-300 hover:bg-red-500/35 transition-colors" @click="bulkDelete">Confirm</button>
        </template>
        <button v-else class="rounded-lg border border-red-500/30 bg-red-500/15 px-2.5 py-1 text-[12px] font-medium text-red-400 hover:bg-red-500/25 transition-colors" @click="confirmBulkDelete = true">Delete {{ selectedIds.size }}</button>
      </template>
    </div>


    <!-- Empty state -->
    <div v-if="clipsLoading" role="status" class="py-10 text-center text-sm text-gray-400">Loading clips…</div>
    <div v-else-if="clipsLoadError" role="alert" class="py-10 text-center text-sm text-amber-200"><p>{{ clipsLoadError }}</p><button class="mt-3 underline" @click="loadClips">Retry loading clips</button></div>
    <div v-else-if="displayedClips.length === 0" class="flex flex-1 items-center justify-center">
      <div class="empty-state max-w-sm panel-elevated px-6 py-8">
        <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border mb-4" :class="[theme.accentBorder, theme.accentBg]">
          <svg class="h-6 w-6" :class="theme.accentText" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d="M15 10l4.553-2.069A1 1 0 0121 8.845v6.31a1 1 0 01-1.447.894L15 14M4 7.75A1.75 1.75 0 015.75 6h7.5A1.75 1.75 0 0115 7.75v8.5A1.75 1.75 0 0113.25 18h-7.5A1.75 1.75 0 014 16.25v-8.5z" />
          </svg>
        </div>
        <h3 class="text-sm font-bold text-white">{{ showAllGames ? 'No clips yet' : `No ${theme.shortName} clips yet` }}</h3>
        <p class="mt-1 text-xs text-gray-500">{{ emptyStateHint }}</p>
      </div>
    </div>

    <!-- Clip collection -->
    <div v-else class="flex-1 overflow-y-auto">
      <template v-for="section in librarySections" :key="section.key">
        <!-- Section header -->
        <div
          class="mb-2 mt-1 flex items-center gap-2 px-1 first:mt-0"
          :class="{ 'cursor-pointer': section.matchKey }"
          @click="section.matchKey && toggleMatchSection(section.matchKey)"
        >
          <svg
            v-if="section.matchKey"
            class="h-3 w-3 flex-shrink-0 text-gray-600 transition-transform"
            :class="isMatchExpanded(section.matchKey) ? 'rotate-90' : ''"
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
          <div class="min-w-0 flex-1">
            <span class="text-[12px] font-semibold uppercase tracking-[0.12em] text-gray-500">{{ section.label }}</span>
            <p v-if="section.sublabel" class="text-[12px] text-gray-600 mt-0.5">{{ section.sublabel }}</p>
          </div>
          <div class="h-px flex-1 bg-white/[0.05] hidden sm:block" />
          <span class="text-[12px] text-gray-700">{{ section.clips.length }}</span>
        </div>

        <!-- Match triage + top moments -->
        <div
          v-if="section.matchKey && isMatchExpanded(section.matchKey)"
          class="mb-3 mx-1 space-y-2"
        >
          <div v-if="section.topMoments.length" class="flex flex-wrap gap-2">
            <button
              v-for="moment in section.topMoments"
              :key="moment.id"
              type="button"
              class="flex items-center gap-2 rounded-xl border border-white/[0.10] bg-white/[0.03] px-2.5 py-1.5 text-left transition-colors hover:border-white/[0.16] hover:bg-white/[0.05]"
              @click="openPlayer(moment)"
            >
              <span class="inline-flex rounded-full px-1.5 py-0.5 text-[12px] font-bold uppercase" :class="triggerClass(moment.trigger)">
                {{ triggerLabel(moment.trigger) }}
              </span>
              <span class="text-[12px] font-medium text-gray-300 truncate max-w-[140px]">{{ moment.title || defaultTitle(moment) }}</span>
            </button>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-lg border border-white/[0.08] px-2.5 py-1 text-[12px] font-medium text-gray-500 hover:text-gray-300 transition-colors"
              @click="matchGroupForKey(section.matchKey!) && selectRoutineKillsInMatch(matchGroupForKey(section.matchKey!)!)"
            >
              Select routine kills
            </button>
            <button
              type="button"
              class="rounded-lg border border-yellow-500/25 bg-yellow-500/10 px-2.5 py-1 text-[12px] font-medium text-yellow-200/90 hover:bg-yellow-500/15 transition-colors"
              @click="matchGroupForKey(section.matchKey!) && keepHighlightsInMatch(matchGroupForKey(section.matchKey!)!)"
            >
              Keep highlights
            </button>
            <template v-if="confirmKeepHighlightsKey === section.matchKey">
              <span class="text-[12px] text-gray-500 self-center">Delete unstarred kills?</span>
              <button type="button" class="text-[12px] text-red-400 font-semibold" @click="matchGroupForKey(section.matchKey!) && confirmKeepHighlightsDelete(matchGroupForKey(section.matchKey!)!)">Yes</button>
              <button type="button" class="text-[12px] text-gray-500" @click="confirmKeepHighlightsKey = null">No</button>
            </template>
            <template v-if="confirmMatchDeleteKey === section.matchKey">
              <span class="text-[12px] text-red-400/80 self-center">Delete all {{ section.clips.length }}?</span>
              <button type="button" class="text-[12px] font-semibold text-red-300" @click="matchGroupForKey(section.matchKey!) && deleteMatchClips(matchGroupForKey(section.matchKey!)!)">Confirm</button>
              <button type="button" class="text-[12px] text-gray-500" @click="confirmMatchDeleteKey = null">Cancel</button>
            </template>
            <button
              v-else
              type="button"
              class="rounded-lg border border-red-500/20 px-2.5 py-1 text-[12px] font-medium text-red-400/80 hover:text-red-300 transition-colors"
              @click="confirmMatchDeleteKey = section.matchKey"
            >
              Delete match clips
            </button>
          </div>
        </div>

        <template v-if="!section.matchKey || isMatchExpanded(section.matchKey)">
      <div v-if="viewMode === 'grid'" class="mb-4 grid gap-3" style="grid-template-columns: repeat(auto-fill, minmax(260px, 1fr))">
        <div
          v-for="clip in section.clips"
          :key="clip.id"
          class="group relative cursor-pointer overflow-hidden rounded-2xl border transition-all"
          :class="[
            bulkMode && selectedIds.has(clip.id)
              ? 'border-red-500/50 bg-red-500/10'
              : 'border-white/[0.10] bg-white/[0.03] hover:border-white/[0.14] hover:bg-white/[0.04]'
          ]"
          @click="bulkMode ? toggleSelect(clip.id) : openPlayer(clip)"
        >
          <!-- Bulk checkbox -->
          <div v-if="bulkMode" class="absolute left-2 top-2 z-10">
            <div class="h-5 w-5 rounded-md border-2 flex items-center justify-center transition-colors"
              :class="selectedIds.has(clip.id) ? 'border-red-500 bg-red-500' : 'border-white/30 bg-black/50'">
              <svg v-if="selectedIds.has(clip.id)" class="h-3 w-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
              </svg>
            </div>
          </div>
          <div class="relative bg-black" style="min-height: 72px; aspect-ratio: 16/9;">
            <img
              v-if="thumbnails[clip.id]"
              :src="thumbnails[clip.id]"
              class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              alt=""
            />
            <div v-else class="flex h-full w-full items-center justify-center bg-[#060606]">
              <svg class="h-8 w-8 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/>
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-black/20 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-all duration-200 group-hover:opacity-100">
              <div class="flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black/45 backdrop-blur-md shadow-[0_12px_30px_rgba(0,0,0,0.45)]">
                <svg class="ml-0.5 h-6 w-6 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </div>
            </div>
            <div class="absolute left-2 top-2 flex items-center gap-2" :class="{ 'left-8': bulkMode }">
              <span class="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-bold uppercase tracking-[0.16em] shadow-lg backdrop-blur-sm" :class="triggerClass(clip.trigger)">
                <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" :d="triggerIconPath(clip.trigger)" />
                </svg>
                {{ triggerLabel(clip.trigger) }}
              </span>
              <!-- Kill count badge -->
              <span
                v-if="(clip.trigger === 'multikill' || clip.trigger === 'ace') && clip.killCount"
                class="rounded-full bg-black/70 px-2 py-1 text-[12px] font-black text-white shadow-lg backdrop-blur-sm border border-white/10"
              >{{ clip.trigger === 'ace' ? 'ACE' : `${clip.killCount}K` }}</span>
            </div>
            <!-- Score badge -->
            <div v-if="clip.overallScore" class="absolute right-2 top-2 flex items-center gap-1">
              <span class="h-6 w-6 flex items-center justify-center rounded-full text-[12px] font-black shadow-lg" :class="scoreColor(clip.overallScore)">{{ clip.overallScore }}</span>
            </div>
            <div v-else-if="clip.suggestion" class="absolute right-2 top-2">
              <span class="inline-flex items-center gap-1 rounded-full bg-orange-500/80 px-2 py-1 text-[12px] font-semibold text-white backdrop-blur-sm">
                <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M11.25 3.75h1.5M12 17.25v3m6-8.25a6 6 0 10-12 0c0 2.204 1.04 3.416 2.25 4.5h7.5C16.96 15.416 18 14.204 18 12zM9.75 20.25h4.5" />
                </svg>
                AI
              </span>
            </div>
            <div class="absolute bottom-2 left-2">
              <span class="rounded-full border border-white/15 bg-black/70 px-2 py-1 text-[12px] font-semibold text-white shadow-lg backdrop-blur-sm">{{ formatDuration(clip.durationSeconds) }}</span>
            </div>
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/85 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
            <div class="absolute inset-x-0 bottom-0 flex items-end justify-end gap-2 p-2 opacity-0 transition-all duration-200 group-hover:opacity-100" @click.stop>
              <!-- Favorite star -->
              <button
                class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-black/55 transition-colors"
                :class="clip.favorited ? 'text-yellow-400 border-yellow-400/30 bg-yellow-400/15' : 'text-gray-400 hover:text-yellow-400 hover:border-yellow-400/30'"
                :title="clip.favorited ? 'Unfavourite' : 'Favourite'"
                @click="toggleFavorite(clip)"
              >
                <svg class="h-3.5 w-3.5" :fill="clip.favorited ? 'currentColor' : 'none'" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/>
                </svg>
              </button>
              <button
                v-if="clip.uploadStatus !== 'uploaded'"
                :disabled="!!uploadingClipId || !!analysingClipId"
                :title="uploadButtonTitle"
                class="flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[12px] font-semibold backdrop-blur-sm transition-colors"
                :class="uploadingClipId === clip.id
                  ? 'cursor-wait border-red-500/20 bg-red-500/10 text-red-400/60'
                  : 'border-red-500/25 bg-red-500/15 text-red-400 hover:border-red-500/40 hover:bg-red-500/25'"
                @click="uploadClip(clip)"
              >
                <svg v-if="uploadingClipId !== clip.id" class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
                </svg>
                <svg v-else class="h-3 w-3 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                {{ uploadingClipId === clip.id ? 'Uploading…' : 'Upload' }}
              </button>
              <button
                v-else-if="canAnalyseClip(clip)"
                :disabled="!!uploadingClipId || !!analysingClipId"
                class="flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[12px] font-semibold backdrop-blur-sm transition-colors"
                :class="analysingClipId === clip.id
                  ? 'cursor-wait border-orange-500/20 bg-orange-500/10 text-orange-400/60'
                  : 'border-orange-500/25 bg-orange-500/15 text-orange-400 hover:border-orange-500/40 hover:bg-orange-500/25'"
                @click="analyseClip(clip)"
              >
                <svg v-if="analysingClipId !== clip.id" class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
                </svg>
                <svg v-else class="h-3 w-3 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                {{ analysingClipId === clip.id ? 'Analysing…' : 'Analyse' }}
              </button>
              <template v-if="confirmDeleteId === clip.id">
                <button class="flex h-8 items-center rounded-xl bg-red-500 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-red-400" @click="deleteClip(clip.id)">Confirm</button>
                <button class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-black/55 text-gray-300 transition-colors hover:border-white/20 hover:text-white" @click="confirmDeleteId = null">
                  <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
                  </svg>
                </button>
              </template>
              <button
                v-else
                class="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-black/55 text-gray-300 transition-colors hover:border-red-500/30 hover:bg-red-500/20 hover:text-red-300"
                @click="confirmDeleteId = clip.id"
              >
                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7h6m-7 0a1 1 0 001-1h4a1 1 0 001 1m-7 0h8"/>
                </svg>
              </button>
            </div>
          </div>
          <div class="space-y-2 p-3">
            <div class="flex items-start justify-between gap-2">
              <p class="min-w-0 flex-1 truncate text-sm font-semibold text-gray-100">{{ clip.title || defaultTitle(clip) }}</p><StorageIndicator :cloud="clip.uploadStatus === 'uploaded'" :local="!clip.id.startsWith('cloud:')" />
              <span class="text-[12px] text-gray-600">{{ timeAgo(clip.savedAt) }}</span>
            </div>
            <div class="flex items-center gap-2 text-xs text-gray-500">
              <span v-if="clip.map">{{ clip.map }}</span>
              <span v-if="clip.map && clip.agent" class="text-gray-700">•</span>
              <span v-if="clip.agent">{{ clip.agent }}</span>
            </div>
            <div v-if="clip.suggestion" class="flex items-start gap-2 rounded-xl border border-orange-500/15 bg-orange-500/10 p-2 text-xs text-orange-200/85">
              <svg class="mt-0.5 h-3.5 w-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 18h6M10 22h4M8.91 14c-.79-.87-1.41-1.86-1.41-4a4.5 4.5 0 119 0c0 2.14-.62 3.13-1.41 4" />
              </svg>
              <span class="line-clamp-2">{{ clip.suggestion }}</span>
            </div>
            <div v-if="clip.coachingTags?.length" class="flex flex-wrap gap-1">
              <span
                v-for="tag in clip.coachingTags.slice(0, 3)"
                :key="tag"
                class="rounded-full border border-red-500/15 bg-red-500/10 px-1.5 py-px text-[12px] font-semibold capitalize text-red-400/70"
              >{{ tag.replace(/_/g, ' ') }}</span>
            </div>
            <div v-else-if="clip.analysisStatus === 'queued' || clip.analysisStatus === 'processing'" class="flex items-center gap-1 text-xs text-gray-600">
              <span class="h-1 w-1 rounded-full bg-gray-600 animate-pulse" />
              Analysing...
            </div>
          </div>
        </div>
      </div>

      <div v-else class="mb-4 space-y-3">
        <div
          v-for="clip in section.clips"
          :key="clip.id"
          class="group flex cursor-pointer gap-4 rounded-2xl border p-3 transition-all"
          :class="[
            bulkMode && selectedIds.has(clip.id)
              ? 'border-red-500/50 bg-red-500/10'
              : 'border-white/[0.10] bg-white/[0.03] hover:border-white/[0.14] hover:bg-white/[0.04]'
          ]"
          @click="bulkMode ? toggleSelect(clip.id) : openPlayer(clip)"
        >
          <!-- Bulk checkbox (list view) -->
          <div v-if="bulkMode" class="flex items-center flex-shrink-0">
            <div class="h-5 w-5 rounded-md border-2 flex items-center justify-center transition-colors"
              :class="selectedIds.has(clip.id) ? 'border-red-500 bg-red-500' : 'border-white/30 bg-black/50'">
              <svg v-if="selectedIds.has(clip.id)" class="h-3 w-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
              </svg>
            </div>
          </div>
          <div class="relative w-56 flex-shrink-0 overflow-hidden rounded-xl bg-black" style="aspect-ratio: 16/9;">
            <img
              v-if="thumbnails[clip.id]"
              :src="thumbnails[clip.id]"
              class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              alt=""
            />
            <div v-else class="flex h-full w-full items-center justify-center bg-[#060606]">
              <svg class="h-8 w-8 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/>
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-black/10 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <div class="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-black/45 backdrop-blur-md">
                <svg class="ml-0.5 h-5 w-5 text-white" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
              </div>
            </div>
            <div class="absolute left-2 top-2 flex items-center gap-1">
              <span class="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-bold uppercase tracking-[0.16em] shadow-lg backdrop-blur-sm" :class="triggerClass(clip.trigger)">
                <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" :d="triggerIconPath(clip.trigger)" />
                </svg>
                {{ triggerLabel(clip.trigger) }}
              </span>
              <span
                v-if="(clip.trigger === 'multikill' || clip.trigger === 'ace') && clip.killCount"
                class="rounded-full bg-black/70 px-2 py-1 text-[12px] font-black text-white shadow-lg backdrop-blur-sm border border-white/10"
              >{{ clip.trigger === 'ace' ? 'ACE' : `${clip.killCount}K` }}</span>
            </div>
            <div class="absolute bottom-2 left-2">
              <span class="rounded-full border border-white/15 bg-black/70 px-2 py-1 text-[12px] font-semibold text-white shadow-lg backdrop-blur-sm">{{ formatDuration(clip.durationSeconds) }}</span>
            </div>
            <!-- Score badge list view -->
            <div v-if="clip.overallScore" class="absolute right-2 top-2">
              <span class="h-6 w-6 flex items-center justify-center rounded-full text-[12px] font-black shadow-lg" :class="scoreColor(clip.overallScore)">{{ clip.overallScore }}</span>
            </div>
          </div>
          <div class="flex min-w-0 flex-1 flex-col justify-between gap-3">
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-white">{{ clip.title || defaultTitle(clip) }}</p><StorageIndicator :cloud="clip.uploadStatus === 'uploaded'" :local="!clip.id.startsWith('cloud:')" />
                  <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <span>{{ timeAgo(clip.savedAt) }}</span>
                    <span v-if="clip.map" class="text-gray-700">•</span>
                    <span v-if="clip.map">{{ clip.map }}</span>
                    <span v-if="clip.agent" class="text-gray-700">•</span>
                    <span v-if="clip.agent">{{ clip.agent }}</span>
                  </div>
                </div>
                <div v-if="clip.suggestion" class="rounded-full bg-orange-500/10 px-2 py-1 text-[12px] font-semibold text-orange-300">AI Tip</div>
              </div>
              <div v-if="clip.suggestion" class="rounded-xl border border-orange-500/15 bg-orange-500/10 p-3 text-xs leading-relaxed text-orange-200/85">{{ clip.suggestion }}</div>
              <div v-if="clip.coachingTags?.length" class="flex flex-wrap gap-1">
                <span
                  v-for="tag in clip.coachingTags.slice(0, 4)"
                  :key="tag"
                  class="rounded-full border border-red-500/15 bg-red-500/10 px-1.5 py-px text-[12px] font-semibold capitalize text-red-400/70"
                >{{ tag.replace(/_/g, ' ') }}</span>
              </div>
              <div v-else-if="clip.analysisStatus === 'queued' || clip.analysisStatus === 'processing'" class="flex items-center gap-1 text-xs text-gray-600">
                <span class="h-1 w-1 rounded-full bg-gray-600 animate-pulse" />
                Analysing...
              </div>
            </div>
            <div class="flex items-center justify-end gap-2" @click.stop>
              <!-- Favorite star (list) -->
              <button
                class="flex h-9 w-9 items-center justify-center rounded-xl border transition-colors"
                :class="clip.favorited ? 'border-yellow-400/30 bg-yellow-400/10 text-yellow-400' : 'border-white/[0.08] bg-white/[0.03] text-gray-500 hover:text-yellow-400 hover:border-yellow-400/30'"
                :title="clip.favorited ? 'Unfavourite' : 'Favourite'"
                @click="toggleFavorite(clip)"
              >
                <svg class="h-4 w-4" :fill="clip.favorited ? 'currentColor' : 'none'" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/>
                </svg>
              </button>
              <button
                v-if="clip.uploadStatus !== 'uploaded'"
                :disabled="!!uploadingClipId || !!analysingClipId"
                :title="uploadButtonTitle"
                class="flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors"
                :class="uploadingClipId === clip.id
                  ? 'cursor-wait border-red-500/20 bg-red-500/10 text-red-400/60'
                  : 'border-red-500/25 bg-red-500/15 text-red-400 hover:border-red-500/40 hover:bg-red-500/25'"
                @click="uploadClip(clip)"
              >
                <svg v-if="uploadingClipId !== clip.id" class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
                </svg>
                <svg v-else class="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                {{ uploadingClipId === clip.id ? 'Uploading…' : 'Upload' }}
              </button>
              <button
                v-else-if="canAnalyseClip(clip)"
                :disabled="!!uploadingClipId || !!analysingClipId"
                class="flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors"
                :class="analysingClipId === clip.id
                  ? 'cursor-wait border-orange-500/20 bg-orange-500/10 text-orange-400/60'
                  : 'border-orange-500/25 bg-orange-500/15 text-orange-400 hover:border-orange-500/40 hover:bg-orange-500/25'"
                @click="analyseClip(clip)"
              >
                <svg v-if="analysingClipId !== clip.id" class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
                </svg>
                <svg v-else class="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                {{ analysingClipId === clip.id ? 'Analysing…' : 'Analyse' }}
              </button>
              <template v-if="confirmDeleteId === clip.id">
                <button class="flex h-9 items-center rounded-xl bg-red-500 px-3 text-xs font-semibold text-white transition-colors hover:bg-red-400" @click="deleteClip(clip.id)">Confirm delete</button>
                <button class="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-gray-400 transition-colors hover:border-white/[0.14] hover:text-white" @click="confirmDeleteId = null">
                  <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
                  </svg>
                </button>
              </template>
              <button
                v-else
                class="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-gray-400 transition-colors hover:border-red-500/30 hover:bg-red-500/15 hover:text-red-300"
                @click="confirmDeleteId = clip.id"
              >
                <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7h6m-7 0a1 1 0 001-1h4a1 1 0 001 1m-7 0h8"/>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
        </template>
      </template>
    </div>
    </template>

    <template v-if="!uiV3">
    <div v-if="cloudReviewLoading || cloudReviewError" class="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded border border-white/20 bg-[#171b23] p-4 text-sm text-white" role="status">
      {{ cloudReviewLoading ? 'Opening cloud clip…' : cloudReviewError }}
      <button v-if="cloudReviewError" class="ml-3 underline" @click="openCloudClip">Retry</button>
    </div>
    <div v-if="pendingClipAnalysis" class="fixed inset-0 z-[80] flex items-center justify-center bg-black/80" role="dialog" aria-modal="true" aria-labelledby="clip-analysis-confirm-title">
      <section class="max-w-md rounded-lg border border-white/20 bg-[#171b23] p-6 text-white">
        <h2 id="clip-analysis-confirm-title" class="font-semibold">Analyse this clip?</h2>
        <p class="my-3 text-sm text-gray-300">Uses 1 AI clip review. {{ pendingClipAnalysis.limit === null ? 'No cap (admin).' : `You have ${pendingClipAnalysis.remaining} of ${pendingClipAnalysis.limit} remaining this month.` }} This does not use a full-match report.</p>
        <p class="mb-4 text-xs text-gray-400">Feedback covers what is visible in this clip. It is not a full-match assessment.</p>
        <button class="rounded bg-rose-600 px-4 py-2" @click="confirmClipAnalysis">Use 1 clip review</button>
        <button class="ml-3 px-3 py-2" @click="pendingClipAnalysis=null">Cancel</button>
      </section>
    </div>
    <!-- Video player modal -->
    <div
      v-if="playingClip"
      class="fixed inset-0 z-50 bg-black/95 backdrop-blur-sm flex flex-col"
      :class="{ 'cursor-none': cursorHidden }"
      @click.self="closePlayer"
      @mousemove="onPlayerMouseMove"
    >
      <!-- Modal header -->
      <div class="flex items-center justify-between px-4 py-3 flex-shrink-0 bg-white/[0.03] border-b border-white/[0.07]">
        <div class="flex-1 min-w-0 pr-3">
          <!-- Editable title -->
          <div v-if="editingTitle" class="flex items-center gap-1.5">
            <input
              ref="titleInputEl"
              v-model="titleInputValue"
              class="flex-1 min-w-0 bg-white/[0.06] border border-white/[0.15] rounded px-2 py-0.5 text-xs font-semibold text-white focus:outline-none focus:border-red-500/40 transition-colors"
              maxlength="80"
              @keydown.enter="saveTitleEdit"
              @keydown.escape="cancelTitleEdit"
              @blur="saveTitleEdit"
            />
            <button class="text-gray-600 hover:text-gray-400 transition-colors" @mousedown.prevent="cancelTitleEdit">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>
          <div v-else class="flex items-center gap-1.5 group/title">
            <p class="text-xs font-semibold text-white truncate">{{ uiV3 ? v3ClipTitle(playingClip) : (playingClip.title || defaultTitle(playingClip)) }}</p>
            <button
              class="opacity-0 group-hover/title:opacity-100 transition-opacity text-gray-600 hover:text-gray-300 flex-shrink-0"
              v-if="!cloudOnly"
            title="Rename clip"
              @click="startTitleEdit"
            >
              <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/>
              </svg>
            </button>
          </div>
          <p v-if="playingClip.trigger && uiV3" class="text-xs text-gray-600 mt-0.5">{{ clipMomentLabel(playingClip) }}</p>
          <p v-else-if="playingClip.trigger" class="text-xs text-gray-600 mt-0.5 capitalize">{{ playingClip.trigger }} clip · <span class="font-mono">{{ formatDuration(playingClip.durationSeconds) }}</span></p>
        </div>
        <div class="flex items-center gap-2 flex-shrink-0">
          <!-- Favourite toggle -->
          <button v-if="!cloudOnly"
            class="w-8 h-8 flex items-center justify-center rounded-lg transition-colors"
            :class="playingClip.favorited ? 'text-yellow-400 bg-yellow-400/10' : 'text-gray-600 hover:text-yellow-400 hover:bg-white/[0.07]'"
            :title="playingClip.favorited ? 'Unfavourite' : 'Favourite'"
            @click="toggleFavorite(playingClip)"
          >
            <svg class="w-4 h-4" :fill="playingClip.favorited ? 'currentColor' : 'none'" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/>
            </svg>
          </button>
          <!-- Copy file path -->
          <button
            class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 hover:text-white hover:bg-white/[0.07] transition-colors"
            v-if="!cloudOnly"
            title="Copy file path to clipboard"
            @click="copyClipPath(playingClip)"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
            </svg>
          </button>
          <!-- Reveal in file explorer -->
          <button v-if="!cloudOnly"
            class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 hover:text-white hover:bg-white/[0.07] transition-colors"
            title="Show in file explorer"
            @click="revealInExplorer(playingClip)"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/>
            </svg>
          </button>
          <button
            class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 hover:text-white hover:bg-white/[0.07] transition-colors"
            title="Fullscreen (F)"
            @click="videoEl?.requestFullscreen()"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V6a2 2 0 012-2h2M4 16v2a2 2 0 002 2h2m8-16h2a2 2 0 012 2v2m0 8v2a2 2 0 01-2 2h-2"/>
            </svg>
          </button>
          <button v-if="!cloudOnly"
            class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.10] text-gray-300 border border-white/[0.10] rounded-lg transition-colors"
            @click="openTrim(playingClip)"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.243-4.243 3 3 0 004.243 4.243z"/>
            </svg>
            Trim
          </button>
          <button
            v-if="playingClip.uploadStatus === 'uploaded' && canAnalyseClip(playingClip)"
            :disabled="!!uploadingClipId || !!analysingClipId"
            class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors"
            :class="analysingClipId === playingClip.id
              ? 'bg-orange-500/10 border-orange-500/20 text-orange-400/60 cursor-wait'
              : 'bg-orange-500/15 hover:bg-orange-500/25 text-orange-400 border-orange-500/25 hover:border-orange-500/40'"
            @click="analyseClip(playingClip)"
          >
            <svg v-if="analysingClipId !== playingClip.id" class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
            </svg>
            <svg v-else class="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
            </svg>
            {{ analysingClipId === playingClip.id ? 'Analysing…' : 'Analyse' }}
          </button>
          <button
            v-if="!cloudOnly && playingClip.uploadStatus === 'uploaded'"
            class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.10] text-gray-300 border border-white/[0.10] rounded-lg transition-colors disabled:opacity-50"
            :disabled="publishingClipId === playingClip.id"
            :title="playingClip.published ? 'Remove from the community feed' : 'Post to the community feed and Discord'"
            @click="togglePublishClip(playingClip)"
          >
            {{ publishingClipId === playingClip.id ? 'Saving…' : playingClip.published ? 'Unpublish' : 'Publish' }}
          </button>
          <button
            v-if="!cloudOnly && playingClip.uploadStatus === 'uploaded'"
            class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.10] text-gray-300 border border-white/[0.10] rounded-lg transition-colors"
            @click="shareClip(playingClip)"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"/>
            </svg>
            Share
          </button>
          <template v-else-if="!cloudOnly">
            <button
              :disabled="!!uploadingClipId || !!analysingClipId"
              :title="uploadButtonTitle"
              :class="[
                'flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors',
                uploadingClipId === playingClip.id
                  ? 'bg-red-500/10 border-red-500/20 text-red-400/60 cursor-wait'
                  : 'bg-red-500/15 hover:bg-red-500/25 text-red-400 border-red-500/25 hover:border-red-500/40'
              ]"
              @click="uploadClip(playingClip)"
            >
              <svg v-if="uploadingClipId !== playingClip.id" class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
              </svg>
              <svg v-else class="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              {{ uploadingClipId === playingClip.id ? 'Uploading…' : 'Upload' }}
            </button>
            <button
              :disabled="!!uploadingClipId || !!analysingClipId"
              :class="[
                'flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors',
                uploadingClipId === playingClip.id || analysingClipId === playingClip.id
                  ? 'bg-white/[0.04] border-white/[0.08] text-gray-500 cursor-wait'
                  : 'bg-white/[0.06] hover:bg-white/[0.10] text-gray-300 border-white/[0.10]'
              ]"
              @click="uploadAndAnalyseClip(playingClip)"
            >
              Upload &amp; analyse
            </button>
          </template>
          <button class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 hover:text-white hover:bg-white/[0.07] transition-colors" @click="closePlayer">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
            </svg>
          </button>
        </div>
      </div>
      <div v-if="cloudOnly" class="flex items-center justify-between gap-3 px-4 py-2 text-xs text-gray-400 bg-white/[0.03]">
        <span>Cloud clip · Editing requires a downloaded copy.</span>
        <button class="text-white underline" @click="downloadCloudClip">Download clip</button>
      </div>
      <p v-if="cloudOnly && ['queued', 'processing'].includes(playingClip.analysisStatus)" role="status" class="px-4 py-2 text-sm text-orange-300">AI coaching {{ playingClip.analysisStatus === 'queued' ? 'queued' : 'in progress' }}. Results will appear here.</p>
      <p v-else-if="playingClip.analysisStatus === 'failed'" role="status" class="px-4 py-2 text-sm text-gray-300" data-test="clip-review-failed">{{ CLIP_REVIEW_FAILED_MESSAGE }}</p>
      <video
        ref="videoEl"
        class="flex-1 w-full object-contain"
        controls
        autoplay
        :src="cloudOnly ? playingClip.path : toFileUrl(playingClip.path)"
        @error="cloudOnly && (cloudReviewError = 'Playback failed. Retry to renew access to this clip.')"
        @timeupdate="trackClipWatch"
      />
      <div class="flex items-center justify-center gap-4 px-4 py-1.5 bg-black/40 border-t border-white/[0.07] flex-shrink-0">
        <span class="text-[12px] text-gray-700">Space: Play/Pause</span>
        <span class="text-[12px] text-gray-700">← →: Skip 5s</span>
        <span class="text-[12px] text-gray-700">F: Fullscreen</span>
        <span class="text-[12px] text-gray-700">Esc: Close</span>
        <div class="flex-1" />
        <!-- Playback speed controls -->
        <div class="flex items-center gap-1">
          <span class="text-[12px] text-gray-700 mr-1">Speed:</span>
          <button v-for="spd in [0.5, 1, 2] as const" :key="spd"
            class="px-1.5 py-0.5 rounded text-[12px] font-semibold transition-colors"
            :class="playbackSpeed === spd ? 'bg-white/15 text-white' : 'text-gray-600 hover:text-gray-400'"
            @click="setPlaybackSpeed(spd)"
          >{{ spd }}x</button>
        </div>
      </div>
      <div v-if="playingClip.suggestion" class="px-4 py-3 bg-gradient-to-r from-orange-500/[0.08] to-transparent border-t border-orange-500/15 flex-shrink-0 flex items-start gap-2.5">
        <div class="w-5 h-5 rounded-full bg-orange-500/20 flex items-center justify-center flex-shrink-0 mt-px">
          <svg class="w-2.5 h-2.5 text-orange-400" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clip-rule="evenodd"/>
          </svg>
        </div>
        <div class="flex-1 min-w-0 space-y-1.5">
          <p v-if="playingClip.verdict" class="text-[12px] text-gray-400 italic leading-relaxed">{{ playingClip.verdict }}</p>
          <p class="text-xs text-orange-300/90 leading-relaxed"><span class="font-semibold text-orange-300">AI Coaching:</span> {{ playingClip.suggestion }}</p>
          <div v-if="playingClip.coachingTags?.length" class="flex flex-wrap gap-1 pt-0.5">
            <span
              v-for="tag in playingClip.coachingTags"
              :key="tag"
              class="text-[12px] font-semibold px-1.5 py-px rounded-full bg-red-500/10 text-red-400/70 border border-red-500/15 capitalize"
            >{{ tag.replace(/_/g, ' ') }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Trim modal -->
    <Transition name="modal-pop">
      <div
        v-if="trimModal.show"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-md"
        @click.self="trimModal.show = false"
      >
        <div class="relative w-[380px] bg-[#111116] border border-white/[0.10] rounded-2xl p-5 shadow-[0_24px_64px_rgba(0,0,0,0.8)]">
          <h3 class="text-sm font-bold text-white mb-1">Trim Clip</h3>
          <p class="text-xs text-gray-500 mb-4">Original duration: <span class="text-gray-400 font-mono">{{ formatDuration(trimModal.duration, true) }}</span> · New duration: <span class="text-red-400 font-mono">{{ formatDuration(trimModal.endSec - trimModal.startSec, true) }}</span></p>

          <!-- Trim range visual bar -->
          <div class="relative h-8 mb-4 bg-white/[0.04] rounded-lg overflow-hidden border border-white/[0.10]">
            <!-- Kept region highlight -->
            <div
              class="absolute top-0 bottom-0 bg-red-500/20 border-x border-red-500/40 transition-all"
              :style="{
                left: (trimModal.startSec / trimModal.duration * 100) + '%',
                width: ((trimModal.endSec - trimModal.startSec) / trimModal.duration * 100) + '%'
              }"
            />
            <!-- Start handle label -->
            <div
              class="absolute top-1 text-[12px] font-mono text-red-400 pointer-events-none"
              :style="{ left: 'calc(' + (trimModal.startSec / trimModal.duration * 100) + '% + 4px)' }"
            >{{ formatDuration(trimModal.startSec, true) }}</div>
            <!-- End handle label -->
            <div
              class="absolute top-1 text-[12px] font-mono text-red-400 pointer-events-none"
              :style="{ right: 'calc(' + ((1 - trimModal.endSec / trimModal.duration) * 100) + '% + 4px)' }"
            >{{ formatDuration(trimModal.endSec, true) }}</div>
          </div>

          <div class="space-y-3 mb-4">
            <!-- Start slider -->
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs text-gray-500">Start</label>
                <div class="flex items-center gap-1">
                  <button
                    class="w-5 h-5 rounded bg-white/[0.05] hover:bg-white/[0.10] text-gray-400 text-xs flex items-center justify-center transition-colors"
                    @click="trimModal.startSec = Math.round(Math.max(0, trimModal.startSec - 0.1) * 10) / 10"
                  >−</button>
                  <span class="text-xs font-mono text-white w-16 text-center">{{ formatDuration(trimModal.startSec, true) }}</span>
                  <button
                    class="w-5 h-5 rounded bg-white/[0.05] hover:bg-white/[0.10] text-gray-400 text-xs flex items-center justify-center transition-colors"
                    @click="trimModal.startSec = Math.round(Math.min(trimModal.endSec - 0.5, trimModal.startSec + 0.1) * 10) / 10"
                  >+</button>
                </div>
              </div>
              <input
                v-model.number="trimModal.startSec"
                type="range"
                :min="0"
                :max="trimModal.endSec - 0.5"
                step="0.1"
                class="w-full h-1 appearance-none bg-white/[0.08] rounded-full outline-none accent-red-500 cursor-pointer"
              />
            </div>
            <!-- End slider -->
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs text-gray-500">End</label>
                <div class="flex items-center gap-1">
                  <button
                    class="w-5 h-5 rounded bg-white/[0.05] hover:bg-white/[0.10] text-gray-400 text-xs flex items-center justify-center transition-colors"
                    @click="trimModal.endSec = Math.round(Math.max(trimModal.startSec + 0.5, trimModal.endSec - 0.1) * 10) / 10"
                  >−</button>
                  <span class="text-xs font-mono text-white w-16 text-center">{{ formatDuration(trimModal.endSec, true) }}</span>
                  <button
                    class="w-5 h-5 rounded bg-white/[0.05] hover:bg-white/[0.10] text-gray-400 text-xs flex items-center justify-center transition-colors"
                    @click="trimModal.endSec = Math.round(Math.min(trimModal.duration, trimModal.endSec + 0.1) * 10) / 10"
                  >+</button>
                </div>
              </div>
              <input
                v-model.number="trimModal.endSec"
                type="range"
                :min="trimModal.startSec + 0.5"
                :max="trimModal.duration"
                step="0.1"
                class="w-full h-1 appearance-none bg-white/[0.08] rounded-full outline-none accent-red-500 cursor-pointer"
              />
            </div>
            <p v-if="trimModal.error" class="text-xs text-red-400">{{ trimModal.error }}</p>
          </div>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              class="btn-ghost"
              @click="trimModal.show = false"
            >Cancel</button>
            <button
              type="button"
              :disabled="trimModal.loading"
              class="btn-primary"
              @click="confirmTrim"
            >{{ trimModal.loading ? 'Trimming…' : 'Trim Clip' }}</button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Upgrade modal -->
    <Transition name="modal-pop">
      <div
        v-if="upgradeModal.show"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-md"
        @click.self="upgradeModal.show = false"
      >
        <div class="relative w-[300px] bg-[#111116] border border-white/[0.10] rounded-2xl p-6 text-center shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden">
          <!-- Ambient glow -->
          <div class="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-24 bg-gradient-to-b from-red-500/20 to-transparent blur-2xl pointer-events-none" />
          <div class="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-red-500/40 to-transparent" />

          <div class="relative">
            <!-- Icon -->
            <div class="relative w-14 h-14 mx-auto mb-4">
              <div class="absolute inset-0 rounded-full bg-gradient-to-br from-red-500/30 to-orange-500/30 blur-xl" />
              <div class="relative w-14 h-14 rounded-full bg-gradient-to-br from-red-500 to-orange-500 flex items-center justify-center shadow-lg shadow-red-500/25">
                <svg class="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/>
                </svg>
              </div>
            </div>

            <h3 class="text-sm font-bold text-white mb-1.5">Check your allowance</h3>
            <p class="text-[12px] text-gray-500 mb-5 leading-relaxed">
              <template v-if="userTier === 'free'">{{ upgradeModal.message }}</template>
              <template v-else>You've used all your {{ userTier }} plan analyses for this month. Resets in {{ daysUntilReset() }} day{{ daysUntilReset() === 1 ? '' : 's' }}.</template>
            </p>

            <div class="flex flex-col items-stretch gap-2">
              <button
                v-if="userTier === 'free'"
                type="button"
                class="btn-primary w-full"
                @click="openUpgrade"
              >
                View Plans
              </button>
              <button
                type="button"
                class="btn-ghost w-full"
                @click="upgradeModal.show = false"
              >
                {{ userTier === 'free' ? 'Maybe later' : 'Dismiss' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
    </template>
    <template v-else>
      <Teleport to="body">
        <div v-if="cloudReviewLoading || cloudReviewError" class="ui-v3 uf-cl-toast" :class="cloudReviewError ? 'uf-cl-toast-bad' : ''" role="status">
          <span class="uf-t4">{{ cloudReviewLoading ? 'Opening cloud clip…' : cloudReviewError }}</span>
          <button v-if="cloudReviewError" type="button" class="uf-link" @click="openCloudClip">Retry</button>
        </div>
      </Teleport>

      <!-- Clip player -->
      <UfDialog
        :open="!!playingClip"
        :width="1120"
        :title="playingClip ? v3ClipTitle(playingClip) : ''"
        :kicker="playingClip?.trigger ? `${bestPlayIdSet.has(playingClip.id) ? `${BEST_PLAY_LABEL} · ` : ''}${playingClip.trigger} clip · ${formatDuration(playingClip.durationSeconds)}` : 'Clip'"
        :persistent="editingTitle || trimModal.show || !!pendingClipAnalysis || upgradeModal.show"
        @close="closePlayer"
      >
        <template v-if="playingClip">
          <div v-if="editingTitle" class="uf-cl-rename">
            <input
              ref="titleInputEl"
              v-model="titleInputValue"
              class="uf-cl-input uf-t3"
              maxlength="80"
              aria-label="Clip name"
              @keydown.enter="saveTitleEdit"
              @keydown.escape="cancelTitleEdit"
              @blur="saveTitleEdit"
            />
            <button type="button" class="uf-link" @mousedown.prevent="cancelTitleEdit">Cancel</button>
          </div>
          <div v-if="!cloudOnly" class="uf-cl-tools">
            <button type="button" class="uf-link" :class="playingClip.favorited ? 'uf-cl-fav' : ''" :aria-pressed="!!playingClip.favorited" @click="toggleFavorite(playingClip)">{{ playingClip.favorited ? '★ Favourite' : '☆ Favourite' }}</button>
            <button v-if="!editingTitle" type="button" class="uf-link" @click="startTitleEdit">Rename</button>
            <button type="button" class="uf-link" @click="copyClipPath(playingClip)">Copy file path</button>
            <button type="button" class="uf-link" @click="revealInExplorer(playingClip)">Show in folder</button>
            <button v-if="playingClip.coverPath" type="button" class="uf-link" title="Vertical 1080x1920 image for TikTok, Reels and Shorts" data-test="clip-save-cover" @click="saveCover(playingClip)">Save cover</button>
            <button type="button" class="uf-link" title="Save a copy of the video file" data-test="clip-save-file" @click="saveClipFile(playingClip)">Save file</button>
            <button type="button" class="uf-link" title="1080x1920 video for TikTok, Shorts and Reels: the whole play over a blurred background. Copies a caption too." data-test="clip-export-vertical" :disabled="!!verticalExportId" @click="exportVertical(playingClip, 'blur')">{{ verticalExportId === playingClip.id ? 'Making vertical…' : 'Save vertical' }}</button>
            <button type="button" class="uf-link" title="1080x1920 video zoomed into the centre of the screen (the sides are cut off)" data-test="clip-export-vertical-zoom" :disabled="!!verticalExportId" @click="exportVertical(playingClip, 'crop')">Vertical, zoomed</button>
            <span class="uf-link uf-cl-drag" draggable="true" title="Drag the video into Discord, a browser upload or a folder" data-test="clip-drag-out" @dragstart.prevent="startClipDrag(playingClip.id)">Drag out</span>
            <button type="button" class="uf-link" @click="videoEl?.requestFullscreen()">Fullscreen</button>
          </div>
          <div v-if="hasFullMatch || clipMatchLink(playingClip, matchRows)" class="uf-cl-tools">
            <button v-if="clipMatchLink(playingClip, matchRows)" type="button" class="uf-link" data-test="clip-open-match" title="The match this clip comes from" @click="openClipMatch(playingClip)">{{ clipMatchLink(playingClip, matchRows)?.label }} →</button>
            <button v-if="hasFullMatch" type="button" class="uf-link" data-test="clip-full-match" @click="watchFullMatch(playingClip)">{{ FULL_MATCH_LABEL }}</button>
          </div>
          <div v-if="!cloudOnly && shareLinkFor(playingClip)" class="uf-cl-tools" data-test="clip-share-row">
            <span class="uf-t4">Share link ready</span>
            <button type="button" class="uf-link" data-test="clip-copy-link" @click="copyShareLink(playingClip)">Copy link</button>
            <button v-for="t in CLIP_SHARE_TARGETS" :key="t.target" type="button" class="uf-link" :data-test="`clip-share-${t.target}`" @click="openShareIntent(playingClip, t.target)">{{ t.label }}</button>
          </div>
          <div v-if="cloudOnly" class="uf-cl-tools">
            <span class="uf-t4">Cloud clip · Editing needs a downloaded copy.</span>
            <button type="button" class="uf-link" @click="downloadCloudClip">Download clip</button>
            <button type="button" class="uf-link" @click="videoEl?.requestFullscreen()">Fullscreen</button>
          </div>
          <p v-if="cloudOnly && ['queued', 'processing'].includes(playingClip.analysisStatus)" role="status" class="uf-t4 uf-cl-status"><span class="uf-cl-dot uf-live" />AI coaching {{ playingClip.analysisStatus === 'queued' ? 'queued' : 'in progress' }}. Results will appear here.</p>
          <p v-else-if="playingClip.analysisStatus === 'failed'" role="status" class="uf-t4 uf-cl-status" data-test="clip-review-failed">{{ CLIP_REVIEW_FAILED_MESSAGE }}</p>
          <div class="uf-cl-stage" :style="cursorHidden ? { cursor: 'none' } : undefined" @mousemove="onPlayerMouseMove">
            <video
              ref="videoEl"
              class="uf-cl-video"
              controls
              autoplay
              :src="cloudOnly ? playingClip.path : toFileUrl(playingClip.path)"
              @error="cloudOnly && (cloudReviewError = 'Playback failed. Retry to renew access to this clip.')"
              @timeupdate="trackClipWatch"
            />
          </div>
          <div class="uf-cl-keys">
            <span class="uf-t4">Space play/pause · ← → skip 5s · F fullscreen · Esc close</span>
            <span style="flex: 1" />
            <span class="uf-label">Speed</span>
            <button
              v-for="spd in [0.5, 1, 2] as const"
              :key="spd"
              type="button"
              class="uf-cl-speed"
              :class="playbackSpeed === spd ? 'is-on' : ''"
              :aria-pressed="playbackSpeed === spd"
              @click="setPlaybackSpeed(spd)"
            >{{ spd }}x</button>
          </div>
          <section v-if="playingClip.suggestion" class="uf-cl-coach">
            <span class="uf-label">AI coaching</span>
            <p class="uf-t3" style="margin: 0">{{ playingClip.suggestion }}</p>
            <p v-if="playingClip.verdict" class="uf-t2" style="margin: 0">{{ playingClip.verdict }}</p>
            <p v-if="playingClip.coachingTags?.length" class="uf-t4" style="margin: 0; text-transform: capitalize">{{ playingClip.coachingTags.map(t => t.replace(/_/g, ' ')).join(' · ') }}</p>
          </section>
        </template>
        <template v-if="playingClip" #actions>
          <UfButton v-if="!cloudOnly" icon="clip" @click="openTrim(playingClip)">Trim</UfButton>
          <UfButton
            v-if="!cloudOnly && playingClip.uploadStatus === 'uploaded'"
            :disabled="publishingClipId === playingClip.id"
            :title="playingClip.published ? 'Remove from the community feed' : 'Post to the community feed and Discord'"
            @click="togglePublishClip(playingClip)"
          >{{ publishingClipId === playingClip.id ? 'Saving…' : playingClip.published ? 'Unpublish' : 'Publish' }}</UfButton>
          <UfButton
            v-if="!cloudOnly"
            icon="share"
            data-test="clip-share"
            :disabled="!!sharingClipId || !!uploadingClipId || !!analysingClipId"
            :title="playingClip.uploadStatus === 'uploaded' ? 'Copy a link anyone can watch' : 'Uploads the clip, then copies a link anyone can watch'"
            @click="shareClipNow(playingClip)"
          >{{ sharingClipId === playingClip.id ? (uploadingClipId === playingClip.id ? 'Uploading…' : 'Getting link…') : 'Share' }}</UfButton>
          <template v-if="!cloudOnly && playingClip.uploadStatus !== 'uploaded'">
            <UfButton
              variant="primary"
              :disabled="!!uploadingClipId || !!analysingClipId"
              :title="uploadButtonTitle"
              @click="uploadClip(playingClip)"
            >{{ uploadingClipId === playingClip.id ? 'Uploading…' : 'Upload' }}</UfButton>
            <UfButton :disabled="!!uploadingClipId || !!analysingClipId" @click="uploadAndAnalyseClip(playingClip)">Upload &amp; analyse</UfButton>
          </template>
          <UfButton
            v-if="playingClip.uploadStatus === 'uploaded' && canAnalyseClip(playingClip)"
            variant="primary"
            icon="analyse"
            :disabled="!!uploadingClipId || !!analysingClipId"
            @click="analyseClip(playingClip)"
          >{{ analysingClipId === playingClip.id ? 'Analysing…' : 'Analyse' }}</UfButton>
        </template>
      </UfDialog>

      <!-- A clip's full recording, from where the clip starts -->
      <MomentPlayerV3 :moment="fullMatch?.moment ?? null" :found="fullMatch?.footage" @close="fullMatch = null" />

      <!-- Analysis confirm -->
      <UfDialog :open="!!pendingClipAnalysis" kicker="AI clip review" title="Analyse this clip?" :width="480" @close="pendingClipAnalysis = null">
        <template v-if="pendingClipAnalysis">
          <p class="uf-t2" style="margin: 0">Uses 1 AI clip review. {{ pendingClipAnalysis.limit === null ? 'No cap (admin).' : `You have ${pendingClipAnalysis.remaining} of ${pendingClipAnalysis.limit} remaining this month.` }} This does not use a full-match report.</p>
          <p class="uf-t4" style="margin: 0">Feedback covers what is visible in this clip. It is not a full-match assessment.</p>
        </template>
        <template #actions>
          <UfButton @click="pendingClipAnalysis = null">Cancel</UfButton>
          <UfButton variant="primary" @click="confirmClipAnalysis">Use 1 clip review</UfButton>
        </template>
      </UfDialog>

      <!-- Trim -->
      <UfDialog :open="trimModal.show" kicker="Clip" title="Trim clip" :width="460" @close="trimModal.show = false">
        <p class="uf-t2" style="margin: 0">Original <span class="uf-num uf-cl-strong">{{ formatDuration(trimModal.duration, true) }}</span> · New <span class="uf-num uf-cl-strong">{{ formatDuration(trimModal.endSec - trimModal.startSec, true) }}</span></p>
        <div class="uf-cl-range" aria-hidden="true">
          <div
            class="uf-cl-kept"
            :style="{
              left: (trimModal.startSec / trimModal.duration * 100) + '%',
              width: ((trimModal.endSec - trimModal.startSec) / trimModal.duration * 100) + '%'
            }"
          />
        </div>
        <div class="uf-cl-trim-row">
          <span class="uf-label">Start</span>
          <span style="flex: 1" />
          <button type="button" class="uf-cl-step" aria-label="Start earlier by 0.1 seconds" @click="trimModal.startSec = Math.round(Math.max(0, trimModal.startSec - 0.1) * 10) / 10">−</button>
          <span class="uf-t3 uf-num uf-cl-time">{{ formatDuration(trimModal.startSec, true) }}</span>
          <button type="button" class="uf-cl-step" aria-label="Start later by 0.1 seconds" @click="trimModal.startSec = Math.round(Math.min(trimModal.endSec - 0.5, trimModal.startSec + 0.1) * 10) / 10">+</button>
        </div>
        <input v-model.number="trimModal.startSec" type="range" :min="0" :max="trimModal.endSec - 0.5" step="0.1" class="uf-cl-slider" aria-label="Trim start" />
        <div class="uf-cl-trim-row">
          <span class="uf-label">End</span>
          <span style="flex: 1" />
          <button type="button" class="uf-cl-step" aria-label="End earlier by 0.1 seconds" @click="trimModal.endSec = Math.round(Math.max(trimModal.startSec + 0.5, trimModal.endSec - 0.1) * 10) / 10">−</button>
          <span class="uf-t3 uf-num uf-cl-time">{{ formatDuration(trimModal.endSec, true) }}</span>
          <button type="button" class="uf-cl-step" aria-label="End later by 0.1 seconds" @click="trimModal.endSec = Math.round(Math.min(trimModal.duration, trimModal.endSec + 0.1) * 10) / 10">+</button>
        </div>
        <input v-model.number="trimModal.endSec" type="range" :min="trimModal.startSec + 0.5" :max="trimModal.duration" step="0.1" class="uf-cl-slider" aria-label="Trim end" />
        <p v-if="trimModal.error" role="alert" class="uf-t4 uf-cl-error" style="margin: 0">{{ trimModal.error }}</p>
        <template #actions>
          <UfButton @click="trimModal.show = false">Cancel</UfButton>
          <UfButton variant="primary" :disabled="trimModal.loading" @click="confirmTrim">{{ trimModal.loading ? 'Trimming…' : 'Trim clip' }}</UfButton>
        </template>
      </UfDialog>

      <!-- Allowance -->
      <UfDialog :open="upgradeModal.show" kicker="AI clip reviews" title="Check your allowance" :width="440" @close="upgradeModal.show = false">
        <p class="uf-t2" style="margin: 0">
          <template v-if="userTier === 'free'">{{ upgradeModal.message }}</template>
          <template v-else>You've used all your {{ userTier }} plan analyses for this month. Resets in {{ daysUntilReset() }} day{{ daysUntilReset() === 1 ? '' : 's' }}.</template>
        </p>
        <template #actions>
          <UfButton @click="upgradeModal.show = false">{{ userTier === 'free' ? 'Maybe later' : 'Dismiss' }}</UfButton>
          <UfButton v-if="userTier === 'free'" variant="primary" @click="openUpgrade">View plans</UfButton>
        </template>
      </UfDialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { useLifetime } from '../composables/useLifetime'
import { openUpgrade as startUpgrade } from '../lib/upgrade'
import StorageIndicator from '../components/shared/StorageIndicator.vue'
import LibraryPageHeader from '../components/shared/LibraryPageHeader.vue'
import CloudUsageNotice from '../components/shared/CloudUsageNotice.vue'
import MatchesTabsV3 from '../components/v3/matches/MatchesTabsV3.vue'
import { storageSummary } from '../components/v3/matches/match-row'
import { useAccountUsage } from '../composables/useAccountUsage'
import { cloudBytes, validCloudPage } from '../lib/cloud-storage'
import ClipTileV3 from '../components/v3/matches/ClipTileV3.vue'
import { uiV3 } from '../lib/ui-v3'
import UfTabs from '../components/v3/UfTabs.vue'
import UfButton from '../components/v3/UfButton.vue'
import EmptyArt from '../components/v3/empty/EmptyArt.vue'
import UfDialog from '../components/v3/UfDialog.vue'
import { PlaybackActivityMeter } from '../lib/playback-activity'
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ClipRecord, PendingRecording } from '../env.d'
import { loadSaveClipHotkey } from '../lib/hotkeys'
import { usePrimaryGame } from '../composables/usePrimaryGame'
import { useGameTheme } from '../composables/useGameTheme'
import { primaryGameLabel } from '../lib/games'
import { readCache, writeCache } from '../lib/stale-cache'
import UfSkeleton from '../components/v3/UfSkeleton.vue'
import { hasProAccess as proAccessForUser } from '../lib/subscription'
import { formatAnalysisFailureMessage } from '../lib/analysis-failure-messages'
import { CLIP_REVIEW_FAILED_MESSAGE, clipReviewPrecheck } from '../lib/clip-review-errors'
import { smartClipTitle } from '../lib/ideas/smart-clip-title'
import { clipsBulkDeleteMessage } from '../lib/delete-copy'
import { clipMomentLabel } from '../lib/clip-priority'
import MomentPlayerV3 from '../components/v3/matchpage/MomentPlayerV3.vue'
import type { MomentFootage } from '../../electron/main/match-moment'
import { FULL_MATCH_LABEL, clipFullMatch, clipMoment, type WatchMoment } from '../lib/watch-moment'
import { clipFilterFromQuery, clipInMatch, clipMatchLink, type MatchRef } from '../lib/this-match'
import { singleFlight } from '../lib/single-flight'
import { BEST_PLAY_LABEL, bestPlayIds } from '../lib/clip-best-play'
import { CLIP_SHARE_TARGETS, clipShareText, clipVerticalCaption, type ClipShareTarget } from '../lib/clip-share-intents'
import { copyText } from '../lib/copy-text'
import UfIcon from '../components/v3/UfIcon.vue'
import {
  buildClipMatchGroups,
  formatMatchGroupLabel,
  formatTriggerBreakdown,
  type ClipMatchGroup,
} from '../lib/clip-match-groups'

const route = useRoute()
const router = useRouter()
const { primaryGame, isValorant } = usePrimaryGame()
const { theme } = useGameTheme()
const showAllGames = ref(false)
const clips = ref<ClipRecord[]>([])
/** v3 header: one quiet line (clips on this PC + account-wide cloud storage). */
const { usage: accountUsage } = useAccountUsage()
const v3CountLine = computed(() => {
  const cloud = accountUsage.value?.cloud_storage
  const scope = showAllGames.value ? '' : `${theme.value.shortName} `
  return storageSummary({
    count: clips.value.length,
    noun: [`${scope}clip on this PC`, `${scope}clips on this PC`],
    cloudUsed: cloud ? cloudBytes(cloud.used_bytes) : null,
    cloudCapacity: cloud?.capacity_bytes != null ? cloudBytes(cloud.capacity_bytes) : null,
    full: cloud?.remaining_bytes === 0,
  })
})
/** v3 empty state: clips saved to the cloud from any device (read-only count, one page request). */
const cloudClipCount = ref(0)
async function loadCloudClipCount() {
  if (!uiV3.value) return
  try {
    const result = await window.api.cloudStorage.list({ kind: 'clip', game: 'all', sort: 'newest', page: 1 })
    if (result.ok && validCloudPage(result.data)) cloudClipCount.value = result.data.total
  } catch { /* the cloud link just stays hidden */ }
}
const clipsLoading = ref(true)
const clipsLoadError = ref('')
let clipsLoadRequest = 0
const thumbnails = ref<Record<string, string>>({})
const activeFilter = ref<string>('all')
const sessionAgentFilter = ref<string | null>(null)
const sessionMatchFilter = ref<MatchRef | null>(null)
const cloudReviewError = ref('')
const cloudReviewLoading = ref(false)
const pendingClipAnalysis = ref<{ clip: ClipRecord; remaining: number | null; limit: number | null } | null>(null)
let cloudGeneration = 0
let cloudPoll: ReturnType<typeof setTimeout> | undefined
const cloudOnly = computed(() => playingClip.value?.id.startsWith('cloud:') === true)
async function openCloudClip() {
  const id = Number(route.query.cloudClip)
  if (!Number.isSafeInteger(id) || id < 1) { if (cloudOnly.value) closePlayer(); return }
  const generation = ++cloudGeneration
  cloudReviewLoading.value = true; cloudReviewError.value = ''
  try {
    const result = await window.api.cloudClip.review(id)
    if (generation !== cloudGeneration) return
    if (!result.ok) { cloudReviewError.value = result.error; return }
    openPlayer(result.data.clip)
    scheduleCloudPoll(result.data.clip)
  } catch { if (generation === cloudGeneration) cloudReviewError.value = 'Could not load cloud clip. Please retry.' }
  finally { if (generation === cloudGeneration) cloudReviewLoading.value = false }
}
async function downloadCloudClip() {
  const id = playingClip.value?.apiClipId
  if (!id || !cloudOnly.value) return
  try {
    const result = await window.api.cloudStorage.download({ kind: 'clip', id: String(id) })
    showToastMsg(result.ok ? 'Download started' : result.error, result.ok ? 'success' : 'error')
  } catch { showToastMsg('Download could not start. Please retry.', 'error') }
}
function scheduleCloudPoll(clip: ClipRecord) {
  clearTimeout(cloudPoll)
  if (!clip.id.startsWith('cloud:') || !['queued','processing'].includes(clip.analysisStatus)) return
  const generation = cloudGeneration
  cloudPoll = setTimeout(async () => {
    if (generation !== cloudGeneration || playingClip.value?.id !== clip.id) return
    try {
      const result = await window.api.cloudClip.review(clip.apiClipId!)
      if (generation !== cloudGeneration || playingClip.value?.id !== clip.id) return
      if (!result.ok) { cloudReviewError.value = result.error; return }
      const { path: _path, ...patch } = result.data.clip
      syncClipInState(clip.id, patch)
      if (patch.analysisStatus === 'failed') cloudReviewError.value = CLIP_REVIEW_FAILED_MESSAGE
      scheduleCloudPoll(result.data.clip)
    } catch { if (generation === cloudGeneration) cloudReviewError.value = 'Coaching status could not be refreshed. Reopen the clip to retry.' }
  }, 4000)
}
const cloudSessionCleanup = ['session:user-changed','auth:session-expired'].map(event => window.api.on(event, () => {
  cloudGeneration++; clearTimeout(cloudPoll); pendingClipAnalysis.value = null; closePlayer(); cloudReviewError.value = ''
}))
watch(() => route.query.cloudClip, () => { void openCloudClip() })
watch(() => route.query.clip, (id) => { if (id) void openClipFromRoute() })
const playingClip = ref<ClipRecord | null>(null)
const activityMeter = new PlaybackActivityMeter()
function trackClipWatch(event: Event) {
  const video = event.target as HTMLVideoElement
  const clip = playingClip.value
  if (!clip) return
  if (activityMeter.sample({
    key: `${new Date().toISOString().slice(0, 10)}|${clip.id}`,
    wallMs: performance.now(), mediaSeconds: video.currentTime,
    playing: !video.paused && !video.ended && video.readyState >= 3,
    visible: document.visibilityState === 'visible' && document.hasFocus(), seeking: video.seeking,
  })) {
    void window.api.productActivity.watched('clip_watched', clip.game ?? 'unknown').catch(() => {})
  }
}
const videoEl = ref<HTMLVideoElement | null>(null)
const upgradeModal = ref({ show: false, message: '' })
const userTier = ref<string>('free')
const appUser = ref<{ tier?: string; is_admin?: boolean } | null>(null)
const hasProAccess = computed(() => proAccessForUser(appUser.value))
const subscriptionEndsAt = ref<string | null>(null)
const uploadButtonTitle = computed(() =>
  hasProAccess.value
    ? 'Upload clip to cloud in full resolution'
    : 'Upload clip to cloud at 720p — upgrade for HD',
)

function daysUntilReset(): number {
  if (subscriptionEndsAt.value) {
    const end = new Date(subscriptionEndsAt.value)
    return Math.max(1, Math.ceil((end.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
  }
  const now = new Date()
  const firstOfNext = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  return Math.ceil((firstOfNext.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
}
const uploadingClipId = ref<string | null>(null)
const analysingClipId = ref<string | null>(null)
const uploadError = ref<string | null>(null)
const trimModal = ref({ show: false, clipId: '', startSec: 0, endSec: 10, duration: 10, loading: false, error: null as string | null })

// Title editing state
const editingTitle = ref(false)
const titleInputValue = ref('')
const titleInputEl = ref<HTMLInputElement | null>(null)

const showToast = ref(false)
const toastMessage = ref('')
const toastType = ref<'success' | 'error'>('success')
const TOAST_DURATION = 3500
let toastTimer: ReturnType<typeof setTimeout> | null = null
const confirmDeleteId = ref<string | null>(null)
const confirmBulkDelete = ref(false)
const saveClipHotkey = ref('F9')
/** OBS not connected: the empty state offers recording setup instead of the F9 hint. */
const recordingOff = ref(false)

/** Convert a local filesystem path to a valid file:// URL.
 *  encodeURI preserves : and / so Windows drive letters and path separators
 *  are kept intact, while spaces and other special chars are percent-encoded. */
function toFileUrl(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  return normalized.startsWith('/')
    ? encodeURI(`file://${normalized}`)    // macOS/Linux: /path → file:///path
    : encodeURI(`file:///${normalized}`)   // Windows:   C:/path → file:///C:/path
}

function showToastMsg(msg: string, type: 'success' | 'error' = 'success') {
  toastMessage.value = msg
  toastType.value = type
  showToast.value = true
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { showToast.value = false }, TOAST_DURATION)
}

const filters = computed(() => {
  const base = [
    { label: 'All', value: 'all' },
    { label: 'Favourites', value: 'favorites' },
    { label: 'Bookmarks', value: 'hotkey' },
  ]
  if (isValorant.value) {
    base.push(
      { label: 'Manual', value: 'manual' },
      { label: 'Kills', value: 'kill' },
      { label: 'Multi', value: 'multikill' },
      { label: 'Clutch', value: 'clutch' },
      { label: 'Aces', value: 'ace' },
    )
  }
  return base
})

const emptyStateHint = computed(() => {
  if (showAllGames.value) {
    return `Press ${saveClipHotkey.value} during a match to bookmark a moment — clips are saved when the match ends.`
  }
  return `No ${primaryGameLabel(primaryGame.value)} clips yet. Press ${saveClipHotkey.value} during a match to bookmark a moment, then review highlights here after the game.`
})

const filterActiveClass = computed(() => `${theme.value.accentBorder} ${theme.value.accentBg} ${theme.value.accentText}`)

const sortOptions = [
  { label: 'Newest first', value: 'newest' },
  { label: 'Oldest first', value: 'oldest' },
  { label: 'Longest duration', value: 'duration' }
] as const

const sortOrder = ref<(typeof sortOptions)[number]['value']>('newest')
const viewMode = ref<'grid' | 'list'>('grid')
const groupMode = ref<'match' | 'date'>('match')

// UI v3 filter rows (UfTabs) — same state as the old chips.
const v3FilterItems = computed(() => filters.value.map(f => ({ key: f.value, label: f.label })))
const v3GroupItems = [{ key: 'match', label: 'By match' }, { key: 'date', label: 'By date' }]
const v3SortItems = sortOptions.map(o => ({ key: o.value, label: o.label }))
function setGroupMode(key: string) {
  if (key === 'match' || key === 'date') groupMode.value = key
}
function setSortOrder(key: string) {
  const match = sortOptions.find(o => o.value === key)
  if (match) sortOrder.value = match.value
}
const collapsedMatchKeys = ref<Set<string>>(new Set())
const confirmMatchDeleteKey = ref<string | null>(null)
const confirmKeepHighlightsKey = ref<string | null>(null)

const filteredClips = computed(() => {
  let list = clips.value
  const match = sessionMatchFilter.value
  if (match) {
    list = list.filter(c => clipInMatch(c, match))
  } else if (sessionAgentFilter.value) {
    list = list.filter(c => c.agent === sessionAgentFilter.value)
  }
  if (activeFilter.value === 'all') return list
  if (activeFilter.value === 'favorites') return list.filter(c => c.favorited)
  return list.filter(c => c.trigger === activeFilter.value)
})

const displayedClips = computed(() => {
  return filteredClips.value.slice().sort((a, b) => {
    if (sortOrder.value === 'oldest') return a.savedAt - b.savedAt
    if (sortOrder.value === 'duration') return b.durationSeconds - a.durationSeconds
    return b.savedAt - a.savedAt
  })
})

const hasSessionFilter = computed(() =>
  Boolean(sessionMatchFilter.value || sessionAgentFilter.value),
)

function clearSessionFilter() {
  sessionMatchFilter.value = null
  sessionAgentFilter.value = null
  void router.replace({ path: route.path, query: {} })
}

const matchGroups = computed((): ClipMatchGroup[] => buildClipMatchGroups(displayedClips.value))

watch(matchGroups, (groups) => {
  if (groupMode.value !== 'match') return
  const next = new Set<string>()
  groups.slice(1).forEach(g => next.add(g.key))
  collapsedMatchKeys.value = next
}, { immediate: true })

interface LibrarySection {
  key: string
  label: string
  sublabel: string
  clips: ClipRecord[]
  topMoments: ClipRecord[]
  matchKey: string | null
}

const librarySections = computed((): LibrarySection[] => {
  if (groupMode.value === 'date') {
    return groupedClips.value.map(g => ({
      key: `date:${g.label}`,
      label: g.label,
      sublabel: '',
      clips: g.clips,
      topMoments: [],
      matchKey: null,
    }))
  }
  return matchGroups.value.map(g => ({
    key: g.key,
    label: formatMatchGroupLabel(g),
    sublabel: formatTriggerBreakdown(g.triggerCounts),
    clips: g.clips,
    topMoments: g.topMoments,
    matchKey: g.key,
  }))
})

function toggleMatchSection(key: string) {
  const next = new Set(collapsedMatchKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedMatchKeys.value = next
}

function isMatchExpanded(key: string): boolean {
  return !collapsedMatchKeys.value.has(key)
}

function expandAllMatches() {
  collapsedMatchKeys.value = new Set()
}

function collapseAllMatches() {
  collapsedMatchKeys.value = new Set(matchGroups.value.map(g => g.key))
}

function matchGroupForKey(key: string): ClipMatchGroup | null {
  return matchGroups.value.find(g => g.key === key) ?? null
}

function selectRoutineKillsInMatch(group: ClipMatchGroup) {
  bulkMode.value = true
  const kills = group.clips.filter(c => c.trigger === 'kill').map(c => c.id)
  selectedIds.value = new Set(kills)
}

async function keepHighlightsInMatch(group: ClipMatchGroup) {
  const topIds = group.topMoments.map(c => c.id)
  await window.api.clips.bulkFavorite(topIds, true)
  for (const id of topIds) {
    const idx = clips.value.findIndex(c => c.id === id)
    if (idx !== -1) clips.value[idx] = { ...clips.value[idx], favorited: true }
  }
  const routineKillIds = group.clips
    .filter(c => c.trigger === 'kill' && !topIds.includes(c.id))
    .map(c => c.id)
  if (routineKillIds.length === 0) {
    showToastMsg(`Starred ${topIds.length} highlight${topIds.length !== 1 ? 's' : ''}`, 'success')
    confirmKeepHighlightsKey.value = null
    return
  }
  confirmKeepHighlightsKey.value = group.key
}

async function confirmKeepHighlightsDelete(group: ClipMatchGroup) {
  const topIds = new Set(group.topMoments.map(c => c.id))
  const toDelete = group.clips.filter(c => c.trigger === 'kill' && !topIds.has(c.id)).map(c => c.id)
  if (toDelete.length > 0) await deleteClipIds(toDelete)
  confirmKeepHighlightsKey.value = null
  showToastMsg(`Kept highlights, removed ${toDelete.length} routine kill${toDelete.length !== 1 ? 's' : ''}`, 'success')
}

async function deleteMatchClips(group: ClipMatchGroup) {
  const ids = group.clips.map(c => c.id)
  await deleteClipIds(ids)
  confirmMatchDeleteKey.value = null
  showToastMsg(`Deleted ${ids.length} clip${ids.length !== 1 ? 's' : ''} from match`, 'success')
}

async function deleteClipIds(ids: string[]) {
  const result = await window.api.clips.deleteMany(ids)
  if (!result.ok) {
    for (const id of ids) {
      await window.api.clips.delete(id)
    }
  }
  const idSet = new Set(ids)
  clips.value = clips.value.filter(c => !idSet.has(c.id))
  for (const id of ids) delete thumbnails.value[id]
  selectedIds.value = new Set()
  bulkMode.value = false
  confirmBulkDelete.value = false
}

const life = useLifetime()

onMounted(async () => {
  const agentQ = typeof route.query.agent === 'string' ? route.query.agent : null
  const match = clipFilterFromQuery(route.query)
  if (match) {
    sessionMatchFilter.value = match
    // The match may be from another game than the one selected.
    if (match.game && match.game !== primaryGame.value) showAllGames.value = true
  }
  else if (agentQ) sessionAgentFilter.value = agentQ

  void loadMatchRows()
  saveClipHotkey.value = await loadSaveClipHotkey()
  void window.api.obs.getStatus().then((st) => { recordingOff.value = st.connected === false }).catch(() => {})
  void loadCloudClipCount()
  await loadClips()
  if (route.query.cloudClip) await openCloudClip()
  await openClipFromRoute()
  window.api.app.getStatus().then(s => {
    if (s.user?.tier) userTier.value = s.user.tier
    appUser.value = s.user ?? null
  }).catch(() => {})
  window.api.profile.get().then(p => { subscriptionEndsAt.value = p?.user?.analysis_stats?.subscription_ends_at ?? null }).catch(() => {})
  // Registered after awaits: tie them to this view so a mid-load unmount can't leak them (useLifetime).
  life.own(window.api.on('obs:status', (st: unknown) => {
    const connected = (st as { connected?: unknown } | null)?.connected
    if (typeof connected === 'boolean') recordingOff.value = !connected
  }))
  life.own(window.api.on('clips:new', async (_ids: unknown) => {
    // clips:new sends an array of newly extracted clip IDs — reload everything
    await loadClips()
  }))
  life.own(window.api.on('clips:updated', async () => {
    if (!cloudOnly.value) closePlayer()
    trimModal.value = { show: false, clipId: '', startSec: 0, endSec: 10, duration: 10, loading: false, error: null }
    await loadClips()
  }))
  if (!life.ended) {
    window.addEventListener('keydown', handleKeyDown)
    life.own(() => window.removeEventListener('keydown', handleKeyDown))
  }
  // A watch created after an await is not owned by the component: stop it explicitly.
  life.own(watch(primaryGame, () => {
    showAllGames.value = false
    activeFilter.value = 'all'
    void loadClips()
  }))
  life.own(window.api.on('settings:changed', (...args: unknown[]) => {
    const s = args[0] as { primaryGame?: string } | undefined
    if (s?.primaryGame) {
      showAllGames.value = false
      void loadClips()
    }
  }))
})

onUnmounted(() => {
  cloudGeneration++; clearTimeout(cloudPoll); cloudSessionCleanup.forEach(fn => fn())
})

function handleKeyDown(e: KeyboardEvent) {
  if (pendingClipAnalysis.value) { if (e.key === 'Escape') pendingClipAnalysis.value = null; return }
  if (!playingClip.value) return
  if (trimModal.value.show) return
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return

  switch (e.key) {
    case 'Escape':
      closePlayer()
      break
    case ' ':
      e.preventDefault()
      toggleModalPlay()
      break
    case 'ArrowLeft':
      e.preventDefault()
      if (videoEl.value) videoEl.value.currentTime = Math.max(0, videoEl.value.currentTime - 5)
      break
    case 'ArrowRight':
      e.preventDefault()
      if (videoEl.value) {
        const dur = videoEl.value.duration || 0
        videoEl.value.currentTime = Math.min(dur, videoEl.value.currentTime + 5)
      }
      break
    case 'f':
    case 'F':
      e.preventDefault()
      videoEl.value?.requestFullscreen()
      break
  }
}

function toggleModalPlay() {
  if (!videoEl.value) return
  if (videoEl.value.paused) videoEl.value.play().catch(e => {
    if (e.name !== 'AbortError') console.error('[Clips] play() failed:', e)
  })
  else videoEl.value.pause()
}

// Title editing
function startTitleEdit() {
  if (!playingClip.value) return
  editingTitle.value = true
  titleInputValue.value = playingClip.value.title || defaultTitle(playingClip.value)
  // Focus input on next tick
  setTimeout(() => titleInputEl.value?.select(), 50)
}

function cancelTitleEdit() {
  editingTitle.value = false
  titleInputValue.value = ''
}

async function saveTitleEdit() {
  if (!playingClip.value || !editingTitle.value) return
  const newTitle = titleInputValue.value.trim()
  editingTitle.value = false
  if (!newTitle || newTitle === (playingClip.value.title || defaultTitle(playingClip.value))) return

  try {
    await window.api.clips.updateTitle(playingClip.value.id, newTitle)
    const idx = clips.value.findIndex(c => c.id === playingClip.value!.id)
    if (idx !== -1) clips.value[idx] = { ...clips.value[idx], title: newTitle }
    playingClip.value = { ...playingClip.value, title: newTitle }
    showToastMsg('Clip renamed', 'success')
  } catch {
    showToastMsg('Failed to rename clip', 'error')
  }
}

async function loadClips() {
  const request = ++clipsLoadRequest
  // v3: draw this game's last clip list at once; only a first-ever load shows placeholder tiles.
  const cacheKey = showAllGames.value ? 'clips:all' : `clips:${primaryGame.value}`
  const cached = uiV3.value ? readCache<typeof clips.value>(cacheKey) : null
  if (cached) {
    clips.value = cached.value
    for (const clip of clips.value) loadThumbnail(clip.id)
  }
  clipsLoading.value = !cached
  clipsLoadError.value = ''
  try {
    const result = await window.api.clips.get(
      showAllGames.value ? { allGames: true } : { game: primaryGame.value },
    )
    if (request !== clipsLoadRequest) return
    clips.value = result
    if (uiV3.value) writeCache(cacheKey, result)
    for (const clip of clips.value) {
      loadThumbnail(clip.id)
    }
  } catch {
    if (request === clipsLoadRequest && !cached) clipsLoadError.value = 'Could not load clips. Your files have not been removed.'
  } finally {
    if (request === clipsLoadRequest) clipsLoading.value = false
  }
}

function toggleAllGames() {
  showAllGames.value = !showAllGames.value
  activeFilter.value = 'all'
  void loadClips()
}

async function loadThumbnail(id: string) {
  try {
    const dataUrl = await window.api.clips.getThumbnail(id)
    if (dataUrl) thumbnails.value[id] = dataUrl
  } catch { /* ignore */ }
}

// Way back from a clip to its match (the recording rows say whether there is video to open).
const matchRows = ref<PendingRecording[]>([])
const loadMatchRows = singleFlight(async () => {
  const rows = await window.api.recordings?.listAll?.().catch(() => null)
  if (rows) matchRows.value = rows
})
const clipMatchLinks = computed(() => new Map(clips.value.map(c => [c.id, clipMatchLink(c, matchRows.value)])))
function openClipMatch(clip: ClipRecord) {
  const link = clipMatchLink(clip, matchRows.value)
  if (!link) return
  closePlayer()
  void router.push(link.to).catch(() => {})
}
const stopMatchRows = window.api.on('recordings:updated', () => { void loadMatchRows() })
onUnmounted(() => stopMatchRows())

// "Watch from here in the full match": offered only when the recording can be played (this PC, else the cloud).
const hasFullMatch = ref(false)
const fullMatch = ref<{ moment: WatchMoment; footage: MomentFootage } | null>(null)
watch(() => playingClip.value?.id, async (id) => {
  hasFullMatch.value = false
  const clip = playingClip.value
  if (!id || !clip) return
  const found = await clipFullMatch(clip)
  if (playingClip.value?.id === id) hasFullMatch.value = found != null
})
async function watchFullMatch(clip: ClipRecord) {
  // Asked again: a cloud link does not last, and the file may have been removed meanwhile.
  const footage = await clipFullMatch(clip)
  if (playingClip.value?.id !== clip.id) return
  if (!footage) { hasFullMatch.value = false; showToastMsg('The full recording is not available any more.', 'error'); return }
  closePlayer()
  fullMatch.value = { moment: clipMoment(clip, v3ClipTitle(clip)), footage }
}

function openPlayer(clip: ClipRecord) {
  playingClip.value = clip
  playbackSpeed.value = 1
}

function closePlayer() {
  cloudGeneration++; clearTimeout(cloudPoll); pendingClipAnalysis.value = null; cloudReviewLoading.value = false; cloudReviewError.value = ''
  if (videoEl.value) {
    videoEl.value.pause()
    videoEl.value.src = ''
  }
  playingClip.value = null
  trimModal.value.show = false
  editingTitle.value = false
  titleInputValue.value = ''
  cursorHidden.value = false
  if (cursorHideTimer) { clearTimeout(cursorHideTimer); cursorHideTimer = null }
}

function openTrim(clip: ClipRecord) {
  trimModal.value = {
    show: true,
    clipId: clip.id,
    startSec: 0,
    endSec: Math.round(clip.durationSeconds),
    duration: clip.durationSeconds,
    loading: false,
    error: null,
  }
}

async function confirmTrim() {
  const { clipId, startSec, endSec } = trimModal.value
  if (endSec <= startSec) {
    trimModal.value.error = 'End must be after start'
    return
  }
  trimModal.value.loading = true
  trimModal.value.error = null
  try {
    const result = await window.api.clips.trim(clipId, startSec, endSec)
    if (!result.ok) {
      trimModal.value.error = result.error ?? 'Trim failed'
    } else {
      trimModal.value.show = false
      await loadClips()
      // Refresh thumbnail for trimmed clip
      delete thumbnails.value[clipId]
      await loadThumbnail(clipId)
      if (result.cloudUpdated) showToastMsg('Clip trimmed. Your share link shows the new version.', 'success')
      else if (result.cloudError) showToastMsg(`Clip trimmed on this PC. Share link not updated yet: ${result.cloudError}`, 'error')
      else showToastMsg('Clip trimmed successfully', 'success')
    }
  } catch (e) {
    trimModal.value.error = e instanceof Error ? e.message : 'Trim failed'
  } finally {
    trimModal.value.loading = false
  }
}

async function deleteClip(id: string) {
  confirmDeleteId.value = null
  await window.api.clips.delete(id)
  clips.value = clips.value.filter(c => c.id !== id)
  delete thumbnails.value[id]
  if (playingClip.value?.id === id) closePlayer()
}

function canAnalyseClip(clip: ClipRecord): boolean {
  return clip.uploadStatus === 'uploaded'
    && (clip.analysisStatus === 'none' || clip.analysisStatus === 'failed')
}

function syncClipInState(clipId: string, patch: Partial<ClipRecord>): void {
  const idx = clips.value.findIndex(c => c.id === clipId)
  if (idx !== -1) clips.value[idx] = { ...clips.value[idx], ...patch }
  if (playingClip.value?.id === clipId) playingClip.value = { ...playingClip.value, ...patch }
}

async function uploadClip(clip: ClipRecord): Promise<boolean> {
  if (uploadingClipId.value || analysingClipId.value) return false
  uploadError.value = null
  uploadingClipId.value = clip.id
  try {
    const result = await window.api.clips.upload(clip.id)
    if (result.needsUpgrade) {
      upgradeModal.value = { show: true, message: result.message ?? 'Upgrade to upload more clips.' }
      return false
    }
    if (!result.ok) {
      uploadError.value = result.error ?? 'Upload failed. Check your internet connection.'
      showToastMsg('Upload failed — check your connection', 'error')
      return false
    }
    syncClipInState(clip.id, { uploadStatus: 'uploaded', apiClipId: result.apiClipId ?? null })
    showToastMsg(
      result.uploadResolution === '720p' ? 'Clip saved to cloud (720p)' : 'Clip saved to cloud',
      'success',
    )
    return true
  } finally {
    uploadingClipId.value = null
  }
}

async function analyseClip(clip: ClipRecord): Promise<boolean> {
  if (!clip.apiClipId || analysingClipId.value || uploadingClipId.value) return false
  analysingClipId.value = clip.id
  const generation = cloudGeneration
  try {
    const result = await window.api.cloudClip.review(clip.apiClipId)
    if (generation !== cloudGeneration) return false
    if (!result.ok) { showToastMsg(result.error, 'error'); return false }
    if (!['none', 'failed'].includes(result.data.clip.analysisStatus)) {
      const { path: _path, ...patch } = result.data.clip
      syncClipInState(clip.id, { analysisStatus: patch.analysisStatus, verdict: patch.verdict, suggestion: patch.suggestion, coachingTags: patch.coachingTags, overallScore: patch.overallScore })
      if (clip.id.startsWith('cloud:')) scheduleCloudPoll(result.data.clip)
      return false
    }
    const refusal = clipReviewPrecheck(clip, result.data.quota)
    if (refusal) { showToastMsg(refusal, 'error'); return false }
    if (result.data.quota.remaining === 0) {
      upgradeModal.value = { show: true, message: 'No AI clip reviews remain in your current allowance. Review your plan before starting another.' }
      return false
    }
    pendingClipAnalysis.value = { clip, remaining: result.data.quota.remaining, limit: result.data.quota.limit }
    return false
  } catch { showToastMsg('Could not check clip coaching allowance. Please retry.', 'error'); return false }
  finally { analysingClipId.value = null }
}
async function confirmClipAnalysis() {
  const pending = pendingClipAnalysis.value
  pendingClipAnalysis.value = null
  if (pending) await submitClipAnalysis(pending.clip)
}
async function submitClipAnalysis(clip: ClipRecord): Promise<boolean> {
  if (uploadingClipId.value || analysingClipId.value) return false
  if (!canAnalyseClip(clip)) return false
  uploadError.value = null
  analysingClipId.value = clip.id
  try {
    if (clip.id.startsWith('cloud:')) {
      const generation = cloudGeneration
      const result = await window.api.cloudClip.review(clip.apiClipId!, true)
      if (generation !== cloudGeneration) return false
      if (!result.ok) {
        if (result.needsUpgrade) upgradeModal.value = { show: true, message: result.error }
        else showToastMsg(result.error, 'error')
        return false
      }
      const { path: _path, ...patch } = result.data.clip
      syncClipInState(clip.id, patch); scheduleCloudPoll(result.data.clip)
      showToastMsg('AI clip coaching queued', 'success')
      return true
    }
    const analysisResult = await window.api.clips.requestAnalysis(clip.id)
    if (analysisResult.needsUpgrade) {
      upgradeModal.value = { show: true, message: analysisResult.message ?? 'Upgrade to get AI coaching on clips.' }
      return false
    }
    if (!analysisResult.ok && analysisResult.refused) {
      syncClipInState(clip.id, { analysisStatus: 'none' })
      showToastMsg(analysisResult.error ?? CLIP_REVIEW_FAILED_MESSAGE, 'error')
      return false
    }
    if (!analysisResult.ok) {
      const msg = formatAnalysisFailureMessage(analysisResult.error ?? 'Analysis request failed.')
      uploadError.value = msg
      showToastMsg(msg, 'error')
      return false
    }
    syncClipInState(clip.id, { analysisStatus: 'queued' })
    showToastMsg('AI coaching queued', 'success')
    return true
  } catch { showToastMsg('Could not request clip coaching. Please retry.', 'error'); return false } finally {
    analysingClipId.value = null
  }
}

async function uploadAndAnalyseClip(clip: ClipRecord): Promise<void> {
  const uploaded = await uploadClip(clip)
  if (!uploaded) return
  const uploadedClip = clips.value.find(item => item.id === clip.id)
  if (uploadedClip) await analyseClip(uploadedClip)
}

function openUpgrade() {
  upgradeModal.value.show = false
  startUpgrade('clips')
}

const publishingClipId = ref<string | null>(null)

/** Publish to (or remove from) the UpForge feed and the game's Discord channel. */
async function togglePublishClip(clip: ClipRecord) {
  if (publishingClipId.value) return
  publishingClipId.value = clip.id
  try {
    if (clip.published) {
      const result = await window.api.clips.unpublish(clip.id)
      if (result.ok) {
        clip.published = false
        showToastMsg('Removed from the community feed', 'success')
      } else {
        showToastMsg(result.error || 'Could not unpublish this clip', 'error')
      }
      return
    }
    const result = await window.api.clips.publish(clip.id)
    if (result.ok) {
      clip.published = true
      showToastMsg(result.status === 'pending_review'
        ? 'Sent for review: it goes live once a moderator approves it'
        : 'Published to the community feed', 'success')
    } else {
      showToastMsg(result.error || 'Could not publish this clip', 'error')
    }
  } finally {
    publishingClipId.value = null
  }
}

async function shareClip(clip: ClipRecord) {
  const result = await window.api.clips.share(clip.id)
  if (result.ok && (result.shareUrl || result.shareToken)) {
    // The API's share_url is used as-is (it may carry referral params); token URL only for old replies.
    const url = result.shareUrl || `https://upforge.gg/match/${result.shareToken}`
    clip.shareToken = result.shareToken ?? clip.shareToken
    clip.shareUrl = url
    // The share call can take long enough for the window to lose focus: copyText still copies.
    if (await copyText(url)) showToastMsg('Share link copied to clipboard!', 'success')
    else showToastMsg('Link ready. Use Copy link to copy it.', 'success')
  } else {
    showToastMsg('Failed to generate share link', 'error')
  }
}

// ── One-click share ──────────────────────────────────────────────────────────
const sharingClipId = ref<string | null>(null)
/** Links fetched this session, by clip id (the saved record may not carry the URL yet). */
const shareLinks = ref<Record<string, string>>({})

function shareLinkFor(clip: ClipRecord): string | null {
  return shareLinks.value[clip.id] ?? clip.shareUrl ?? null
}

/** Share: upload first when needed (same caps and upsell as Upload), then copy the link. */
async function shareClipNow(clip: ClipRecord): Promise<void> {
  if (sharingClipId.value || clip.id.startsWith('cloud:')) return
  sharingClipId.value = clip.id
  try {
    if (clip.uploadStatus !== 'uploaded' && !(await uploadClip(clip))) return
    const current = clips.value.find(c => c.id === clip.id) ?? playingClip.value ?? clip
    const known = shareLinkFor(current)
    if (known) {
      await copyShareLink(current)
      return
    }
    await shareClip(current)
    if (current.shareUrl) {
      shareLinks.value = { ...shareLinks.value, [clip.id]: current.shareUrl }
      if (playingClip.value?.id === clip.id) playingClip.value = { ...playingClip.value, shareUrl: current.shareUrl, shareToken: current.shareToken }
    }
  } finally {
    sharingClipId.value = null
  }
}

async function copyShareLink(clip: ClipRecord): Promise<void> {
  const url = shareLinkFor(clip)
  if (!url) return
  if (await copyText(url)) showToastMsg('Share link copied to clipboard!', 'success')
  else showToastMsg('Could not copy the link', 'error')
}

async function openShareIntent(clip: ClipRecord, target: ClipShareTarget): Promise<void> {
  const url = shareLinkFor(clip)
  if (!url) return
  const result = await window.api.clips.openShareIntent(target, url, clipShareText(clip))
  if (!result.ok) showToastMsg(result.error || 'Could not open the post', 'error')
}

/** Native drag of the file itself, so it drops into Discord, a browser upload or a folder. */
function startClipDrag(id: string): void {
  if (!id.startsWith('cloud:')) window.api.clips.startDrag(id)
}

/** Clip id while a vertical copy is encoding on this PC. */
const verticalExportId = ref<string | null>(null)

async function exportVertical(clip: ClipRecord, mode: 'blur' | 'crop'): Promise<void> {
  if (verticalExportId.value || clip.id.startsWith('cloud:')) return
  verticalExportId.value = clip.id
  try {
    const result = await window.api.clips.exportVertical(clip.id, mode)
    if (result.canceled) return
    if (!result.ok) {
      showToastMsg(result.error || 'Vertical video could not be made', 'error')
      return
    }
    // caption is a bonus: copyText never throws
    const copied = await copyText(clipVerticalCaption(clip, shareLinkFor(clip)))
    showToastMsg(copied ? 'Vertical video saved. Caption copied.' : 'Vertical video saved', 'success')
  } finally {
    verticalExportId.value = null
  }
}

async function saveClipFile(clip: ClipRecord): Promise<void> {
  const result = await window.api.clips.saveFile(clip.id)
  if (result.ok) showToastMsg('Clip saved', 'success')
  else if (!result.canceled) showToastMsg(result.error || 'Clip could not be saved', 'error')
}

/** One best play per match (clutch > ace > 4K > 3K > bookmark > kill). */
const bestPlayIdSet = computed(() => bestPlayIds(matchGroups.value.map(g => g.clips)))

function bestPlayIn(sectionClips: ClipRecord[]): ClipRecord | null {
  return sectionClips.find(c => bestPlayIdSet.value.has(c.id)) ?? null
}

/** From the match-end toast: /clips?clip=<id>[&share=1] opens that clip (and shares it). */
async function openClipFromRoute(): Promise<void> {
  const id = typeof route.query.clip === 'string' ? route.query.clip : null
  if (!id) return
  const share = route.query.share === '1'
  const { clip: _clip, share: _share, ...rest } = route.query
  void router.replace({ path: route.path, query: rest }).catch(() => {})
  let clip = clips.value.find(c => c.id === id)
  if (!clip) {
    try {
      clip = (await window.api.clips.get({ allGames: true })).find(c => c.id === id)
    } catch { /* clip list unavailable */ }
  }
  if (!clip) return
  openPlayer(clip)
  if (share) await shareClipNow(clip)
}

// ── Bulk select ──────────────────────────────────────────────────────────────
const bulkMode = ref(false)
const selectedIds = ref<Set<string>>(new Set())

function toggleBulkMode() {
  bulkMode.value = !bulkMode.value
  if (!bulkMode.value) {
    selectedIds.value = new Set()
    confirmBulkDelete.value = false
  }
}

function toggleSelect(id: string) {
  const s = new Set(selectedIds.value)
  s.has(id) ? s.delete(id) : s.add(id)
  selectedIds.value = s
}

function selectAll() {
  selectedIds.value = new Set(displayedClips.value.map(c => c.id))
}

async function bulkDelete() {
  const ids = Array.from(selectedIds.value)
  await deleteClipIds(ids)
  showToastMsg(`Deleted ${ids.length} clip${ids.length !== 1 ? 's' : ''}`, 'success')
}

// ── Cursor auto-hide ──────────────────────────────────────────────────────────
const cursorHidden = ref(false)
let cursorHideTimer: ReturnType<typeof setTimeout> | null = null

function onPlayerMouseMove() {
  cursorHidden.value = false
  if (cursorHideTimer) clearTimeout(cursorHideTimer)
  cursorHideTimer = setTimeout(() => { cursorHidden.value = true }, 2500)
}

// ── Playback speed ────────────────────────────────────────────────────────────
const playbackSpeed = ref<0.5 | 1 | 2>(1)

function setPlaybackSpeed(speed: 0.5 | 1 | 2) {
  playbackSpeed.value = speed
  if (videoEl.value) videoEl.value.playbackRate = speed
}

// ── Stats ─────────────────────────────────────────────────────────────────────
const clipStats = computed(() => {
  const total = clips.value.length
  const favs = clips.value.filter(c => c.favorited).length
  const totalSecs = clips.value.reduce((s, c) => s + c.durationSeconds, 0)
  const m = Math.floor(totalSecs / 60)
  const s = Math.floor(totalSecs % 60)
  return { total, favs, duration: `${m}:${s.toString().padStart(2, '0')}` }
})

// ── Date grouping ─────────────────────────────────────────────────────────────
interface ClipGroup { label: string; clips: ClipRecord[] }

const groupedClips = computed((): ClipGroup[] => {
  const now = Date.now()
  const DAY = 86_400_000
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const todayMs = today.getTime()
  const groups: Record<string, ClipRecord[]> = { Today: [], Yesterday: [], 'This Week': [], 'This Month': [], Older: [] }
  for (const c of displayedClips.value) {
    const diff = now - c.savedAt
    if (c.savedAt >= todayMs) groups['Today'].push(c)
    else if (c.savedAt >= todayMs - DAY) groups['Yesterday'].push(c)
    else if (diff < 7 * DAY) groups['This Week'].push(c)
    else if (diff < 30 * DAY) groups['This Month'].push(c)
    else groups['Older'].push(c)
  }
  return Object.entries(groups)
    .filter(([, list]) => list.length > 0)
    .map(([label, list]) => ({ label, clips: list }))
})

// ── Favorites & file helpers ──────────────────────────────────────────────────
async function toggleFavorite(clip: ClipRecord) {
  const result = await window.api.clips.toggleFavorite(clip.id)
  if (result.ok) {
    const idx = clips.value.findIndex(c => c.id === clip.id)
    if (idx !== -1) clips.value[idx] = { ...clips.value[idx], favorited: result.favorited ?? !clip.favorited }
    if (playingClip.value?.id === clip.id) playingClip.value = { ...playingClip.value, favorited: result.favorited ?? !clip.favorited }
  }
}

async function saveCover(clip: ClipRecord) {
  const result = await window.api.clips.saveCover(clip.id)
  if (result.ok) showToastMsg('Cover saved', 'success')
  else if (!result.canceled) showToastMsg(result.error || 'Cover could not be saved', 'error')
}

async function revealInExplorer(clip: ClipRecord) {
  await window.api.clips.revealFile(clip.id)
}

async function copyClipPath(clip: ClipRecord) {
  if (await copyText(clip.path)) showToastMsg('File path copied!', 'success')
  else showToastMsg('Failed to copy path', 'error')
}

// ── Score helpers ─────────────────────────────────────────────────────────────
function scoreColor(score: number): string {
  if (score >= 8) return 'bg-green-500 text-white'
  if (score >= 5) return 'bg-yellow-500 text-black'
  return 'bg-red-500 text-white'
}

function formatDuration(secs: number, precise = false): string {
  const m = Math.floor(secs / 60)
  const s = secs % 60
  if (precise) {
    return `${m}:${Math.floor(s).toString().padStart(2, '0')}.${Math.round((s % 1) * 10)}`
  }
  return `${m}:${Math.floor(s).toString().padStart(2, '0')}`
}

/** v3: the user's title, else a title built from what the clip measured (P6), else the old default. */
function v3ClipTitle(clip: ClipRecord): string {
  return clip.title || smartClipTitle(clip) || defaultTitle(clip)
}

function defaultTitle(clip: ClipRecord): string {
  const parts: string[] = []
  if (clip.trigger === 'ace') parts.push('ACE')
  else if (clip.trigger === 'multikill') parts.push(`${clip.killCount ?? 'Multi'}-K Clip`)
  else if (clip.trigger === 'clutch') parts.push('Clutch')
  else if (clip.trigger === 'kill') parts.push('Kill Clip')
  else if (clip.trigger === 'hotkey') parts.push('Bookmarked Clip')
  else parts.push('Clip')
  if (clip.agent) parts.push(`— ${clip.agent}`)
  if (clip.map) parts.push(`on ${clip.map}`)
  return parts.join(' ')
}

function triggerClass(trigger: string): string {
  switch (trigger) {
    case 'ace': return 'bg-yellow-500/85 text-black'
    case 'multikill': return 'bg-orange-500/85 text-white'
    case 'kill': return 'bg-red-500/85 text-white'
    case 'death': return 'bg-rose-500/85 text-white'
    case 'assist': return 'bg-emerald-500/85 text-white'
    case 'clutch': return 'bg-purple-500/85 text-white'
    case 'hotkey':
    case 'manual': return 'bg-blue-500/85 text-white'
    default: return 'bg-gray-700/85 text-gray-300'
  }
}

function triggerLabel(trigger: string): string {
  switch (trigger) {
    case 'multikill': return 'Multi'
    case 'hotkey': return 'Bookmark'
    case 'manual': return 'Manual'
    default: return trigger
  }
}

function triggerIconPath(trigger: string): string {
  switch (trigger) {
    case 'kill':
      return 'M12 3v3m0 12v3m9-9h-3M6 12H3m15.364 6.364-2.122-2.122M7.757 7.757 5.636 5.636m12.728 0-2.122 2.121M7.757 16.243l-2.121 2.121M12 15.25a3.25 3.25 0 100-6.5 3.25 3.25 0 000 6.5z'
    case 'death':
      return 'M9.75 9.75l4.5 4.5m0-4.5-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z'
    case 'assist':
      return 'M15 19.128a9.38 9.38 0 002.625.372c1.035 0 2.03-.166 2.962-.472M8.625 6.75a2.625 2.625 0 115.25 0 2.625 2.625 0 01-5.25 0zM4.5 19.5a4.5 4.5 0 119 0v.128a12.04 12.04 0 01-9 0V19.5z'
    case 'ace':
      return 'M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442a.562.562 0 01.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61L12.27 17.77a.563.563 0 00-.54 0l-4.747 2.77a.562.562 0 01-.84-.61l1.285-5.385a.563.563 0 00-.182-.557l-4.204-3.602a.562.562 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345l2.125-5.111z'
    case 'clutch':
      return 'M9 12.75 11.25 15 15 9.75M12 3.75l7.5 3v5.25c0 4.142-2.657 7.884-6.596 9.287a2.25 2.25 0 01-1.808 0C7.157 19.884 4.5 16.142 4.5 12V6.75l7.5-3z'
    case 'multikill':
      return 'M13.5 4.5 21 12l-7.5 7.5M3 12h17.25'
    case 'hotkey':
    case 'manual':
      return 'M17.25 6.75v10.563c0 .621-.504 1.124-1.125 1.124-.224 0-.444-.067-.631-.192L12 15.75l-3.494 2.495a1.125 1.125 0 01-1.756-.932V6.75c0-.621.504-1.125 1.125-1.125h8.25c.621 0 1.125.504 1.125 1.125z'
    default:
      return 'M12 6v6l4 2m5-2a9 9 0 11-18 0 9 9 0 0118 0z'
  }
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}
</script>

<style scoped>
.modal-pop-enter-active {
  transition: opacity 0.2s ease, transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.modal-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.modal-pop-enter-from,
.modal-pop-leave-to {
  opacity: 0;
  transform: scale(0.92) translateY(8px);
}

.toast-slide-enter-active {
  transition: opacity 0.2s ease, transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.toast-slide-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-slide-enter-from,
.toast-slide-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(12px);
}
</style>

<style scoped>
.uf-clips-v3 { background: var(--uf-bg); min-height: 0; overflow: hidden; }
.uf-cl-filters { flex: none; display: flex; flex-direction: column; gap: 10px; padding: 18px 40px 6px; }
.uf-cl-row { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
.uf-cl-opt { display: inline-flex; align-items: center; gap: 14px; flex: none; }
/* Filters are secondary to the view tabs above: the active one is bone with a thin bone line (no red). */
.uf-cl-note { margin: 0; }
.uf-cl-body { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 40px 32px; }
.uf-cl-error { margin: 10px 0; color: var(--uf-loss); }
.uf-cl-stats { display: flex; align-items: center; gap: 18px; padding: 10px 0 14px; border-bottom: 1px solid var(--uf-line); }
.uf-cl-state { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding: 40px 0; }
.uf-cl-sections { display: flex; flex-direction: column; gap: 30px; padding-top: 22px; }
.uf-cl-head { width: 100%; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; background: none; border: 0; padding: 0 0 12px; cursor: pointer; text-align: left; }
.uf-cl-head-text { display: flex; flex-direction: column; gap: 6px; }
.uf-cl-match { display: flex; flex-direction: column; gap: 10px; padding-bottom: 16px; }
.uf-cl-moments { display: flex; flex-wrap: wrap; align-items: center; gap: 18px; }
.uf-cl-del { display: inline-flex; align-items: center; gap: 6px; color: var(--uf-loss); }
.uf-cl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 28px 22px; }
.uf-cl-skel-tile { display: flex; flex-direction: column; gap: 10px; }
.uf-cl-skel-thumb { aspect-ratio: 16 / 9; }
/* v3 dialogs + toast (teleported; slot content keeps this scope) */
.uf-cl-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 1100; display: flex; align-items: center; gap: 14px; padding: 12px 16px; background: var(--uf-raised); border: 1px solid var(--uf-line-2); border-left: 3px solid var(--uf-line-2); pointer-events: auto; }
.uf-cl-toast .uf-t4 { color: var(--uf-bone); }
.uf-cl-toast-ok { border-left-color: var(--uf-win); }
.uf-cl-toast-bad { border-left-color: var(--uf-loss); }
.uf-cl-rename { display: flex; align-items: center; gap: 14px; }
.uf-cl-input { flex: 1; min-width: 0; height: 36px; padding: 0 10px; background: var(--uf-raised); border: 1px solid var(--uf-line-2); border-radius: 0; color: var(--uf-bone); outline: none; }
.uf-cl-input:focus { border-color: var(--uf-red); }
.uf-cl-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 22px; }
.uf-cl-fav { color: var(--uf-gold); }
.uf-cl-drag { cursor: grab; }
.uf-cl-status { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--uf-muted); }
.uf-cl-dot { width: 6px; height: 6px; background: var(--uf-red); flex: none; }
.uf-cl-stage { background: #000; margin: 0 -24px; }
.uf-cl-video { display: block; width: 100%; max-height: 60vh; object-fit: contain; }
.uf-cl-keys { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.uf-cl-speed { background: none; border: 1px solid transparent; color: var(--uf-muted); font: 600 13px/1 var(--uf-body); padding: 5px 8px; cursor: pointer; font-variant-numeric: tabular-nums; }
.uf-cl-speed:hover { color: var(--uf-bone); }
.uf-cl-speed.is-on { color: var(--uf-bone); border-color: var(--uf-line-2); }
.uf-cl-coach { display: flex; flex-direction: column; gap: 8px; padding-top: 14px; border-top: 1px solid var(--uf-line); }
.uf-cl-strong { color: var(--uf-bone); }
.uf-cl-range { position: relative; height: 28px; background: var(--uf-raised); border: 1px solid var(--uf-line); }
.uf-cl-kept { position: absolute; top: 0; bottom: 0; background: rgba(255, 70, 85, 0.18); border-left: 2px solid var(--uf-red); border-right: 2px solid var(--uf-red); }
.uf-cl-trim-row { display: flex; align-items: center; gap: 8px; margin-bottom: -6px; }
.uf-cl-step { width: 28px; height: 28px; background: none; border: 1px solid var(--uf-line-2); color: var(--uf-bone); cursor: pointer; font: 600 15px/1 var(--uf-body); }
.uf-cl-step:hover { background: var(--uf-hover); }
.uf-cl-time { min-width: 64px; text-align: center; }
.uf-cl-slider { width: 100%; accent-color: var(--uf-red); cursor: pointer; }
</style>
