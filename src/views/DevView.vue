<template>
  <div class="h-full flex flex-col bg-[#171719] text-white overflow-hidden">
    <!-- Header -->
    <div class="flex-shrink-0 flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[0.10]">
      <div class="flex items-center gap-2.5">
        <span class="text-sm font-semibold text-white">Developer Panel</span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-400 uppercase tracking-widest">Admin</span>
      </div>
      <div class="flex items-center gap-2">
        <button
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          :disabled="loading"
          @click="refresh"
        >
          <svg class="w-3.5 h-3.5" :class="{ 'animate-spin': loading }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
          </svg>
          Refresh
        </button>
        <button
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-amber-600 hover:text-amber-400 hover:bg-amber-500/[0.08] transition-colors"
          @click="copyReport"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2"/>
          </svg>
          Copy Report
        </button>
      </div>
    </div>

    <!-- Scrollable content -->
    <div class="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin scrollbar-thumb-white/10">

      <!-- Valorant replay download test -->
      <div class="rounded-xl border border-white/[0.10] p-3 space-y-2">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="text-xs font-semibold text-white">Valorant replay download</p>
            <p class="text-[11px] text-gray-500">Downloads the replay of your latest finished match (not during a match).</p>
          </div>
          <button
            class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.06] hover:bg-white/[0.10] disabled:opacity-50"
            :disabled="replayBusy"
            @click="downloadReplay"
          >
            {{ replayBusy ? 'Downloading…' : 'Download latest replay' }}
          </button>
        </div>
        <p v-if="replayResult" class="text-[11px] break-all" :class="replayResult.ok ? 'text-emerald-400' : 'text-red-400'">
          {{ replayResult.ok
            ? `Saved ${(replayResult.bytes / 1048576).toFixed(1)} MB (${replayResult.gameVersion}) to ${replayResult.file}`
            : `Failed: ${replayResult.error}${replayResult.matchId ? ` (match ${replayResult.matchId})` : ''}` }}
        </p>
        <div class="flex items-center justify-between gap-3 pt-2">
          <p class="text-[11px] text-gray-500">Automatic sync runs every 5 minutes in the menus and uploads new replays.</p>
          <button
            class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.06] hover:bg-white/[0.10] disabled:opacity-50"
            :disabled="syncBusy"
            @click="syncReplays"
          >
            {{ syncBusy ? 'Syncing…' : 'Sync replays now' }}
          </button>
        </div>
        <p v-if="syncError" class="text-[11px] text-red-400">Failed: {{ syncError }}</p>
        <p v-if="syncResult" class="text-[11px] text-gray-400">
          {{ syncResult.run.ran
            ? `Uploaded ${syncResult.run.uploaded.length}, failed ${syncResult.run.failed.length}, retrying later ${syncResult.run.pending.length}`
            : `Didn't run: ${syncResult.run.reason}` }}
        </p>
        <ul v-if="syncRows.length" class="text-[11px] space-y-0.5">
          <li v-for="[id, e] in syncRows" :key="id" :class="e.status === 'uploaded' ? 'text-emerald-400' : e.status === 'failed' ? 'text-red-400' : 'text-amber-300'">
            {{ id.slice(0, 8) }} · {{ e.status }}{{ e.error ? ` (${e.error})` : '' }} · try {{ e.attempts }}{{ e.gameVersion ? ` · ${e.gameVersion}` : '' }}
          </li>
        </ul>
      </div>

      <!-- Loading -->
      <div v-if="loading && !diag" class="flex items-center justify-center h-40 text-gray-600 text-sm">
        Loading diagnostics…
      </div>

      <template v-if="diag">

        <ProductionVodLibrary />

        <!-- App Info -->
        <DevSection title="App">
          <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
            <DevRow label="Version" :value="diag.app.version" />
            <DevRow label="Platform" :value="diag.app.platform" />
            <DevRow label="Arch" :value="diag.app.arch" />
            <DevRow label="Electron" :value="diag.app.electronVersion" />
            <DevRow label="Node" :value="diag.app.nodeVersion" />
            <DevRow label="Dev build" :value="diag.app.isDev" />
          </div>
        </DevSection>

        <!-- Riot API -->
        <DevSection title="Riot Local API">
          <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
            <DevRow label="Lockfile found" :value="diag.riot.lockfileFound" badge />
            <DevRow label="Access token" :value="diag.riot.accessTokenPresent" badge />
            <DevRow label="Entitlements token" :value="diag.riot.entitlementsTokenPresent" badge />
            <DevRow label="Match data active" :value="diag.riot.matchDataActive" badge />
            <DevRow label="Region" :value="diag.riot.region" />
            <DevRow label="Player" :value="playerDisplay" />
            <DevRow label="Match ID" :value="diag.riot.currentMatchId ? diag.riot.currentMatchId.slice(0, 16) + '…' : null" />
            <DevRow label="Session state" :value="diag.riot.lastSessionLoopState" />
            <DevRow label="Circuit breaker" :value="diag.riot.circuitBreakerOpen ? 'OPEN' : 'closed'" :warn="diag.riot.circuitBreakerOpen" />
            <DevRow label="CB failures" :value="diag.riot.sessionStateFailures" />
            <DevRow label="Client version" :value="diag.riot.clientVersion" class="col-span-2" />
            <DevRow label="Last auth attempt" :value="diag.riot.lastAuthAttempt ? `${diag.riot.lastAuthAttempt.ok ? 'ok' : diag.riot.lastAuthAttempt.error} · ${new Date(diag.riot.lastAuthAttempt.at).toLocaleTimeString()}` : 'never'" class="col-span-2" />
          </div>
          <div v-if="riotInterpretation" class="mt-2.5 px-3 py-2 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-400 leading-relaxed">
            ⚠️ {{ riotInterpretation }}
          </div>
        </DevSection>

        <!-- League LCU -->
        <DevSection title="League LCU (queue probe)">
          <p class="mb-2 text-[11px] text-gray-500 leading-relaxed">
            Reads the League Client lockfile and gameflow session. Best signal in champ select / loading. Windows only for real installs.
          </p>
          <div v-if="!diag.lolLcu" class="text-xs text-gray-600 italic">Probe unavailable.</div>
          <template v-else>
            <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
              <DevRow label="OK" :value="diag.lolLcu.ok" badge />
              <DevRow label="Lockfile" :value="diag.lolLcu.lockfileFound" badge />
              <DevRow label="Port" :value="diag.lolLcu.port" />
              <DevRow label="Phase" :value="diag.lolLcu.phase" />
              <DevRow label="Queue ID" :value="diag.lolLcu.queueId" />
              <DevRow label="Queue" :value="diag.lolLcu.queueLabel" />
              <DevRow label="Mode key" :value="diag.lolLcu.gameMode" />
              <DevRow label="Map ID" :value="diag.lolLcu.mapId" />
              <DevRow label="Summoner" :value="diag.lolLcu.summonerName" />
              <DevRow label="Live Client" :value="diag.lolLcu.liveClient?.reachable" badge />
              <DevRow label="In match (LC)" :value="diag.lolLcu.liveClient?.inMatch" badge />
              <DevRow label="LC mode" :value="diag.lolLcu.liveClient?.gameMode" />
              <DevRow label="Lockfile path" :value="diag.lolLcu.lockfilePath" class="col-span-2 truncate" />
              <DevRow
                v-if="diag.lolLcu.error"
                label="Error"
                :value="diag.lolLcu.error"
                :warn="true"
                class="col-span-2"
              />
            </div>
          </template>
        </DevSection>

        <!-- Network (Node DNS) -->
        <DevSection title="Network (Node DNS)">
          <div v-if="!diag.network" class="text-xs text-gray-600 italic">Probe unavailable.</div>
          <template v-else>
            <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
              <DevRow label="Trigger" :value="diag.network.trigger" />
              <DevRow label="Region" :value="diag.network.region" />
              <DevRow label="API base" :value="diag.network.apiBase" class="col-span-2 truncate" />
            </div>
            <div
              v-for="host in diag.network.hosts"
              :key="host.hostname"
              class="mt-2.5 px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs space-y-1"
            >
              <div class="font-semibold text-gray-300">{{ host.role }} · {{ host.hostname }}</div>
              <div :class="host.lookupV4.ok ? 'text-emerald-400' : 'text-red-400'">
                v4: {{ host.lookupV4.ok ? host.lookupV4.address : host.lookupV4.error }}
              </div>
              <div :class="host.lookupAny.ok ? 'text-emerald-400' : 'text-red-400'">
                any: {{ host.lookupAny.ok ? host.lookupAny.address : host.lookupAny.error }}
              </div>
            </div>
            <div v-if="diag.network.lastRiotMatchDetails" class="mt-2 text-[11px] text-gray-500">
              Last MatchDetails:
              {{ diag.network.lastRiotMatchDetails.error
                || (diag.network.lastRiotMatchDetails.statusCode != null
                  ? `HTTP ${diag.network.lastRiotMatchDetails.statusCode}`
                  : 'ok') }}
            </div>
            <div v-if="diag.network.lastUploadError" class="mt-1 text-[11px] text-red-400/90">
              Last upload error: {{ diag.network.lastUploadError.message }}
            </div>
          </template>
        </DevSection>

        <!-- Recording -->
        <DevSection title="Recording">
          <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
            <DevRow label="Active" :value="diag.recording.active" badge />
            <DevRow label="Duration" :value="diag.recording.active ? formatDuration(diag.recording.duration) : '—'" />
            <DevRow label="Last path" :value="diag.recording.lastPath ?? '—'" class="col-span-2 truncate" />
            <DevRow label="Last size" :value="diag.recording.lastSizeMb > 0 ? diag.recording.lastSizeMb.toFixed(1) + ' MB' : '—'" />
            <DevRow label="Last error" :value="diag.recording.lastError ?? '—'" :warn="!!diag.recording.lastError" />
          </div>
        </DevSection>

        <!-- Last Match -->
        <DevSection title="Last Match">
          <div v-if="!diag.lastMatch" class="text-xs text-gray-600 italic">No match recorded this session.</div>
          <template v-else>
            <div class="grid grid-cols-2 gap-x-6 gap-y-1.5">
              <DevRow label="Time" :value="formatTime(diag.lastMatch.timestamp)" />
              <DevRow label="Map" :value="diag.lastMatch.map ?? '—'" />
              <DevRow label="Agent" :value="diag.lastMatch.agent ?? '—'" />
              <DevRow label="Mode" :value="diag.lastMatch.gameMode" />
              <DevRow label="Recording length" :value="formatDuration(diag.lastMatch.recordingDuration)" />
              <DevRow label="File size" :value="diag.lastMatch.fileSizeMb > 0 ? diag.lastMatch.fileSizeMb.toFixed(1) + ' MB' : '—'" />
              <DevRow label="Kills in timeline" :value="diag.lastMatch.killsInTimeline" />
              <DevRow label="Clips extracted" :value="diag.lastMatch.clipsExtracted" />
              <DevRow label="Match ID" :value="diag.lastMatch.matchId ? diag.lastMatch.matchId.slice(0, 16) + '…' : null" />
              <DevRow label="Details status" :value="diag.lastMatch.matchDetailsStatus" class="col-span-2" />
              <DevRow label="Correlation ID" :value="diag.lastMatch.correlationId ? diag.lastMatch.correlationId.slice(0, 12) + '…' : '—'" />
              <DevRow label="Machine bucket" :value="diag.lastMatch.machineBucket ?? '—'" />
              <DevRow label="End reason" :value="diag.lastMatch.endReason ?? '—'" />
              <DevRow label="DNF" :value="diag.lastMatch.dnf ?? '—'" />
              <DevRow label="Path fallback" :value="diag.lastMatch.pathFallback ? 'yes' : 'no'" />
              <DevRow label="OBS skipped frames" :value="diag.lastMatch.obsSkippedFrames ?? '—'" />
              <DevRow label="Audio tracks" :value="diag.lastMatch.audioTracks ?? '—'" />
              <DevRow label="Checksum" :value="diag.lastMatch.checksumPrefix ?? '—'" />
              <DevRow
                label="Sectors (ms)"
                class="col-span-2"
                :value="Object.keys(diag.lastMatch.sectorsMs || {}).length
                  ? Object.entries(diag.lastMatch.sectorsMs).map(([k, v]) => `${k}=${v}`).join(' · ')
                  : '—'"
              />
            </div>
            <div v-if="clipInterpretation" class="mt-2.5 px-3 py-2 rounded-lg bg-amber-500/[0.08] border border-amber-500/20 text-xs text-amber-400 leading-relaxed">
              ℹ️ {{ clipInterpretation }}
            </div>
          </template>
        </DevSection>

        <!-- Clips -->
        <DevSection title="Clip Store">
          <DevRow label="Total clips" :value="diag.clips.total" />
        </DevSection>

        <!-- VOD Analysis Pipeline -->
        <DevSection title="VOD Analysis Pipeline">
          <div v-if="diag.analysisPipeline" class="space-y-3">
            <div
              class="px-3 py-2.5 rounded-lg border text-xs leading-relaxed"
              :class="pipelineSummaryClass"
            >
              {{ diag.analysisPipeline.summary }}
            </div>

            <div class="flex flex-wrap gap-2 text-[10px]">
              <span
                class="px-2 py-0.5 rounded-full font-semibold uppercase tracking-wide"
                :class="modeBadgeClass"
              >{{ pipelineModeLabel }}</span>
              <span v-if="diag.analysisPipeline.activePollJobId" class="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400">
                Polling active
              </span>
              <span v-else-if="diag.analysisPipeline.primaryJobId && diag.analysisPipeline.mode === 'analyse'" class="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                Poll inactive
              </span>
              <span v-if="diag.analysisPipeline.inFlightCount > 0" class="px-2 py-0.5 rounded-full bg-white/[0.06] text-gray-500">
                {{ diag.analysisPipeline.inFlightCount }} in-flight
              </span>
            </div>

            <!-- Stepper -->
            <div class="space-y-1">
              <div
                v-for="(s, i) in diag.analysisPipeline.steps"
                :key="s.id"
                class="flex gap-2.5 items-start"
              >
                <div class="flex flex-col items-center flex-shrink-0 pt-0.5">
                  <div
                    class="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold border"
                    :class="stepIconClass(s.state)"
                  >
                    <template v-if="s.state === 'done'">✓</template>
                    <template v-else-if="s.state === 'error'">!</template>
                    <template v-else-if="s.state === 'active'">●</template>
                    <template v-else>{{ i + 1 }}</template>
                  </div>
                  <div
                    v-if="i < diag.analysisPipeline.steps.length - 1"
                    class="w-px flex-1 min-h-[10px] my-0.5"
                    :class="s.state === 'done' ? 'bg-green-500/40' : 'bg-white/[0.08]'"
                  />
                </div>
                <div class="flex-1 min-w-0 pb-2">
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="text-xs font-medium" :class="stepLabelClass(s.state)">{{ s.label }}</span>
                    <span v-if="s.detail" class="text-[10px] text-gray-500 truncate max-w-[55%]">{{ s.detail }}</span>
                  </div>
                  <p class="text-[10px] text-gray-600 leading-snug">{{ s.description }}</p>
                </div>
              </div>
            </div>

            <!-- Live metrics -->
            <div v-if="diag.analysisPipeline.recording || diag.analysisPipeline.serverStatus || diag.analysisPipeline.pendingJob" class="grid grid-cols-2 gap-x-6 gap-y-1.5 pt-1 border-t border-white/[0.06]">
              <DevRow
                v-if="diag.analysisPipeline.recording"
                label="Recording"
                :value="pipelineRecordingLabel"
                class="col-span-2"
              />
              <DevRow label="Job ID" :value="diag.analysisPipeline.primaryJobId ? diag.analysisPipeline.primaryJobId.slice(0, 12) + '…' : null" />
              <DevRow
                label="Server status"
                :value="diag.analysisPipeline.serverStatus?.status ?? '—'"
                :warn="diag.analysisPipeline.serverStatus?.status === 'failed' || diag.analysisPipeline.serverStatus?.status === 'poll_error'"
              />
              <DevRow
                v-if="diag.analysisPipeline.recording?.uploadProgress != null"
                label="Upload"
                :value="diag.analysisPipeline.recording.uploadProgress + '%'"
              />
              <DevRow
                v-if="diag.analysisPipeline.serverStatus && diag.analysisPipeline.mode === 'analyse'"
                label="Analysis"
                :value="diag.analysisPipeline.serverStatus.progress + '%'"
              />
              <DevRow
                v-if="diag.analysisPipeline.serverStatus?.current_step"
                label="Current step"
                :value="diag.analysisPipeline.serverStatus.current_step"
                class="col-span-2"
              />
              <DevRow
                v-if="diag.analysisPipeline.serverStatus?.analysis_id"
                label="Analysis ID"
                :value="diag.analysisPipeline.serverStatus.analysis_id"
              />
              <DevRow
                v-if="diag.analysisPipeline.pendingJob"
                label="Persisted job age"
                :value="formatDuration(diag.analysisPipeline.pendingJob.ageMs)"
              />
              <DevRow
                v-if="diag.analysisPipeline.recording"
                label="Local file"
                :value="diag.analysisPipeline.recording.localFileExists"
                badge
              />
            </div>

            <!-- Analysis-specific activity -->
            <div v-if="diag.analysisPipeline.recentEvents.length" class="pt-1 border-t border-white/[0.06]">
              <p class="text-[10px] text-gray-600 uppercase tracking-widest mb-1.5">Pipeline events</p>
              <div class="max-h-36 overflow-y-auto space-y-0.5 scrollbar-thin scrollbar-thumb-white/10 pr-1">
                <div
                  v-for="(entry, i) in [...diag.analysisPipeline.recentEvents].reverse()"
                  :key="i"
                  class="flex gap-2 text-xs py-0.5"
                >
                  <span class="flex-shrink-0 text-gray-600 font-mono tabular-nums">{{ formatTime(entry.time) }}</span>
                  <span class="text-gray-400">{{ entry.message }}</span>
                </div>
              </div>
            </div>
          </div>
        </DevSection>

        <!-- Tools -->
        <DevSection title="Tools">
          <div class="flex flex-wrap gap-2">
            <button
              class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] text-gray-300 hover:text-white transition-colors"
              :disabled="testingRiot"
              @click="testRiotApi"
            >{{ testingRiot ? 'Testing…' : 'Test Riot API' }}</button>
            <button
              class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] text-gray-300 hover:text-white transition-colors"
              :disabled="fetchingRecent || !recentExporterReady"
              @click="pocRecentMatches"
            >{{ fetchingRecent ? 'Fetching…' : 'PoC: Save Recent Matches' }}</button>
            <button
              class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] text-gray-300 hover:text-white transition-colors"
              :disabled="probingLcu"
              @click="probeLolLcu"
            >{{ probingLcu ? 'Probing…' : 'Probe League LCU' }}</button>
            <button
              class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] text-gray-300 hover:text-white transition-colors"
              @click="findHotkeyConflicts"
            >Find Hotkey Conflicts</button>
            <button
              class="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.09] text-gray-300 hover:text-white transition-colors"
              :disabled="capturingMmr"
              title="After a ranked match: saves Riot's rank response so we can check which fields it has"
              @click="captureMmr"
            >{{ capturingMmr ? 'Capturing…' : 'Capture Riot rank response' }}</button>
          </div>
          <p v-if="mmrCapture" class="mt-2 text-xs select-text" :class="mmrCapture.ok ? 'text-gray-300' : 'text-amber-300'">
            <template v-if="mmrCapture.ok">
              Saved to {{ mmrCapture.file }}.
              Protection-like fields: {{ mmrCapture.fields.filter(f => /protect|shield|derank|demot/i.test(f)).join(', ') || 'none found' }}.
            </template>
            <template v-else>{{ mmrCapture.error }}</template>
          </p>
          <p v-if="!recentExporterReady" class="mt-2 text-xs text-amber-300">Restart UpForge after your match to load the updated PoC exporter.</p>
          <div v-if="recentMatchReport" class="mt-3 space-y-2 text-xs text-gray-300 select-text">
            <div class="flex items-center justify-between gap-3">
              <p>
                Saved {{ recentMatchReport.successfulMatches }} of {{ recentMatchReport.matches.length }} matches
                in {{ (recentMatchReport.totalMs / 1000).toFixed(1) }}s.
                <span v-if="recentMatchReport.reason" class="text-amber-300">{{ recentMatchReport.reason }}</span>
              </p>
              <button class="text-amber-300 hover:text-amber-200" @click="openRecentMatchesFolder">Open saved files</button>
            </div>
            <p class="text-gray-400">K/D/A is your scoreboard total. Match events includes all players. Coaching uses verified fields; unavailable metrics remain unknown.</p>
            <div class="overflow-x-auto rounded-lg border border-white/[0.10]">
              <table class="w-full text-left">
                <thead class="bg-white/[0.04] text-gray-400">
                  <tr>
                    <th class="p-2">Started (local)</th><th class="p-2">Player</th>
                    <th class="p-2">Map / agent</th><th class="p-2">Mode</th>
                    <th class="p-2">Your K/D/A</th><th class="p-2">Rounds</th>
                    <th class="p-2">Match events</th><th class="p-2">Coaching data</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="match in recentMatchReport.matches" :key="match.matchId" class="border-t border-white/[0.07]">
                    <td class="p-2 whitespace-nowrap">{{ match.startedAt ? new Date(match.startedAt).toLocaleString() : 'Unknown' }}</td>
                    <td class="p-2">{{ match.playerName ? `${match.playerName}#${match.playerTag ?? '?'}` : 'Unknown' }}</td>
                    <td class="p-2">{{ match.map ?? '—' }} / {{ match.agent ?? '—' }}</td>
                    <td class="p-2">{{ match.mode ?? '—' }}</td>
                    <td class="p-2 whitespace-nowrap font-mono">{{ match.kills ?? '—' }}/{{ match.deaths ?? '—' }}/{{ match.assists ?? '—' }}</td>
                    <td class="p-2">{{ match.rounds }}</td><td class="p-2">{{ match.matchKillEvents }}</td>
                    <td class="p-2" :class="match.coachingStatus === 'verified_fields_only' ? 'text-emerald-300' : 'text-amber-300'">
                      {{ match.error || (match.coachingStatus === 'verified_fields_only' ? 'Verified fields only' : 'Blocked') }}
                      <p v-if="match.ok" class="mt-1 text-gray-400">{{ unavailableMetrics(match.capabilities) }}</p>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="break-all text-gray-500">{{ recentMatchReport.folder }}</p>
          </div>
          <div v-if="toolResult" class="mt-3 space-y-2">
            <div class="flex items-center gap-3 text-xs">
              <button class="text-amber-300 hover:text-amber-200" @click="copyToolResult">Copy result</button>
              <span v-if="toolActionMessage" class="text-gray-400">{{ toolActionMessage }}</span>
            </div>
            <textarea
              :value="toolResult" readonly aria-label="Tool result JSON" rows="10"
              class="w-full select-text rounded-lg bg-gray-900 border border-white/[0.10] p-3 text-xs text-gray-300 font-mono"
            />
          </div>
        </DevSection>

        <!-- Activity Log -->
        <DevSection title="Activity Log" :count="diag.activityLog.length">
          <div v-if="!diag.activityLog.length" class="text-xs text-gray-600 italic">No activity this session.</div>
          <div v-else class="max-h-56 overflow-y-auto space-y-0.5 scrollbar-thin scrollbar-thumb-white/10 pr-1">
            <div
              v-for="(entry, i) in [...diag.activityLog].reverse()"
              :key="i"
              class="flex gap-2 text-xs py-0.5"
            >
              <span class="flex-shrink-0 text-gray-600 font-mono tabular-nums">{{ formatTime(entry.time) }}</span>
              <span class="text-gray-400">{{ entry.message }}</span>
            </div>
          </div>
        </DevSection>

      </template>

      <!-- Error -->
      <div v-if="error" class="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-400">
        Failed to load diagnostics: {{ error }}
      </div>
    </div>

    <!-- Auto-refresh indicator -->
    <div class="flex-shrink-0 flex items-center justify-between px-4 py-2 border-t border-white/[0.07] bg-[#0a0a0b]">
      <span class="text-[10px] text-gray-700">Auto-refreshing every 5s</span>
      <span v-if="lastRefreshed" class="text-[10px] text-gray-700">Last: {{ lastRefreshed }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import ProductionVodLibrary from '../components/dev/ProductionVodLibrary.vue'

const router = useRouter()

type DiagData = Awaited<ReturnType<typeof window.api.dev.getDiagnostics>>

const diag = ref<DiagData | null>(null)

type ReplayResult = Awaited<ReturnType<typeof window.api.dev.downloadValorantReplay>>
const replayBusy = ref(false)
const replayResult = ref<ReplayResult | null>(null)
async function downloadReplay() {
  replayBusy.value = true
  replayResult.value = null
  try {
    replayResult.value = await window.api.dev.downloadValorantReplay()
  } catch (err) {
    replayResult.value = { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    replayBusy.value = false
  }
}
type SyncResult = Awaited<ReturnType<typeof window.api.dev.syncValorantReplays>>
const syncBusy = ref(false)
const syncResult = ref<SyncResult | null>(null)
const syncError = ref<string | null>(null)
async function syncReplays() {
  syncBusy.value = true
  syncError.value = null
  try {
    syncResult.value = await window.api.dev.syncValorantReplays()
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err)
  } finally {
    syncBusy.value = false
  }
}
const syncRows = computed(() => Object.entries(syncResult.value?.state ?? {})
  .sort((a, b) => b[1].lastTryMs - a[1].lastTryMs).slice(0, 10))
const loading = ref(false)
const error = ref<string | null>(null)
const lastRefreshed = ref('')
const testingRiot = ref(false)
const probingLcu = ref(false)
const toolResult = ref<string | null>(null)
const recentMatchReport = ref<Awaited<ReturnType<typeof window.api.debug.pocRecentMatches>> | null>(null)
const toolActionMessage = ref('')
let refreshInterval: ReturnType<typeof setInterval> | null = null

// Guard — redirect if neither dev mode nor admin
onMounted(async () => {
  try {
    const [settings, status] = await Promise.all([
      window.api.settings.get(),
      window.api.app.getStatus(),
    ])
    const isAdmin = status.user?.is_admin ?? false
    if (!settings.devModeEnabled && !isAdmin) {
      router.replace('/settings')
      return
    }
  } catch { /* allow through */ }
  await refresh()
  try {
    const saved = await window.api.debug.getRecentMatchesReport()
    if (saved) {
      recentMatchReport.value = saved
      toolResult.value = JSON.stringify(saved, null, 2)
    }
  } catch { /* no previous PoC result */ }
  refreshInterval = setInterval(refresh, 5000)
})

onUnmounted(() => {
  if (refreshInterval) clearInterval(refreshInterval)
})

async function refresh() {
  loading.value = true
  error.value = null
  try {
    diag.value = await window.api.dev.getDiagnostics()
    const now = new Date()
    lastRefreshed.value = now.toLocaleTimeString()
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

// ── Computed ─────────────────────────────────────────────────────────────────

const playerDisplay = computed(() => {
  if (!diag.value) return null
  const { playerName, playerTag } = diag.value.riot
  if (playerName && playerTag) return `${playerName}#${playerTag}`
  return playerName ?? null
})

const riotInterpretation = computed((): string | null => {
  if (!diag.value) return null
  const r = diag.value.riot
  if (!r.lockfileFound) return 'Lockfile not found — Riot Client may not be running, or this is a non-Windows environment.'
  if (!r.accessTokenPresent || !r.entitlementsTokenPresent) {
    // Tokens are fetched on demand (match start, replay sync), so "missing" before any attempt is normal.
    const last = r.lastAuthAttempt
    if (!last) return 'Auth tokens not fetched yet — they load when VALORANT starts or replay sync runs.'
    return `Auth tokens missing — last attempt failed (${last.error ?? 'unknown'}). Riot Client may be closed or signed out.`
  }
  if (!r.region) return 'Region not detected — try starting a match or relaunching Valorant.'
  return null
})

const clipInterpretation = computed((): string | null => {
  if (!diag.value?.lastMatch) return null
  const m = diag.value.lastMatch
  if (m.killsInTimeline === 0) {
    switch (m.matchDetailsStatus) {
      case 'no_match_id': return 'Match ID was null — the match details API was never called. Clips require a matchId from the in-game WebSocket or CoreGame API.'
      case 'no_region': return 'Region was not detected when the match ended. Match details require a known region to construct the API URL.'
      case 'no_auth': return 'Auth tokens (accessToken / entitlementsToken) were missing at match end. Clips cannot be extracted without Riot auth.'
      case 'fetch_failed': return 'Match details fetch was attempted but returned no kill timeline. The API may have returned an error or empty data.'
      default: return 'Kill timeline is empty — clips were not extracted.'
    }
  }
  if (m.clipsExtracted === 0) return `${m.killsInTimeline} kills were tracked but 0 clips were extracted. Check recording path and videoOffsetMs values.`
  return null
})

const pipelineModeLabel = computed(() => {
  const mode = diag.value?.analysisPipeline?.mode
  if (mode === 'analyse') return 'Analyse path'
  if (mode === 'archive') return 'Archive only'
  return 'Idle'
})

const pipelineSummaryClass = computed(() => {
  const p = diag.value?.analysisPipeline
  if (!p) return 'bg-white/[0.03] border-white/[0.08] text-gray-400'
  if (p.serverStatus?.status === 'failed' || p.serverStatus?.status === 'poll_error') {
    return 'bg-red-500/[0.08] border-red-500/20 text-red-400'
  }
  if (p.mode === 'idle') return 'bg-white/[0.03] border-white/[0.08] text-gray-500'
  if (p.serverStatus?.status === 'completed' || p.recording?.analysisId != null) {
    return 'bg-green-500/[0.08] border-green-500/20 text-green-400'
  }
  return 'bg-cyan-500/[0.08] border-cyan-500/20 text-cyan-300'
})

const modeBadgeClass = computed(() => {
  const mode = diag.value?.analysisPipeline?.mode
  if (mode === 'analyse') return 'bg-cyan-500/15 text-cyan-400'
  if (mode === 'archive') return 'bg-violet-500/15 text-violet-400'
  return 'bg-white/[0.06] text-gray-600'
})

const pipelineRecordingLabel = computed(() => {
  const r = diag.value?.analysisPipeline?.recording
  if (!r) return null
  const parts = [r.agent, r.map, r.game].filter(Boolean)
  return parts.length ? parts.join(' · ') : r.id.slice(0, 8) + '…'
})

function stepIconClass(state: string): string {
  switch (state) {
    case 'done': return 'bg-green-500/20 border-green-500/40 text-green-400'
    case 'active': return 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400 animate-pulse'
    case 'error': return 'bg-red-500/20 border-red-500/40 text-red-400'
    case 'skipped': return 'bg-white/[0.04] border-white/[0.08] text-gray-600'
    default: return 'bg-white/[0.04] border-white/[0.10] text-gray-600'
  }
}

function stepLabelClass(state: string): string {
  switch (state) {
    case 'done': return 'text-green-400'
    case 'active': return 'text-cyan-300'
    case 'error': return 'text-red-400'
    default: return 'text-gray-400'
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDuration(ms: number): string {
  if (!ms) return '0s'
  const s = Math.floor(ms / 1000)
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h}h ${m % 60}m`
  if (m > 0) return `${m}m ${s % 60}s`
  return `${s}s`
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString()
}

// ── Tools ─────────────────────────────────────────────────────────────────────

const fetchingRecent = ref(false)
const recentExporterReady = window.api.debug.recentMatchExportVersion === 3

function unavailableMetrics(capabilities: Record<string, string>) {
  const labels: Record<string, string> = { averageDamagePerRound: 'ADR', headshotPercent: 'HS%',
    economy: 'economy', abilityCastTotals: 'ability totals', eventPositionSnapshots: 'map snapshots' }
  const missing = Object.entries(labels).filter(([key]) => capabilities[key] !== 'available').map(([, label]) => label)
  return missing.length ? `Unavailable: ${missing.join(', ')}` : 'Stats and event snapshots available'
}

const capturingMmr = ref(false)
const mmrCapture = ref<{ ok: true; file: string; fields: string[] } | { ok: false; error: string } | null>(null)
async function captureMmr() {
  capturingMmr.value = true
  try { mmrCapture.value = await window.api.stats.captureValorantMmr() }
  catch { mmrCapture.value = { ok: false, error: 'Capture failed.' } }
  finally { capturingMmr.value = false }
}

async function pocRecentMatches() {
  if (!recentExporterReady) return
  fetchingRecent.value = true
  toolResult.value = null
  recentMatchReport.value = null
  toolActionMessage.value = ''
  try {
    const result = await window.api.debug.pocRecentMatches(10)
    recentMatchReport.value = result
    toolResult.value = JSON.stringify(result, null, 2)
  } catch (err: unknown) {
    toolResult.value = `Error: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    fetchingRecent.value = false
  }
}

async function copyToolResult() {
  if (!toolResult.value) return
  try {
    await navigator.clipboard.writeText(toolResult.value)
    toolActionMessage.value = 'Copied'
  } catch {
    toolActionMessage.value = 'Select the result text below and press Cmd+C on Mac or Ctrl+C on Windows.'
  }
}

async function openRecentMatchesFolder() {
  try {
    toolActionMessage.value = await window.api.debug.openRecentMatchesFolder()
  } catch (err: unknown) {
    toolActionMessage.value = err instanceof Error ? err.message : String(err)
  }
}

async function testRiotApi() {
  recentMatchReport.value = null
  toolActionMessage.value = ''
  testingRiot.value = true
  toolResult.value = null
  try {
    const result = await window.api.debug.testRiotApi()
    toolResult.value = JSON.stringify(result, null, 2)
  } catch (err: unknown) {
    toolResult.value = `Error: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    testingRiot.value = false
  }
}

async function probeLolLcu() {
  recentMatchReport.value = null
  toolActionMessage.value = ''
  probingLcu.value = true
  toolResult.value = null
  try {
    const result = await window.api.debug.probeLolLcu()
    toolResult.value = JSON.stringify(result, null, 2)
    if (diag.value) {
      diag.value = { ...diag.value, lolLcu: result }
    }
  } catch (err: unknown) {
    toolResult.value = `Error: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    probingLcu.value = false
  }
}

async function findHotkeyConflicts() {
  recentMatchReport.value = null
  toolActionMessage.value = ''
  toolResult.value = 'Searching for conflicts…'
  try {
    const result = await window.api.debug.findHotkeyConflict()
    if (!result.supported) {
      toolResult.value = 'Hotkey conflict detection not supported on this platform.'
    } else if (!result.found.length) {
      toolResult.value = 'No hotkey conflicts found.'
    } else {
      toolResult.value = result.found.map((f) => `${f.name} (${f.exe})\n  Fix: ${f.fix}`).join('\n\n')
    }
  } catch (err: unknown) {
    toolResult.value = `Error: ${err instanceof Error ? err.message : String(err)}`
  }
}

async function copyReport() {
  try {
    const bundle = await window.api.app.getSupportBundle()
    if (bundle?.trim()) {
      await navigator.clipboard.writeText(bundle)
      return
    }
  } catch {
    /* fall through */
  }
  if (!diag.value) return
  const report = buildReport()
  await navigator.clipboard.writeText(report)
}

function buildReport(): string {
  if (!diag.value) return 'No data'
  const d = diag.value
  const lines: string[] = [
    `UpForge Desktop v${d.app.version} Debug Report`,
    `Generated: ${new Date().toISOString()}`,
    '',
    '=== APP ===',
    `Platform: ${d.app.platform} ${d.app.arch}`,
    `Electron: ${d.app.electronVersion} / Node: ${d.app.nodeVersion}`,
    `Dev build: ${d.app.isDev}`,
    '',
    '=== RIOT LOCAL API ===',
    `Lockfile: ${d.riot.lockfileFound}`,
    `Access token: ${d.riot.accessTokenPresent}`,
    `Entitlements token: ${d.riot.entitlementsTokenPresent}`,
    `Region: ${d.riot.region ?? 'null'}`,
    `Player: ${playerDisplay.value ?? 'unknown'}`,
    `Match data active: ${d.riot.matchDataActive}`,
    `Current match ID: ${d.riot.currentMatchId ?? 'null'}`,
    `Session state: ${d.riot.lastSessionLoopState}`,
    `Circuit breaker: ${d.riot.circuitBreakerOpen ? 'OPEN' : 'closed'} (failures: ${d.riot.sessionStateFailures})`,
    `Client version: ${d.riot.clientVersion}`,
    '',
    '=== LEAGUE LCU ===',
    `OK: ${d.lolLcu?.ok ?? 'n/a'}`,
    `Lockfile: ${d.lolLcu?.lockfileFound ?? 'n/a'}`,
    `Path: ${d.lolLcu?.lockfilePath ?? 'n/a'}`,
    `Port: ${d.lolLcu?.port ?? 'n/a'}`,
    `Phase: ${d.lolLcu?.phase ?? 'n/a'}`,
    `Queue: ${d.lolLcu?.queueId ?? 'n/a'} (${d.lolLcu?.queueLabel ?? 'n/a'})`,
    `Mode key: ${d.lolLcu?.gameMode ?? 'n/a'}`,
    `Live Client: reachable=${d.lolLcu?.liveClient?.reachable ?? 'n/a'} inMatch=${d.lolLcu?.liveClient?.inMatch ?? 'n/a'} mode=${d.lolLcu?.liveClient?.gameMode ?? 'n/a'}`,
    `Error: ${d.lolLcu?.error ?? 'none'}`,
  ]
  if (d.riot.lastMatchDetailsFetch) {
    const last = d.riot.lastMatchDetailsFetch
    lines.push(
      `Last MatchDetails: ${last.error ?? (last.statusCode != null ? `HTTP ${last.statusCode}` : 'ok')}`,
    )
  }
  if (d.network) {
    lines.push('', '=== NETWORK (NODE DNS) ===', `Trigger: ${d.network.trigger}`, `Region: ${d.network.region ?? 'null'}`)
    for (const host of d.network.hosts) {
      lines.push(
        `${host.hostname} [${host.role}]`,
        `  v4: ${host.lookupV4.ok ? host.lookupV4.address : host.lookupV4.error}`,
        `  any: ${host.lookupAny.ok ? host.lookupAny.address : host.lookupAny.error}`,
      )
    }
  }
  lines.push(
    '',
    '=== RECORDING ===',
    `Active: ${d.recording.active}`,
    `Last path: ${d.recording.lastPath ?? 'none'}`,
    `Last size: ${d.recording.lastSizeMb.toFixed(1)} MB`,
    `Last error: ${d.recording.lastError ?? 'none'}`,
  )
  if (d.lastMatch) {
    const m = d.lastMatch
    lines.push(
      '',
      '=== LAST MATCH ===',
      `Time: ${new Date(m.timestamp).toISOString()}`,
      `Map: ${m.map ?? 'unknown'} / Agent: ${m.agent ?? 'unknown'} / Mode: ${m.gameMode}`,
      `Recording: ${formatDuration(m.recordingDuration)} / ${m.fileSizeMb.toFixed(1)} MB`,
      `Kills in timeline: ${m.killsInTimeline}`,
      `Clips extracted: ${m.clipsExtracted}`,
      `Match ID: ${m.matchId ?? 'null'}`,
      `Details status: ${m.matchDetailsStatus}`,
    )
    if (clipInterpretation.value) lines.push(`Interpretation: ${clipInterpretation.value}`)
  }
  if (d.analysisPipeline) {
    const p = d.analysisPipeline
    lines.push(
      '',
      '=== VOD ANALYSIS PIPELINE ===',
      `Summary: ${p.summary}`,
      `Mode: ${p.mode}`,
      `Primary job: ${p.primaryJobId ?? 'none'}`,
      `Active poll: ${p.activePollJobId ?? 'none'}`,
    )
    if (p.serverStatus) {
      lines.push(
        `Server: ${p.serverStatus.status} (${p.serverStatus.progress}%)`,
        `Step: ${p.serverStatus.current_step ?? '—'}`,
        `Error: ${p.serverStatus.error ?? 'none'}`,
      )
    }
    lines.push('', 'Steps:')
    for (const s of p.steps) {
      lines.push(`  [${s.state}] ${s.label}${s.detail ? ` — ${s.detail}` : ''}`)
    }
  }
  lines.push(
    '',
    '=== ACTIVITY LOG ===',
    ...d.activityLog.map(e => `[${new Date(e.time).toISOString()}] ${e.message}`),
  )
  return lines.join('\n')
}
</script>

<!-- Reusable sub-components defined inline -->
<script lang="ts">
import { defineComponent, h } from 'vue'

export const DevSection = defineComponent({
  props: { title: String, count: Number },
  setup(props, { slots }) {
    return () => h('div', { class: 'rounded-xl bg-white/[0.03] border border-white/[0.10] overflow-hidden' }, [
      h('div', { class: 'flex items-center justify-between px-3.5 py-2 border-b border-white/[0.09] bg-white/[0.02]' }, [
        h('span', { class: 'text-[11px] font-semibold text-gray-500 uppercase tracking-widest' }, props.title),
        props.count !== undefined ? h('span', { class: 'text-[10px] text-gray-700' }, String(props.count)) : null,
      ]),
      h('div', { class: 'px-3.5 py-2.5' }, slots.default?.()),
    ])
  },
})

export const DevRow = defineComponent({
  props: { label: String, value: [String, Number, Boolean, null] as unknown as () => string | number | boolean | null | undefined, badge: Boolean, warn: Boolean },
  setup(props) {
    return () => {
      const val = props.value
      let valueEl
      if (props.badge && typeof val === 'boolean') {
        valueEl = h('span', {
          class: val
            ? 'px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-500/20 text-green-400'
            : 'px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400',
        }, val ? 'YES' : 'NO')
      } else if (typeof val === 'boolean') {
        valueEl = h('span', { class: val ? 'text-green-400' : 'text-gray-600' }, val ? 'true' : 'false')
      } else if (val === null || val === undefined) {
        valueEl = h('span', { class: 'text-gray-700 italic' }, 'null')
      } else {
        valueEl = h('span', { class: props.warn ? 'text-amber-400' : 'text-gray-300' }, String(val))
      }
      return h('div', { class: 'flex items-center justify-between gap-4 min-w-0' }, [
        h('span', { class: 'flex-shrink-0 text-xs text-gray-600' }, props.label),
        h('div', { class: 'flex-1 text-right min-w-0 overflow-hidden' }, [valueEl]),
      ])
    }
  },
})
</script>
