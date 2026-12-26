<template>
  <div class="wiz-root min-h-0 h-full flex items-center justify-center p-4" :class="{ 'ob-v3': uiV3 }">
    <template v-if="!uiV3">
    <div
      v-if="isPreview"
      class="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5"
    >
      <div class="flex items-center gap-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.08] px-3 py-1.5">
        <span class="text-[12px] font-bold uppercase tracking-wider text-amber-300/90">
          {{ missionActive ? 'Live admin onboarding test' : 'Preview · changes not saved' }}
        </span>
        <button
          v-if="!missionActive"
          type="button"
          class="text-[12px] font-semibold text-amber-200/80 hover:text-amber-100 transition-colors"
          @click="handleComplete()"
        >
          Exit
        </button>
      </div>
      <p
        v-if="step === 1 && !isAuthed"
        class="text-[12px] text-amber-200/60 text-center max-w-xs"
      >
        Sign-in optional in preview · account links won&apos;t save
      </p>
    </div>
    </template>

    <OnboardingRailV3 v-if="uiV3" :step="step" :labels="stepLabels" :initializing="initializing" :skipped="skippedSteps" />

    <template v-if="uiV3">
      <section class="ob3" aria-label="Setup">
        <header class="ob3-head">
          <button
            v-if="!initializing && step > 2 && !missionActive"
            type="button"
            class="uf-link"
            :disabled="obsConnecting"
            @click="prevStep"
          >
            ← Back
          </button>
          <span class="uf-label">{{ initializing ? 'Getting ready' : stepLabels[step - 1] }}</span>
          <span v-if="isPreview" class="ob3-preview uf-t4">
            <span class="ob3-dot is-warn" aria-hidden="true" />
            {{ missionActive ? 'Live admin onboarding test' : 'Preview · changes not saved' }}
            <button v-if="!missionActive" type="button" class="uf-link" @click="handleComplete()">Exit</button>
          </span>
        </header>

        <div class="ob3-body">
          <Transition :name="slideDir">
            <div v-if="initializing" key="loading" class="ob3-step" role="status">
              <h2 class="uf-t1">Getting your account ready</h2>
              <p class="uf-t2">Checking your saved game and linked account.</p>
            </div>

            <!-- 1 · Sign in -->
            <div v-else-if="step === 1" key="step1" class="ob3-step">
              <template v-if="isAuthed">
                <h2 class="uf-t1">You’re signed in</h2>
                <p class="uf-t2">Your UpForge account is connected. Next, a few quick checks so your coach can follow your matches.</p>
                <div v-if="signedInAs" class="ob3-rows">
                  <div class="ob3-row">
                    <PlayerAvatar :identity="signedInIdentity" :size="48" badge />
                    <span class="ob3-row-main">
                      <span class="uf-t3">{{ signedInAs.name }}</span>
                      <span class="uf-t4">{{ signedInAs.email }}</span>
                    </span>
                    <span class="ob3-signed" aria-label="Signed in"><UfIcon name="check" :size="18" /></span>
                  </div>
                </div>
                <div class="ob3-group">
                  <span class="uf-label">Still to do</span>
                  <ol class="ob3-todo">
                    <li v-for="label in stepLabels.slice(1)" :key="label" class="uf-t3">{{ label }}</li>
                  </ol>
                  <p class="uf-t4">Steps you’ve already done are skipped.</p>
                </div>
              </template>
              <template v-else>
                <h2 class="uf-t1">Sign in to UpForge</h2>
                <p class="uf-t2">Signed in on upforge.gg? Sign in with your browser. No password needed.</p>
                <div v-if="browserCode" class="ob3-group" data-testid="onboarding-browser-waiting">
                  <p v-if="browserSignUp" class="uf-t4" role="status">Create your account in your browser. When you're done, approve the app there. Check it shows this code:</p>
                  <p v-else class="uf-t4" role="status">Approve in your browser. Check it shows this code:</p>
                  <p class="ob3-code" data-testid="onboarding-browser-code">{{ browserCode }}</p>
                  <div class="ob3-inline">
                    <button type="button" class="uf-link" @click="cancelBrowserSignIn">Cancel</button>
                  </div>
                </div>
                <p v-if="showReturnNote && !browserCode" class="uf-t4" role="status">{{ returnNote }}</p>
                <p v-if="signInError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ signInError }}</p>
                <div class="ob3-inline">
                  <button v-if="isPreview && !isAuthed" type="button" class="uf-btn-secondary" @click="nextStep">
                    Continue without signing in
                  </button>
                  <button type="button" class="uf-link" :disabled="browserBusy" data-testid="onboarding-create-account" @click="openRegister">New to UpForge? Create account</button>
                </div>
                <span class="uf-label">Or use your email</span>
                <div class="ob3-fields">
                  <label class="ob3-field">
                    <span class="uf-label">Email</span>
                    <input
                      id="onboarding-email"
                      v-model="email"
                      type="email"
                      placeholder="your@email.com"
                      autocomplete="email"
                      class="ob3-input"
                      @keydown.enter.prevent="handleSignIn"
                    />
                  </label>
                  <label class="ob3-field">
                    <span class="uf-label">Password</span>
                    <input
                      id="onboarding-password"
                      v-model="password"
                      type="password"
                      placeholder="••••••••"
                      autocomplete="current-password"
                      class="ob3-input"
                      @keydown.enter.prevent="handleSignIn"
                    />
                  </label>
                </div>
                <div v-if="needsVerification" class="ob3-inline">
                  <button type="button" class="uf-link" :disabled="resending" @click="resend(email)">
                    {{ resending ? 'Sending…' : 'Resend verification email →' }}
                  </button>
                </div>
                <p v-if="resendNote" class="uf-t4" role="status">{{ resendNote }}</p>
                <p v-if="resendError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ resendError }}</p>
                <div class="ob3-inline">
                  <button type="button" class="uf-btn-secondary" :disabled="signInLoading || browserBusy" data-testid="onboarding-email-signin" @click="handleSignIn">
                    {{ signInLoading ? 'Signing in…' : 'Sign in with email' }}
                  </button>
                </div>
                <p v-if="isPreview" class="uf-t4">Sign-in optional in preview · account links won&apos;t save</p>
              </template>
            </div>

            <!-- 2 · Game -->
            <div v-else-if="step === 2" key="step2" class="ob3-step">
              <h2 class="uf-t1">Which game do you play most?</h2>
              <p class="uf-t2">Coaching, recording and the dashboard follow this pick. You can change it later.</p>
              <div class="ob3-rows">
                <button
                  v-for="game in GAMES"
                  :key="game.id"
                  type="button"
                  class="ob3-row ob3-choice"
                  :class="{ 'is-on': selectedGame === game.id }"
                  :aria-pressed="selectedGame === game.id"
                  @click="selectedGame = game.id"
                >
                  <img :src="ONBOARDING_GAME_LOGOS[game.id]" alt="" class="ob3-logo" />
                  <span class="ob3-row-main">
                    <span class="uf-t3">{{ game.name }}</span>
                    <span class="uf-t4">{{ game.desc }}</span>
                  </span>
                  <span v-if="selectedGame === game.id" class="ob3-tick"><UfIcon name="check" :size="18" /></span>
                </button>
              </div>
            </div>

            <!-- 3 · Account link -->
            <div v-else-if="step === 3" key="step3" class="ob3-step">
              <h2 class="uf-t1">Link your {{ gameCaptureLabel }} account</h2>
              <p class="uf-t2">{{ accountStepBlurb }}</p>

              <!-- Valorant multi-account -->
              <template v-if="selectedGame === 'valorant'">
                <p v-if="accountsLoading" class="ob3-status uf-t4" role="status">
                  <span class="ob3-dot is-live" />Loading linked accounts…
                </p>

                <div v-else-if="riotAccounts.length" class="ob3-group">
                  <p class="uf-label">Linked accounts</p>
                  <div class="ob3-rows">
                    <div
                      v-for="account in riotAccounts"
                      :key="account.id"
                      class="ob3-row"
                      :class="{ 'is-on': account.is_active }"
                    >
                      <span class="ob3-row-main">
                        <span class="uf-t3">{{ account.riot_name }}#{{ account.riot_tag }}</span>
                        <span class="uf-t4">
                          <span v-if="account.is_active" class="ob3-red">Active · </span>{{ account.is_active ? 'Used for recording' : 'Linked' }}<span v-if="account.riot_region"> · {{ account.riot_region.toUpperCase() }}</span>
                        </span>
                      </span>
                      <button
                        v-if="!account.is_active && account.id > 0"
                        type="button"
                        class="uf-link"
                        :disabled="riotBusy"
                        @click="activateRiot(account.id)"
                      >
                        Set active
                      </button>
                    </div>
                  </div>
                  <p class="uf-t4">
                    {{ riotAccounts.length }} of {{ riotAccountsMax }} used<span v-if="riotAccountsMax > 1">. Desktop auto-switches when you queue on a linked account.</span>
                  </p>
                </div>

                <div v-if="!accountsLoading && showRiotForm" class="ob3-group">
                  <p class="uf-t4">
                    {{ riotAccounts.length ? 'Add another Riot ID (alt / smurf).' : 'Your Riot ID from the Valorant home screen (Name#Tag).' }}
                  </p>
                  <div class="ob3-grid3">
                    <input v-model="riotName" type="text" placeholder="Name" aria-label="Riot name" class="ob3-input" />
                    <input v-model="riotTag" type="text" placeholder="Tag" aria-label="Riot tag" class="ob3-input" />
                    <select v-model="riotRegion" aria-label="Region" class="ob3-input">
                      <option value="na">NA</option>
                      <option value="eu">EU</option>
                      <option value="ap">AP</option>
                      <option value="kr">KR</option>
                      <option value="latam">LATAM</option>
                      <option value="br">BR</option>
                    </select>
                  </div>
                  <div class="ob3-inline">
                    <button type="button" class="uf-btn-secondary" :disabled="riotBusy" @click="linkValorant">
                      {{ riotBusy ? 'Linking…' : riotAccounts.length ? 'Link account' : 'Link Riot account' }}
                    </button>
                    <button v-if="riotAccounts.length" type="button" class="uf-link" @click="showRiotForm = false">Cancel</button>
                  </div>
                </div>

                <div v-if="!accountsLoading && !showRiotForm && riotAccountsCanAdd" class="ob3-inline">
                  <button type="button" class="uf-btn-secondary" @click="showRiotForm = true">
                    {{ riotAccounts.length ? 'Add another account' : 'Link Riot account' }}
                  </button>
                </div>

                <p v-if="!accountsLoading && !showRiotForm && riotAccounts.length && !riotAccountsCanAdd" class="uf-t4">
                  Account limit reached on your plan. Upgrade later for more Valorant accounts.
                </p>

                <p v-if="accountError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ accountError }}</p>
                <p v-if="accountSuccess" class="ob3-status uf-t4" role="status"><span class="ob3-dot is-ok" />{{ accountSuccess }}</p>
              </template>

              <!-- CS2 -->
              <template v-else-if="selectedGame === 'cs2'">
                <div class="ob3-fields">
                  <label class="ob3-field">
                    <span class="uf-label">Steam / in-game name</span>
                    <input v-model="cs2SteamName" type="text" placeholder="Matches your CS2 name" class="ob3-input" />
                  </label>
                  <div class="ob3-field">
                    <label for="ob3-faceit" class="uf-label">FACEIT (optional)</label>
                    <div class="ob3-inline ob3-nowrap">
                      <input id="ob3-faceit" v-model="faceitNickname" type="text" placeholder="FACEIT nickname" class="ob3-input" />
                      <button type="button" class="uf-btn-secondary" :disabled="accountBusy" @click="linkFaceit">
                        {{ accountBusy ? '…' : 'Link' }}
                      </button>
                    </div>
                  </div>
                </div>
                <div class="ob3-inline">
                  <button type="button" class="uf-btn-secondary" :disabled="accountBusy" @click="saveCs2">
                    {{ accountBusy ? 'Saving…' : 'Save CS2 name' }}
                  </button>
                </div>
                <p v-if="cs2Linked" class="ob3-status uf-t4" role="status">
                  <span class="ob3-dot is-ok" />CS2 identity saved<span v-if="cs2SteamId">: {{ cs2SteamId }}</span>
                </p>
                <p v-if="accountError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ accountError }}</p>
              </template>

              <!-- Deadlock -->
              <template v-else-if="selectedGame === 'deadlock'">
                <p v-if="deadlockLinked" class="ob3-status uf-t3" role="status"><span class="ob3-dot is-ok" />Steam profile connected</p>
                <template v-else>
                  <div class="ob3-inline ob3-nowrap">
                    <input
                      v-model="steamSearch"
                      type="text"
                      placeholder="Steam name or ID"
                      aria-label="Steam name or ID"
                      class="ob3-input"
                      @keydown.enter.prevent="searchDeadlock"
                    />
                    <button type="button" class="uf-btn-secondary" :disabled="accountBusy" @click="searchDeadlock">
                      {{ accountBusy ? '…' : 'Search' }}
                    </button>
                  </div>
                  <ul v-if="steamResults.length" class="ob3-rows">
                    <li v-for="player in steamResults" :key="player.account_id">
                      <button type="button" class="ob3-row ob3-choice" @click="connectDeadlock(player.account_id)">
                        <span class="ob3-row-main uf-t3">{{ player.personaname }}</span>
                      </button>
                    </li>
                  </ul>
                </template>
                <p v-if="accountError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ accountError }}</p>
                <p v-if="accountSuccess" class="ob3-status uf-t4" role="status"><span class="ob3-dot is-ok" />{{ accountSuccess }}</p>
              </template>

              <!-- LoL -->
              <template v-else>
                <p v-if="lolLinked" class="ob3-status uf-t3" role="status"><span class="ob3-dot is-ok" />{{ lolDisplayName }}</p>
                <template v-else>
                  <div class="ob3-grid3">
                    <input v-model="lolName" type="text" placeholder="Name" aria-label="Riot name" class="ob3-input" />
                    <input v-model="lolTag" type="text" placeholder="Tag" aria-label="Riot tag" class="ob3-input" />
                    <select v-model="lolPlatform" aria-label="Platform" class="ob3-input">
                      <option v-for="p in LOL_PLATFORMS" :key="p.value" :value="p.value">{{ p.label }}</option>
                    </select>
                  </div>
                  <div class="ob3-inline">
                    <button type="button" class="uf-btn-secondary" :disabled="accountBusy" @click="linkLol">
                      {{ accountBusy ? 'Linking…' : 'Link League account' }}
                    </button>
                  </div>
                </template>
                <p v-if="accountError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ accountError }}</p>
                <p v-if="accountSuccess" class="ob3-status uf-t4" role="status"><span class="ob3-dot is-ok" />{{ accountSuccess }}</p>
              </template>
            </div>

            <!-- 4 · Automatic capture check. This is the end of required setup. -->
            <div v-else-if="step === 4" key="step4" class="ob3-step">
              <h2 class="uf-t1">{{ isPreview ? 'Capture check' : obsError ? 'Recording needs attention' : recordingSetupReady ? 'Recording check passed' : 'Checking your recording' }}</h2>
              <p class="uf-t2">UpForge prepares OBS automatically. You can open the app while we check that it can save your matches.</p>

              <div class="ob3-rows">
                <div class="ob3-row">
                  <img :src="ONBOARDING_GAME_LOGOS[selectedGame]" alt="" class="ob3-logo" />
                  <span class="ob3-row-main">
                    <span class="uf-t3">{{ gameCaptureLabel }}</span>
                    <span class="uf-t4 ob3-break">{{ accountSummary }}</span>
                  </span>
                  <button type="button" class="uf-link" :disabled="obsConnecting" @click="editGame">Change</button>
                </div>
              </div>

              <div class="ob3-group" :aria-busy="obsConnecting">
                <p class="ob3-status uf-t3" role="status" aria-live="polite">
                  <span
                    class="ob3-dot"
                    :class="`is-${recordingCheckTone({ error: Boolean(obsError), ready: recordingSetupReady, connecting: obsConnecting })}`"
                  />
                  {{ isPreview ? 'Preview only' : obsConnecting ? guidedSetupLabel : obsError ? 'Recording needs attention' : recordingSetupReady ? 'OBS connected. Recording test passed.' : 'Checking OBS…' }}
                </p>
                <p v-if="obsError" role="alert" class="uf-t4 ob3-gold">{{ obsError }}</p>
                <p v-else-if="recordingSetupReady" class="uf-t4">
                  OBS {{ guidedStudioVersion }} can save a recording. Check that the game picture is visible before your first match.
                </p>
                <p v-else-if="obsConnecting" class="uf-t4">This runs in the background. If Windows asks, approve the OBS installation.</p>
                <div v-if="obsInstallShowing" class="ob3-install" role="group" aria-label="OBS install progress">
                  <progress class="ob3-install-bar" max="100" :value="obsInstallBarValue ?? undefined" :aria-valuetext="obsInstallLine" />
                  <p class="uf-t4 ob3-num" aria-live="polite">{{ obsInstallLine }}</p>
                </div>
                <div v-if="obsError" class="ob3-inline">
                  <button type="button" class="uf-btn-secondary" :disabled="obsConnecting || isPreview" @click="setupRecordingAutomatically">Check again</button>
                  <button type="button" class="uf-link" @click="openObsDownload">Get OBS from the official website</button>
                </div>
                <p v-if="obsError && obsWaitingForInstall" class="uf-t4" role="status">Waiting for OBS… we'll check again when you're back.</p>
              </div>

              <p v-if="selectedGame === 'cs2' && !isPreview" class="ob3-status uf-t4" role="note"><span class="ob3-dot is-warn" />{{ CS2_RESTART_ASK }}</p>
              <div v-if="!isPreview" class="ob3-group">
                <p class="uf-label">Where recordings are saved</p>
                <div class="ob3-row">
                  <span class="ob3-row-main">
                    <span class="uf-t3 ob3-break" :title="saveFolder">{{ saveFolder ? shortFolderLabel(saveFolder) : 'Default folder' }}</span>
                    <span class="uf-t4">Full matches use about 1.3 GB each. Pick a drive with space. Local copies are removed after {{ recordingKeepDays }} days unless you change it in Settings.</span>
                  </span>
                  <button type="button" class="uf-link" :disabled="saveFolderBusy" @click="chooseSaveFolder">Change</button>
                </div>
                <p v-if="saveFolderError" role="alert" class="uf-t4 ob3-gold">{{ saveFolderError }}</p>
              </div>
              <details class="ob3-details">
                <summary class="uf-t4">Already use OBS?</summary>
                <p class="uf-t4">UpForge adds its own scene and records with its own OBS profile, then switches back to yours after each match. Your scenes, canvas and recording folder stay as they are. If a recording, stream or replay buffer is active, finish it and check again.</p>
              </details>
              <fieldset class="ob3-group ob3-choice">
                <legend class="uf-label">After each match</legend>
                <label class="ob3-coach uf-t4">
                  <input type="radio" name="auto-analyse" :checked="autoAnalyseChosen" :disabled="isPreview" @change="chooseAutoAnalyse(true)">
                  <span><span class="uf-t3">{{ AUTO_ANALYSE_CHOICE_LABEL }}</span> — {{ AUTO_ANALYSE_CHOICE_HINT }}</span>
                </label>
                <label class="ob3-coach uf-t4">
                  <input type="radio" name="auto-analyse" :checked="!autoAnalyseChosen" :disabled="isPreview" @change="chooseAutoAnalyse(false)">
                  <span>I'll choose which matches to analyse (recordings stay on this PC)</span>
                </label>
              </fieldset>
              <fieldset v-if="isWindowsPlatform" class="ob3-group ob3-choice">
                <legend class="uf-label">When your PC starts</legend>
                <label class="ob3-coach uf-t4">
                  <input type="radio" name="launch-on-startup" :checked="launchOnStartupChosen" :disabled="isPreview" @change="chooseLaunchOnStartup(true)">
                  <span><span class="uf-t3">{{ LAUNCH_ON_STARTUP_CHOICE_LABEL }}</span> — {{ LAUNCH_ON_STARTUP_CHOICE_HINT }}</span>
                </label>
                <label class="ob3-coach uf-t4">
                  <input type="radio" name="launch-on-startup" :checked="!launchOnStartupChosen" :disabled="isPreview" @change="chooseLaunchOnStartup(false)">
                  <span>I'll open UpForge myself</span>
                </label>
              </fieldset>
              <p v-if="isPreview" class="uf-t4">This preview does not change OBS.</p>
              <p v-if="bonusEligible" class="uf-t4">Your first Pro match review is included. Try it when you're ready to play; it isn't required to finish setup.</p>
              <p v-if="!recordingSetupReady" class="uf-t4">Recording is not verified yet. You can check it again in Settings → Recording.</p>
              <p v-if="completeError" role="alert" class="ob3-status uf-t4"><span class="ob3-dot is-error" />{{ completeError }}</p>
            </div>

            <!-- 5 · First match -->
            <div v-else-if="step === 5" key="step5" class="ob3-step">
              <h2 class="uf-t1 ob3-title">
                <span v-if="missionActive" class="ob3-dot" :class="`is-${missionStageTone(missionStage)}`" aria-hidden="true" />
                <span>{{ missionCopy.title }}</span>
                <span v-if="missionStage === 'recording'" class="uf-d4 ob3-red">{{ missionRecordingDuration }}</span>
              </h2>
              <p class="uf-t2" :class="{ 'ob3-gold': !recordingSetupReady }">{{ missionCopy.body }}</p>
              <p v-if="selectedGame === 'valorant'" class="uf-t4">{{ VALORANT_FOCUS_DESKTOP_ONLY }}</p>
              <!-- Roster flow: optional reminder; does not change the step's logic. -->
              <label class="ob3-coach uf-t4"><input v-model="coachInviteLater" type="checkbox"> I have a coach. Remind me to join them.</label>
              <!-- Starting report: the AI read of this player's last matches for the game they picked. -->
              <StartingReportCardV3 v-if="isAuthed" :game="selectedGame" mode="onboarding" />

              <template v-if="missionActive">
                <p v-if="isAdmin && missionIsAdminTest" class="ob3-status uf-t4">
                  <span class="ob3-dot is-warn" />Admin test mode. This analysis is excluded from activation analytics.
                </p>

                <!-- Upload + analysis progress -->
                <div v-if="['processing', 'waiting_match_data', 'uploading', 'analysing'].includes(missionStage)" class="ob3-group">
                  <div class="ob3-split">
                    <span class="uf-label">Match progress</span>
                    <span class="uf-t4">{{ missionElapsed || 'Starting' }}</span>
                  </div>
                  <div class="ob3-bar" aria-hidden="true"><span :style="{ width: `${missionProgressPercent}%` }" /></div>
                  <div class="ob3-rows">
                    <div v-for="row in missionProgressRows" :key="row.key" class="ob3-row" :class="{ 'is-pending': row.state === 'pending' }">
                      <span class="ob3-dot" :class="`is-${progressRowTone(row.state)}`" aria-hidden="true" />
                      <span class="ob3-row-main">
                        <span class="uf-t3">{{ row.label }}</span>
                        <span class="uf-t4">{{ row.detail }}</span>
                      </span>
                      <UfIcon v-if="row.state === 'complete'" name="check" :size="16" class="ob3-win" />
                    </div>
                  </div>
                  <p class="uf-label">While you wait</p>
                  <p class="uf-t2">{{ missionTip }}</p>
                  <p class="uf-t4">
                    You can close this screen. Processing continues safely, and we will email you when the report is ready. Starting another match pauses local upload work to protect performance.
                  </p>
                </div>

                <!-- Capture checks -->
                <div v-if="missionIsCaptureStage" class="ob3-group">
                  <div class="ob3-checks">
                    <div v-for="check in missionCaptureChecks" :key="check.label" class="ob3-check">
                      <span class="uf-label ob3-status"><span class="ob3-dot" :class="`is-${captureCheckTone(check.state)}`" />{{ check.label }}</span>
                      <span class="uf-t3" :class="{ 'ob3-gold': check.state === 'error', 'ob3-faint': check.state === 'pending' }">{{ check.value }}</span>
                    </div>
                  </div>
                  <p class="ob3-status uf-t4">
                    <span class="ob3-dot" :class="`is-${missionCaptureToneV3}`" />{{ missionCaptureMessage }}
                  </p>
                </div>

                <div v-if="missionCapturePreview && missionIsCaptureStage" class="ob3-group">
                  <img :src="missionCapturePreview" alt="Live OBS game capture preview" class="ob3-preview-img" />
                  <div class="ob3-split">
                    <span class="uf-t4">This is what OBS can see. The preview stays on your PC.</span>
                    <span class="ob3-status uf-t4">
                      <span class="ob3-dot" :class="missionCaptureVerified ? 'is-ok' : 'is-warn'" />{{ missionCaptureVerified ? 'Capture verified' : 'Capture not ready' }}
                    </span>
                  </div>
                  <template v-if="!missionCaptureVerified">
                    <p class="uf-t3">Can you see Valorant in this preview?</p>
                    <p class="uf-t4">Confirm only if this is the picture you want UpForge to record.</p>
                    <div class="ob3-inline">
                      <button type="button" class="uf-btn-primary" :disabled="saving" @click="confirmMissionCapture">
                        <span>Yes, I can see it</span>
                      </button>
                      <button type="button" class="uf-btn-secondary" :disabled="saving" @click="rejectMissionCapture">No, fix capture</button>
                    </div>
                  </template>
                </div>

                <div
                  v-else-if="missionIsCaptureStage && (missionRuntime.currentGame === 'valorant' || missionRuntime.valorantClientOpen)"
                  class="ob3-group"
                >
                  <p class="ob3-status uf-t3"><span class="ob3-dot is-warn" />UpForge cannot verify the Valorant picture yet</p>
                  <p class="uf-t4">Bring Valorant to the foreground. Do not queue until the preview appears above.</p>
                </div>

                <div
                  v-if="missionIsCaptureStage && (missionCaptureReadiness === 'obs_disconnected' || missionCaptureReadiness === 'capture_blocked')"
                  class="ob3-group"
                >
                  <div class="ob3-inline">
                    <button
                      v-if="missionCaptureReadiness === 'obs_disconnected'"
                      type="button"
                      class="uf-btn-primary"
                      :disabled="obsConnecting"
                      @click="reconnectMissionObs"
                    >
                      <span>{{ obsConnecting ? 'Reconnecting…' : 'Reconnect OBS' }}</span>
                    </button>
                    <button
                      v-if="missionCaptureReadiness === 'capture_blocked'"
                      type="button"
                      class="uf-btn-secondary"
                      :disabled="saving"
                      @click="retryMissionCapture()"
                    >
                      Recheck capture
                    </button>
                  </div>
                  <template v-if="missionCaptureSupportNeeded">
                    <p class="ob3-status uf-t3"><span class="ob3-dot is-warn" />OBS may need administrator access</p>
                    <p class="uf-t4">Some Valorant setups block the OBS game hook. Restart OBS with Windows administrator access, then UpForge will reconnect automatically.</p>
                    <div class="ob3-inline">
                      <button type="button" class="uf-btn-secondary" :disabled="obsElevating" @click="restartMissionObsElevated">
                        {{ obsElevating ? 'Waiting for Windows…' : 'Restart OBS as administrator' }}
                      </button>
                      <button type="button" class="uf-link" :disabled="obsElevating" @click="openCaptureSupport">Still black? Get help on Discord</button>
                    </div>
                    <p v-if="obsElevationError" class="ob3-status uf-t4" role="alert"><span class="ob3-dot is-error" />{{ obsElevationError }}</p>
                  </template>
                </div>

                <!-- Result, inline -->
                <div v-if="missionStage === 'ready' && missionStats" class="ob3-stats">
                  <div>
                    <span class="uf-label">K / D / A</span>
                    <span class="uf-d4">{{ missionStats.kills }} / {{ missionStats.deaths }} / {{ missionStats.assists }}</span>
                  </div>
                  <span class="uf-hair-v" />
                  <div>
                    <span class="uf-label">Score</span>
                    <span class="uf-d4">{{ missionScore ? `${missionScore.allyScore} - ${missionScore.enemyScore}` : 'n/a' }}</span>
                  </div>
                  <span class="uf-hair-v" />
                  <div>
                    <span class="uf-label">Evidence</span>
                    <span class="uf-t3">{{ missionKills }} verified kills · {{ missionDuelClips }} duel clips</span>
                  </div>
                </div>

                <p v-if="missionHasRiotStats" class="ob3-status uf-t4"><span class="ob3-dot is-ok" />Riot match data matched to this recording.</p>

                <p v-if="missionStage === 'failed' && missionRetryMessage" class="ob3-status uf-t4" role="status">{{ missionRetryMessage }}</p>
                <div class="ob3-inline">
                  <button v-if="missionStage === 'ready'" type="button" class="uf-btn-primary" @click="openBonusAnalysis">
                    <span>Open my Pro analysis</span>
                  </button>
                  <button v-else-if="missionStage === 'failed'" type="button" class="uf-btn-primary" :disabled="missionRetrying" @click="retryMission">
                    <span>{{ missionRetrying ? 'Trying again…' : missionRetryKind === 'open' ? 'Open this recording' : 'Try again' }}</span>
                  </button>
                  <button type="button" class="uf-link" @click="skipBonusMission">End free analysis setup</button>
                </div>
              </template>
            </div>
          </Transition>
        </div>

        <!-- One primary action per step -->
        <footer v-if="!initializing && step <= 4" class="ob3-foot">
          <template v-if="step === 1">
            <button v-if="isAuthed" type="button" class="uf-btn-primary" @click="resumeAccountSetup">
              <span>Continue</span>
            </button>
            <button v-else type="button" class="uf-btn-primary" :disabled="signInLoading || browserBusy" data-testid="onboarding-browser-signin" @click="startBrowserSignIn">
              <span>{{ browserCode ? 'Waiting for your browser…' : browserBusy ? 'Opening your browser…' : 'Sign in with your browser' }}</span>
            </button>
          </template>
          <button v-else-if="step === 2" type="button" class="uf-btn-primary" :disabled="accountsLoading" @click="nextStep">
            <span>{{ accountsLoading ? 'Checking account…' : 'Continue' }}</span>
          </button>
          <template v-else-if="step === 3">
            <button
              type="button"
              class="uf-btn-primary"
              :disabled="accountBusy || riotBusy || accountsLoading"
              @click="nextStep"
            >
              <span>{{ accountLinked ? 'Continue' : 'Continue without linking' }}</span>
            </button>
            <span class="uf-t4">Manage accounts anytime in Settings → General</span>
          </template>
          <template v-else>
            <button type="button" class="uf-btn-primary" :disabled="saving" @click="handleComplete()">
              <span>{{ saving ? 'Opening…' : 'Open UpForge' }}</span>
            </button>
            <button
              v-if="recordingSetupReady && bonusEligible"
              type="button"
              class="uf-btn-secondary"
              :disabled="saving || bonusLoading"
              @click="startBonusMission"
            >
              Try my free match review
            </button>
          </template>
        </footer>
      </section>
    </template>
    <template v-else>
    <div class="wiz-shell dash-panel w-full max-w-xl max-h-full flex flex-col overflow-hidden relative">
      <div class="shrink-0 flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-white/[0.07]">
        <button
          v-if="!initializing && step > 2 && !missionActive"
          type="button"
          class="w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-200 hover:bg-white/[0.05] transition-colors"
          aria-label="Back"
          :disabled="obsConnecting"
          @click="prevStep"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-4 h-4">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div v-else class="w-8" />

        <div class="flex-1 min-w-0 px-2">
          <p class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-400 text-center">
            {{ initializing ? 'Getting ready' : stepLabels[step - 1] }}
          </p>
        </div>

        <div class="w-8" />
      </div>

      <div class="relative min-h-0 overflow-x-hidden overflow-y-auto">
        <Transition :name="slideDir">
            <!-- 1 · Account -->
            <div v-if="initializing" key="loading" class="wiz-step" role="status">
              <h2 class="text-[22px] font-black text-white tracking-tight">Getting your account ready</h2>
              <p class="text-sm text-gray-400 mt-2">Checking your saved game and linked account.</p>
            </div>
            <div v-else-if="step === 1" key="step1" class="wiz-step">
              <template v-if="isAuthed">
                <h2 class="text-[22px] font-black text-white tracking-tight">You’re signed in</h2>
                <p class="text-sm text-gray-500 mt-2 mb-6">
                  Your UpForge account is connected.
                </p>
                <button type="button" class="btn-primary w-full" @click="resumeAccountSetup">
                  Continue
                </button>
              </template>
              <template v-else>
                <h2 class="text-[22px] font-black text-white tracking-tight">Sign in</h2>
                <p class="text-sm text-gray-500 mt-2 mb-6">
                  Use your UpForge account. New here? Create one on the website, then come back.
                </p>

                <div class="space-y-3 mb-5">
                  <div>
                    <label for="onboarding-email" class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-500 block mb-2">
                      Email
                    </label>
                    <input
                      id="onboarding-email"
                      v-model="email"
                      type="email"
                      placeholder="your@email.com"
                      autocomplete="email"
                      class="wiz-input"
                      @keydown.enter.prevent="handleSignIn"
                    />
                  </div>
                  <div>
                    <label for="onboarding-password" class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-500 block mb-2">
                      Password
                    </label>
                    <input
                      id="onboarding-password"
                      v-model="password"
                      type="password"
                      placeholder="••••••••"
                      autocomplete="current-password"
                      class="wiz-input"
                      @keydown.enter.prevent="handleSignIn"
                    />
                  </div>
                </div>

                <p v-if="showReturnNote" class="text-[12px] text-gray-300 mb-4" role="status">{{ returnNote }}</p>
                <p v-if="signInError" class="text-[12px] text-red-400 mb-4">{{ signInError }}</p>
                <div v-if="needsVerification" class="mb-4 text-[12px]">
                  <button type="button" class="text-[#ff4655] font-semibold hover:underline" :disabled="resending" @click="resend(email)">
                    {{ resending ? 'Sending…' : 'Resend verification email' }}
                  </button>
                  <p v-if="resendNote" class="text-gray-400 mt-1.5" role="status">{{ resendNote }}</p>
                  <p v-if="resendError" class="text-red-400 mt-1.5" role="alert">{{ resendError }}</p>
                </div>

                <button
                  type="button"
                  class="btn-primary w-full"
                  :disabled="signInLoading"
                  @click="handleSignIn"
                >
                  {{ signInLoading ? 'Signing in…' : 'Sign in' }}
                </button>

                <button
                  v-if="isPreview && !isAuthed"
                  type="button"
                  class="btn-ghost w-full mt-2.5"
                  @click="nextStep"
                >
                  Continue without signing in
                </button>

                <p class="text-[12px] text-gray-600 text-center mt-4">
                  New to UpForge?
                  <button type="button" class="text-[#ff4655] font-semibold hover:underline" @click="openRegister">
                    Create account
                  </button>
                </p>
              </template>
            </div>

            <!-- 2 · Game -->
            <div v-else-if="step === 2" key="step2" class="wiz-step">
              <h2 class="text-[22px] font-black text-white tracking-tight leading-tight">Primary game</h2>
              <p class="text-sm text-gray-500 mt-2 mb-6 leading-relaxed">
                Coaching, recording, and the dashboard follow this pick. You can change it later.
              </p>

              <div class="space-y-2.5 mb-8">
                <button
                  v-for="game in GAMES"
                  :key="game.id"
                  type="button"
                  class="relative w-full h-[72px] rounded-xl overflow-hidden text-left transition-colors focus:outline-none"
                  :class="
                    selectedGame === game.id
                      ? 'ring-2 ring-[#ff4655] ring-offset-2 ring-offset-[#111111]'
                      : 'ring-1 ring-white/[0.08] hover:ring-white/[0.16]'
                  "
                  :aria-pressed="selectedGame === game.id"
                  @click="selectedGame = game.id"
                >
                  <img :src="game.img" :alt="game.name" class="absolute inset-0 w-full h-full object-cover" />
                  <div class="absolute inset-0 bg-gradient-to-r from-black/85 via-black/55 to-black/25" />
                  <div class="absolute inset-0 flex items-center px-4">
                    <div class="flex items-center gap-3 min-w-0">
                      <span
                        class="h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0"
                        :class="
                          selectedGame === game.id
                            ? 'border-[#ff4655] bg-[#ff4655]'
                            : 'border-white/30 bg-black/40'
                        "
                      >
                        <svg
                          v-if="selectedGame === game.id"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="white"
                          stroke-width="3.5"
                          class="w-2.5 h-2.5"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      </span>
                      <div class="min-w-0">
                        <p class="text-sm font-black text-white">{{ game.name }}</p>
                        <p class="text-[12px] text-gray-400 truncate mt-0.5">{{ game.desc }}</p>
                      </div>
                    </div>
                  </div>
                </button>
              </div>

            </div>

            <!-- 3 · Account link -->
            <div v-else-if="step === 3" key="step3" class="wiz-step">
              <h2 class="text-[22px] font-black text-white tracking-tight leading-tight">
                Link {{ gameCaptureLabel }}
              </h2>
              <p class="text-sm text-gray-500 mt-2 mb-6 leading-relaxed">{{ accountStepBlurb }}</p>

              <!-- Valorant multi-account -->
              <template v-if="selectedGame === 'valorant'">
                <div v-if="accountsLoading" class="text-xs text-gray-500 mb-6">Loading linked accounts…</div>

                <div v-else-if="riotAccounts.length" class="space-y-2.5 mb-5">
                  <p class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-500">
                    Linked accounts
                  </p>
                  <div
                    v-for="account in riotAccounts"
                    :key="account.id"
                    class="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <p class="text-sm font-semibold text-white truncate">
                          {{ account.riot_name }}<span class="text-[#ff4655]">#{{ account.riot_tag }}</span>
                        </p>
                        <span
                          v-if="account.is_active"
                          class="text-[12px] font-bold uppercase tracking-wide text-[#ff4655] border border-[#ff4655]/25 bg-[#ff4655]/10 px-1.5 py-0.5 rounded"
                        >Active</span>
                      </div>
                      <p class="text-[12px] text-gray-500 mt-1">
                        {{ account.is_active ? 'Used for recording' : 'Linked' }}
                        <span v-if="account.riot_region"> · {{ account.riot_region.toUpperCase() }}</span>
                      </p>
                    </div>
                    <button
                      v-if="!account.is_active && account.id > 0"
                      type="button"
                      class="btn-ghost shrink-0 !text-[12px]"
                      :disabled="riotBusy"
                      @click="activateRiot(account.id)"
                    >
                      Set active
                    </button>
                  </div>
                  <p class="text-[12px] text-gray-600 pt-1">
                    {{ riotAccounts.length }} of {{ riotAccountsMax }} used
                    <span v-if="riotAccountsMax > 1">. Desktop auto-switches when you queue on a linked account.</span>
                  </p>
                </div>

                <div v-if="!accountsLoading && showRiotForm" class="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 mb-5 space-y-3">
                  <p class="text-[12px] text-gray-500">
                    {{ riotAccounts.length ? 'Add another Riot ID (alt / smurf).' : 'Your Riot ID from the Valorant home screen (Name#Tag).' }}
                  </p>
                  <div class="grid grid-cols-3 gap-2.5">
                    <input v-model="riotName" type="text" placeholder="Name" class="wiz-input" />
                    <input v-model="riotTag" type="text" placeholder="Tag" class="wiz-input" />
                    <select v-model="riotRegion" class="wiz-input">
                      <option value="na">NA</option>
                      <option value="eu">EU</option>
                      <option value="ap">AP</option>
                      <option value="kr">KR</option>
                      <option value="latam">LATAM</option>
                      <option value="br">BR</option>
                    </select>
                  </div>
                  <div class="flex gap-2">
                    <button
                      v-if="riotAccounts.length"
                      type="button"
                      class="btn-secondary"
                      @click="showRiotForm = false"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      class="btn-primary flex-1"
                      :disabled="riotBusy"
                      @click="linkValorant"
                    >
                      {{ riotBusy ? 'Linking…' : riotAccounts.length ? 'Link account' : 'Link Riot account' }}
                    </button>
                  </div>
                </div>

                <button
                  v-if="!accountsLoading && !showRiotForm && riotAccountsCanAdd"
                  type="button"
                  class="btn-secondary w-full mb-5"
                  @click="showRiotForm = true"
                >
                  {{ riotAccounts.length ? 'Add another account' : 'Link Riot account' }}
                </button>

                <p
                  v-if="!accountsLoading && !showRiotForm && riotAccounts.length && !riotAccountsCanAdd"
                  class="text-[12px] text-gray-500 mb-5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3"
                >
                  Account limit reached on your plan. Upgrade later for more Valorant accounts.
                </p>

                <p v-if="accountError" class="text-[12px] text-red-400 mb-4">{{ accountError }}</p>
                <p v-if="accountSuccess" class="text-[12px] text-emerald-400 mb-4">{{ accountSuccess }}</p>
              </template>

              <!-- CS2 -->
              <template v-else-if="selectedGame === 'cs2'">
                <div class="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 mb-5 space-y-4">
                  <div>
                    <label class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-500 block mb-2">
                      Steam / in-game name
                    </label>
                    <input v-model="cs2SteamName" type="text" placeholder="Matches your CS2 name" class="wiz-input" />
                  </div>
                  <div>
                    <label class="text-[12px] font-bold uppercase tracking-[0.14em] text-gray-500 block mb-2">
                      FACEIT <span class="normal-case tracking-normal font-medium text-gray-600">(optional)</span>
                    </label>
                    <div class="flex gap-2">
                      <input v-model="faceitNickname" type="text" placeholder="FACEIT nickname" class="wiz-input flex-1" />
                      <button
                        type="button"
                        class="btn-secondary shrink-0"
                        :disabled="accountBusy"
                        @click="linkFaceit"
                      >
                        {{ accountBusy ? '…' : 'Link' }}
                      </button>
                    </div>
                  </div>
                  <button type="button" class="btn-primary w-full" :disabled="accountBusy" @click="saveCs2">
                    {{ accountBusy ? 'Saving…' : 'Save CS2 name' }}
                  </button>
                </div>
                <p v-if="cs2Linked" class="text-[12px] text-emerald-400 mb-4">CS2 identity saved<span v-if="cs2SteamId">: {{ cs2SteamId }}</span></p>
                <p v-if="accountError" class="text-[12px] text-red-400 mb-4">{{ accountError }}</p>
              </template>

              <!-- Deadlock -->
              <template v-else-if="selectedGame === 'deadlock'">
                <div class="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 mb-5 space-y-3">
                  <template v-if="deadlockLinked">
                    <p class="text-sm text-emerald-300">Steam profile connected</p>
                  </template>
                  <template v-else>
                    <div class="flex gap-2">
                      <input
                        v-model="steamSearch"
                        type="text"
                        placeholder="Steam name or ID"
                        class="wiz-input flex-1"
                        @keydown.enter.prevent="searchDeadlock"
                      />
                      <button
                        type="button"
                        class="btn-secondary shrink-0"
                        :disabled="accountBusy"
                        @click="searchDeadlock"
                      >
                        {{ accountBusy ? '…' : 'Search' }}
                      </button>
                    </div>
                    <ul v-if="steamResults.length" class="space-y-1.5">
                      <li v-for="player in steamResults" :key="player.account_id">
                        <button
                          type="button"
                          class="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-left text-xs text-gray-200 hover:border-white/[0.14]"
                          @click="connectDeadlock(player.account_id)"
                        >
                          {{ player.personaname }}
                        </button>
                      </li>
                    </ul>
                  </template>
                </div>
                <p v-if="accountError" class="text-[12px] text-red-400 mb-4">{{ accountError }}</p>
                <p v-if="accountSuccess" class="text-[12px] text-emerald-400 mb-4">{{ accountSuccess }}</p>
              </template>

              <!-- LoL -->
              <template v-else>
                <div class="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 mb-5 space-y-3">
                  <template v-if="lolLinked">
                    <p class="text-sm font-semibold text-white">{{ lolDisplayName }}</p>
                  </template>
                  <template v-else>
                    <div class="grid grid-cols-3 gap-2.5">
                      <input v-model="lolName" type="text" placeholder="Name" class="wiz-input" />
                      <input v-model="lolTag" type="text" placeholder="Tag" class="wiz-input" />
                      <select v-model="lolPlatform" class="wiz-input">
                        <option v-for="p in LOL_PLATFORMS" :key="p.value" :value="p.value">{{ p.label }}</option>
                      </select>
                    </div>
                    <button type="button" class="btn-primary w-full" :disabled="accountBusy" @click="linkLol">
                      {{ accountBusy ? 'Linking…' : 'Link League account' }}
                    </button>
                  </template>
                </div>
                <p v-if="accountError" class="text-[12px] text-red-400 mb-4">{{ accountError }}</p>
                <p v-if="accountSuccess" class="text-[12px] text-emerald-400 mb-4">{{ accountSuccess }}</p>
              </template>

              <div class="wiz-actions">
                <button
                  type="button"
                  class="btn-primary w-full"
                  :disabled="accountBusy || riotBusy || accountsLoading"
                  @click="nextStep"
                >
                  {{ accountLinked ? 'Continue' : 'Continue without linking' }}
                </button>
                <p class="text-[12px] text-gray-600 text-center">
                  Manage accounts anytime in Settings → General
                </p>
              </div>
            </div>

            <!-- 4 · Automatic capture check. This is the end of required setup. -->
            <div v-else-if="step === 4" key="step4" class="wiz-step">
              <h2 class="text-[22px] font-black text-white tracking-tight">{{ isPreview ? 'Capture check' : obsError ? 'Recording needs attention' : recordingSetupReady ? 'Recording check passed' : 'Checking your recording' }}</h2>
              <p class="text-sm text-gray-400 mt-2 mb-5 leading-relaxed">
                UpForge prepares OBS automatically. You can open the app while we check that it can save your matches.
              </p>
              <div class="flex items-center justify-between gap-3 border-y border-white/[0.08] py-3 mb-5">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-white">{{ gameCaptureLabel }}</p>
                  <p class="text-xs text-gray-400 mt-1 break-words">{{ accountSummary }}</p>
                </div>
                <button type="button" class="btn-ghost shrink-0" :disabled="obsConnecting" @click="editGame">Change</button>
              </div>
              <div class="rounded-xl border px-4 py-4 mb-4"
                :class="obsError ? 'border-amber-400/30' : recordingSetupReady ? 'border-emerald-400/30' : 'border-white/[0.08]'"
                :aria-busy="obsConnecting">
                <p class="text-sm font-semibold" role="status" aria-live="polite"
                  :class="obsError ? 'text-amber-300' : recordingSetupReady ? 'text-emerald-300' : 'text-white'">
                  {{ isPreview ? 'Preview only' : obsConnecting ? guidedSetupLabel : obsError ? 'Recording needs attention' : recordingSetupReady ? 'OBS connected. Recording test passed.' : 'Checking OBS…' }}
                </p>
                <p v-if="obsError" role="alert" class="text-xs text-amber-200 mt-2 leading-relaxed">{{ obsError }}</p>
                <p v-else-if="recordingSetupReady" class="text-xs text-gray-400 mt-2 leading-relaxed">
                  OBS {{ guidedStudioVersion }} can save a recording. Check that the game picture is visible before your first match.
                </p>
                <p v-else-if="obsConnecting" class="text-xs text-gray-400 mt-2">
                  This runs in the background. If Windows asks, approve the OBS installation.
                </p>
                <div v-if="obsInstallShowing" class="mt-3">
                  <progress class="w-full" max="100" :value="obsInstallBarValue ?? undefined" :aria-valuetext="obsInstallLine" />
                  <p class="text-xs text-gray-400 mt-1" aria-live="polite">{{ obsInstallLine }}</p>
                </div>
                <p v-if="selectedGame === 'cs2' && !isPreview" class="text-xs text-amber-200 mt-3 leading-relaxed">{{ CS2_RESTART_ASK }}</p>
                <button v-if="obsError" type="button" class="btn-secondary mt-4" :disabled="obsConnecting || isPreview" @click="setupRecordingAutomatically">Check again</button>
              </div>
              <details class="text-xs text-gray-400 leading-relaxed">
                <summary class="cursor-pointer py-2 text-gray-300">Already use OBS?</summary>
                <p class="mt-1">UpForge adds its own scene and records with its own OBS profile, then switches back to yours after each match. Your scenes, canvas and recording folder stay as they are. If a recording, stream or replay buffer is active, finish it and check again.</p>
                <button v-if="obsError" type="button" class="text-gray-200 underline mt-3" @click="openObsDownload">Get OBS from the official website</button>
                <p v-if="obsError && obsWaitingForInstall" class="mt-2" role="status">Waiting for OBS… we'll check again when you're back.</p>
              </details>
              <p v-if="isPreview" class="text-xs text-gray-400 mt-3">This preview does not change OBS.</p>
              <p v-if="bonusEligible" class="text-xs text-gray-400 leading-relaxed mt-5">Your first Pro match review is included. Try it when you're ready to play; it isn't required to finish setup.</p>
              <p v-if="!recordingSetupReady" class="text-xs text-gray-400 mt-4">Recording is not verified yet. You can check it again in Settings → Recording.</p>
              <p v-if="completeError" role="alert" class="text-xs text-amber-200 mt-4">{{ completeError }}</p>
            </div>

            <!-- 5 · Ready -->
            <div v-else-if="step === 5" key="step5" class="wiz-step">
              <h2 class="text-[22px] font-black text-white tracking-tight leading-tight">
                {{ missionCopy.title }}
              </h2>
              <p class="text-sm mt-2 mb-6 leading-relaxed" :class="recordingSetupReady ? 'text-gray-500' : 'text-amber-200/80'">
                {{ missionCopy.body }}
              </p>
              <p v-if="selectedGame === 'valorant'" class="text-xs -mt-4 mb-6 text-gray-500 leading-relaxed">{{ VALORANT_FOCUS_DESKTOP_ONLY }}</p>

              <div v-if="missionActive" class="space-y-4 mb-5">
                <p v-if="isAdmin && missionIsAdminTest" class="rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2 text-[12px] font-bold text-amber-200">
                  Admin test mode. This analysis is excluded from activation analytics.
                </p>
                <div class="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-4">
                  <div class="flex items-start gap-3">
                    <span
                      class="mt-1 h-3 w-3 rounded-full shrink-0"
                      :class="missionStage === 'recording' ? 'bg-red-500 animate-pulse' : missionStage === 'ready' ? 'bg-emerald-400' : missionStage === 'failed' ? 'bg-amber-400' : 'bg-blue-400'"
                    />
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-bold text-white">{{ missionCopy.title }}</p>
                      <p class="text-[12px] text-gray-500 mt-1 leading-relaxed">{{ missionCopy.body }}</p>
                    </div>
                    <p v-if="missionStage === 'recording'" class="font-mono text-sm font-black text-red-300">
                      {{ missionRecordingDuration }}
                    </p>
                  </div>
                </div>

                <div
                  v-if="['processing', 'waiting_match_data', 'uploading', 'analysing'].includes(missionStage)"
                  class="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0e14]"
                >
                  <div class="border-b border-white/[0.06] px-4 py-3.5">
                    <div class="flex items-center justify-between gap-3">
                      <p class="text-[12px] font-bold text-white">Match progress</p>
                      <p class="text-[12px] font-semibold text-gray-500">
                        {{ missionElapsed || 'Starting' }}
                      </p>
                    </div>
                    <div class="mt-3 h-1 overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        class="h-full rounded-full bg-blue-400 transition-[width] duration-500"
                        :style="{ width: `${missionProgressPercent}%` }"
                      />
                    </div>
                  </div>

                  <div class="px-4 py-1.5">
                    <div
                      v-for="row in missionProgressRows"
                      :key="row.key"
                      class="flex items-center gap-3 border-b border-white/[0.05] py-2.5 last:border-b-0"
                    >
                      <span
                        class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
                        :class="row.state === 'complete'
                          ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                          : row.state === 'active'
                            ? 'border-blue-400/40 bg-blue-400/10 text-blue-300'
                            : 'border-white/[0.08] text-gray-700'"
                      >
                        <svg v-if="row.state === 'complete'" class="h-3 w-3" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                          <path d="m5 10 3 3 7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                        <span v-else-if="row.state === 'active'" class="h-2 w-2 animate-pulse rounded-full bg-current" />
                        <span v-else class="h-1.5 w-1.5 rounded-full bg-current" />
                      </span>
                      <div class="min-w-0 flex-1">
                        <p class="text-[12px] font-semibold" :class="row.state === 'pending' ? 'text-gray-600' : 'text-gray-200'">
                          {{ row.label }}
                        </p>
                        <p class="mt-0.5 text-[12px]" :class="row.state === 'active' ? 'text-blue-200/80' : 'text-gray-600'">
                          {{ row.detail }}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div class="border-t border-white/[0.06] bg-white/[0.02] px-4 py-3">
                    <p class="text-[12px] font-bold uppercase tracking-wide text-gray-600">While you wait</p>
                    <p class="mt-1.5 text-[12px] leading-relaxed text-gray-300">{{ missionTip }}</p>
                  </div>

                  <div class="border-t border-white/[0.06] px-4 py-3">
                    <p class="text-[12px] leading-relaxed text-gray-500">
                      You can close this screen. Processing continues safely, and we will email you when the report is ready. Starting another match pauses local upload work to protect performance.
                    </p>
                  </div>
                </div>

                <div
                  v-if="missionIsCaptureStage"
                  class="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0e14]"
                >
                  <div class="grid grid-cols-4 divide-x divide-white/[0.06]">
                    <div v-for="check in missionCaptureChecks" :key="check.label" class="px-3 py-3">
                      <div class="flex items-center gap-2">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          :class="check.state === 'ok' ? 'bg-emerald-400' : check.state === 'active' ? 'bg-red-500 animate-pulse' : check.state === 'error' ? 'bg-amber-400' : 'bg-gray-600'"
                        />
                        <p class="truncate text-[12px] font-bold uppercase tracking-wide text-gray-500">{{ check.label }}</p>
                      </div>
                      <p class="mt-1.5 text-[12px] font-semibold" :class="check.state === 'error' ? 'text-amber-200' : check.state === 'pending' ? 'text-gray-500' : 'text-white'">
                        {{ check.value }}
                      </p>
                    </div>
                  </div>
                  <div class="border-t border-white/[0.06] px-3 py-2.5">
                    <p class="text-[12px] leading-relaxed" :class="missionCaptureMessageTone">
                      {{ missionCaptureMessage }}
                    </p>
                  </div>
                </div>

                <div
                  v-if="missionCapturePreview && missionIsCaptureStage"
                  class="overflow-hidden rounded-xl border border-white/[0.08] bg-black"
                >
                  <img :src="missionCapturePreview" alt="Live OBS game capture preview" class="aspect-video w-full object-contain" />
                  <div class="flex items-center justify-between gap-3 border-t border-white/[0.08] px-3 py-2">
                    <p class="text-[12px] text-gray-500">This is what OBS can see. The preview stays on your PC.</p>
                    <p class="shrink-0 text-[12px] font-bold" :class="missionCaptureVerified ? 'text-emerald-300' : 'text-amber-300'">
                      {{ missionCaptureVerified ? 'Capture verified' : 'Capture not ready' }}
                    </p>
                  </div>
                  <div v-if="!missionCaptureVerified" class="border-t border-white/[0.08] px-3 py-3">
                    <p class="text-[12px] font-semibold text-white">Can you see Valorant in this preview?</p>
                    <p class="mt-1 text-[12px] text-gray-500">Confirm only if this is the picture you want UpForge to record.</p>
                    <div class="mt-3 grid grid-cols-2 gap-2">
                      <button type="button" class="btn-primary py-2 text-xs" :disabled="saving" @click="confirmMissionCapture">
                        Yes, I can see it
                      </button>
                      <button type="button" class="btn-secondary py-2 text-xs" :disabled="saving" @click="rejectMissionCapture">
                        No, fix capture
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  v-else-if="missionIsCaptureStage && (missionRuntime.currentGame === 'valorant' || missionRuntime.valorantClientOpen)"
                  class="rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-4 py-3"
                >
                  <p class="text-[12px] font-bold text-amber-200">UpForge cannot verify the Valorant picture yet</p>
                  <p class="mt-1 text-[12px] leading-relaxed text-amber-200/70">
                    Bring Valorant to the foreground. Do not queue until the preview appears above.
                  </p>
                </div>

                <div
                  v-if="missionIsCaptureStage && (missionCaptureReadiness === 'obs_disconnected' || missionCaptureReadiness === 'capture_blocked')"
                  class="grid grid-cols-1 gap-2"
                >
                  <button
                    v-if="missionCaptureReadiness === 'obs_disconnected'"
                    type="button"
                    class="btn-primary w-full"
                    :disabled="obsConnecting"
                    @click="reconnectMissionObs"
                  >
                    {{ obsConnecting ? 'Reconnecting…' : 'Reconnect OBS' }}
                  </button>
                  <button
                    v-if="missionCaptureReadiness === 'capture_blocked'"
                    type="button"
                    class="btn-secondary w-full"
                    :disabled="saving"
                    @click="retryMissionCapture()"
                  >
                    Recheck capture
                  </button>
                  <div v-if="missionCaptureSupportNeeded" class="rounded-xl border border-amber-400/25 bg-amber-400/[0.05] px-4 py-3">
                    <p class="text-[12px] font-bold text-amber-100">OBS may need administrator access</p>
                    <p class="mt-1 text-[12px] leading-relaxed text-amber-100/70">Some Valorant setups block the OBS game hook. Restart OBS with Windows administrator access, then UpForge will reconnect automatically.</p>
                    <button type="button" class="btn-primary mt-3 w-full py-2 text-xs" :disabled="obsElevating" @click="restartMissionObsElevated">
                      {{ obsElevating ? 'Waiting for Windows…' : 'Restart OBS as administrator' }}
                    </button>
                    <p v-if="obsElevationError" class="mt-2 text-[12px] leading-relaxed text-red-300">{{ obsElevationError }}</p>
                    <button type="button" class="btn-secondary mt-2 w-full py-2 text-xs" :disabled="obsElevating" @click="openCaptureSupport">
                      Still black? Get help on Discord
                    </button>
                  </div>
                </div>

                <div v-if="missionStage === 'ready' && missionStats" class="grid grid-cols-3 gap-2.5">
                  <div class="rounded-lg border border-white/[0.08] px-3 py-3 text-center">
                    <p class="text-[12px] uppercase tracking-wide text-gray-600">K / D / A</p>
                    <p class="text-sm font-black text-white mt-1">{{ missionStats.kills }} / {{ missionStats.deaths }} / {{ missionStats.assists }}</p>
                  </div>
                  <div class="rounded-lg border border-white/[0.08] px-3 py-3 text-center">
                    <p class="text-[12px] uppercase tracking-wide text-gray-600">Score</p>
                    <p class="text-sm font-black text-white mt-1">{{ missionScore ? `${missionScore.allyScore} - ${missionScore.enemyScore}` : 'n/a' }}</p>
                  </div>
                  <div class="rounded-lg border border-white/[0.08] px-3 py-3 text-center">
                    <p class="text-[12px] uppercase tracking-wide text-gray-600">Evidence</p>
                    <p class="text-sm font-black text-white mt-1">{{ missionKills }} verified kills · {{ missionDuelClips }} duel clips</p>
                  </div>
                </div>

                <p v-if="missionHasRiotStats" class="text-[12px] text-emerald-300/80">
                  Riot match data matched to this recording.
                </p>

                <p v-if="missionStage === 'failed' && missionRetryMessage" class="text-[12px] text-gray-400" role="status">{{ missionRetryMessage }}</p>
                <button
                  v-if="missionStage === 'ready'"
                  type="button"
                  class="btn-primary w-full"
                  @click="openBonusAnalysis"
                >
                  Open my Pro analysis
                </button>
                <button
                  v-else-if="missionStage === 'failed'"
                  type="button"
                  class="btn-primary w-full"
                  :disabled="missionRetrying"
                  @click="retryMission"
                >
                  {{ missionRetrying ? 'Trying again…' : missionRetryKind === 'open' ? 'Open this recording' : 'Try again' }}
                </button>
                <button type="button" class="btn-ghost w-full" @click="skipBonusMission">
                  End free analysis setup
                </button>
              </div>

            </div>

          </Transition>
        </div>
        <div v-if="!initializing && step === 4" class="shrink-0 px-7 py-4 border-t border-white/[0.07] space-y-2">
          <button type="button" class="btn-primary w-full" :disabled="saving" @click="handleComplete()">
            {{ saving ? 'Opening…' : 'Open UpForge' }}
          </button>
          <button v-if="recordingSetupReady && bonusEligible" type="button" class="btn-secondary w-full"
            :disabled="saving || bonusLoading" @click="startBonusMission">
            Try my free match review
          </button>
        </div>
        <div v-if="step === 2" class="shrink-0 px-7 py-4 border-t border-white/[0.07]">
          <button type="button" class="btn-primary w-full" :disabled="accountsLoading" @click="nextStep">
            {{ accountsLoading ? 'Checking account…' : 'Continue' }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { uiV3 } from '../lib/ui-v3'
import OnboardingRailV3 from '../components/v3/onboarding/OnboardingRailV3.vue'
import { nextSkipped } from '../components/v3/onboarding/onboarding-steps'
import UfIcon from '../components/v3/UfIcon.vue'
import {
  ONBOARDING_GAME_LOGOS,
  captureCheckTone,
  captureMessageTone,
  missionStageTone,
  progressRowTone,
  recordingCheckTone,
} from '../components/v3/onboarding/onboarding-status'
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { playerIdentity } from '../lib/player-identity'
import PlayerAvatar from '../components/v3/identity/PlayerAvatar.vue'
import { readCache } from '../lib/stale-cache'
import type { ProfileData } from '../env.d.ts'
import { readJoinCoachLater, setJoinCoachLater } from '../components/v3/roster-flow/roster-flow'
import { previewReturnRoute, resolveOnboardingCompletionRoute } from '../lib/onboarding-gate'
import { syncPendingOnboardingCampaign } from '../lib/desktop-onboarding-campaign'
import { CS2_RESTART_ASK, obsInstallProgressLine, obsInstallProgressValue, readObsInstallProgress, shortFolderLabel, type ObsInstallProgressEvent } from '../lib/first-run-setup'
import { AUTO_ANALYSE_CHOICE_HINT, AUTO_ANALYSE_CHOICE_LABEL, autoAnalyseChoicePatch } from '../lib/auto-analyse-choice'
import { LAUNCH_ON_STARTUP_CHOICE_HINT, LAUNCH_ON_STARTUP_CHOICE_LABEL, LAUNCH_ON_STARTUP_SETUP_DEFAULT, initialLaunchOnStartupChoice, launchOnStartupChoicePatch } from '../lib/launch-on-startup-choice'
import { resolveOnboardingStep } from '../lib/onboarding-flow'
import { VALORANT_FOCUS_DESKTOP_ONLY } from '../lib/focus'
import { useRoute, useRouter } from 'vue-router'
import { PRIMARY_GAME_ARTWORK, isPrimaryGame, type PrimaryGame } from '../lib/games'
import { isTrainerGame } from '../lib/trainer-games'
import { resolveMaxValorantAccounts } from '../lib/valorant-account-cap'
import {
  deriveOnboardingMissionProgress,
  deriveOnboardingMissionStage,
  hasUsableOnboardingRiotData,
  missionRetryAction,
  type OnboardingMissionStage,
} from '../lib/onboarding-match-mission'
import { pendingMatchPrimaryAction } from '../lib/match-lifecycle'
import { canWatchRawRecording } from '../lib/recording-demo-status'
import { deriveCaptureReadiness } from '../lib/capture-readiness'
import { hasVerifiedOnboardingRecording } from '../lib/onboarding-recording-readiness'
import { shouldRecheckObsOnReturn } from '../lib/obs-recheck-on-return'
import StartingReportCardV3 from '../components/v3/starting/StartingReportCardV3.vue'
import {
  findLatestOnboardingRecording,
  shouldMinimizeOnboardingForRecording,
  shouldOfferOnboardingCaptureSupport,
  shouldPollOnboardingMission,
  shouldRequestOnboardingPreview,
} from '../lib/onboarding-capture-preview'
import type { PendingRecording, RecordingTimeline } from '../env'
import { useVerificationResend } from '../composables/useVerificationResend'
import { useCreateAccountReturn } from '../composables/useCreateAccountReturn'
import { useBrowserSignIn } from '../composables/useBrowserSignIn'

const DISCORD_INVITE_URL = 'https://discord.gg/MDD3WVRaEq'
const OBS_DOWNLOAD_URL = 'https://obsproject.com/download'
const OBS_SKIP_KEY = 'upforge_obs_onboarding_skipped'
const CAPTURE_RETRY_SUPPORT_THRESHOLD = 3
const VALORANT_WAITING_TIPS = [
  'Set your crosshair at head height before you expose yourself to the next angle.',
  'Trade close enough that you can challenge within a second of your teammate going down.',
  'Check the minimap when you are safe. Teammate vision often reveals the next decision.',
  'After losing a round, check both economies before deciding whether to buy or save.',
  'Keep one piece of utility for the retake or post-plant instead of spending everything early.',
]

type RiotAccount = {
  id: number
  riot_name: string
  riot_tag: string
  riot_region?: string | null
  is_active: boolean
}

const route = useRoute()
const router = useRouter()
const isPreview = computed(() => route.query.preview === '1')
const initializing = ref(!isPreview.value)

const email = ref('')
const password = ref('')
const signInError = ref('')
const { needsVerification, resending, resendNote, resendError, noteLoginResult, resend } = useVerificationResend()
const { showReturnNote, returnNote, openCreateAccount, rememberSignup, clearPendingSignup } = useCreateAccountReturn(email)
const signInLoading = ref(false)
// UXQ1225-A01: setup step 1 leads with "Sign in with your browser" (no password); "Create account" runs the
// same flow through web sign-up, so a new player comes back signed in after verifying.
const { browserCode, browserBusy, browserSignUp, start: startBrowser, cancel: cancelBrowserSignIn } = useBrowserSignIn({
  onSignedIn: () => afterSignIn(),
  onError: (message) => { signInError.value = message },
  onSignUpFallback: openCreateAccount,
})
const isAuthed = ref(false)
const isAdmin = ref(false)
/** Who is signed in, for the v3 "You're signed in" step. */
const signedInAs = ref<{ name: string; email: string } | null>(null)
// Player card (else main agent) + rank badge when we already know them; brand-new accounts keep the letter.
const signedInIdentity = computed(() => {
  const stats = readCache<ProfileData | null>('home:profile')?.value?.latest_stats
  return playerIdentity({ name: signedInAs.value?.name, playerCardId: stats?.player_card_id, agent: stats?.most_played_agent, rank: stats?.current_rank })
})
function rememberSignedIn(user: { name?: string | null; email?: string | null } | null) {
  signedInAs.value = user?.email ? { name: user.name?.trim() || user.email, email: user.email } : null
}

const step = ref(1)
/** Steps the wizard jumped over because they were already done; the v3 counter leaves them out. */
const skippedSteps = ref<number[]>([])
watch(step, (to, from) => { skippedSteps.value = nextSkipped(skippedSteps.value, from, to) })
const slideDir = ref<'slide-left' | 'slide-right'>('slide-left')
const saving = ref(false)
const completeError = ref('')
const bonusEligible = ref(false)
const bonusLoading = ref(false)
const obsConnecting = ref(false)
const obsConnected = ref(false)
const guidedSetupPassed = ref(false)
let recordingCheckInterrupted = false
const guidedStudioVersion = ref('')
const guidedSetupStage = ref('checking')
const guidedSetupLabels: Record<string, string> = {
  checking: 'Checking OBS…', installing: 'Installing OBS. This can take a few minutes…',
  connecting: 'Starting and connecting OBS…', version: 'Checking OBS compatibility…',
  capture: 'Configuring game capture…', testing: 'Testing a local recording…', complete: 'Recording test passed',
}
const guidedSetupLabel = computed(() => guidedSetupLabels[guidedSetupStage.value])
/** OBS install (winget) progress: percent when winget reports it, elapsed time always. */
const obsInstallProgress = ref<ObsInstallProgressEvent | null>(null)
const obsInstallStartedAt = ref<number | null>(null)
const obsInstallNow = ref(Date.now())
let obsInstallTimer: ReturnType<typeof setInterval> | null = null
const obsInstallShowing = computed(() => obsConnecting.value && guidedSetupStage.value === 'installing')
const obsInstallLine = computed(() => obsInstallProgressLine(obsInstallProgress.value, obsInstallNow.value - (obsInstallStartedAt.value ?? obsInstallNow.value)))
const obsInstallBarValue = computed(() => obsInstallProgressValue(obsInstallProgress.value))
watch(obsInstallShowing, (on) => {
  if (obsInstallTimer) { clearInterval(obsInstallTimer); obsInstallTimer = null }
  if (!on) { obsInstallStartedAt.value = null; obsInstallProgress.value = null; return }
  obsInstallStartedAt.value = Date.now()
  obsInstallNow.value = Date.now()
  obsInstallTimer = setInterval(() => { obsInstallNow.value = Date.now() }, 1000)
})
/** First-run storage choice: shown on the capture check so a big drive can be picked before the first match. */
const saveFolder = ref('')
const recordingKeepDays = ref(14)
const saveFolderBusy = ref(false)
const saveFolderError = ref('')
async function loadSaveFolder() {
  const saved = await window.api?.settings.get().catch(() => null)
  if (!saved) return
  saveFolder.value = saved.effectiveSavePath ?? saved.savePath ?? ''
  if (typeof saved.recordingRetentionDays === 'number' && saved.recordingRetentionDays > 0) recordingKeepDays.value = saved.recordingRetentionDays
}
async function chooseSaveFolder() {
  if (isPreview.value || !window.api) return
  saveFolderBusy.value = true
  saveFolderError.value = ''
  try {
    const dir = await window.api.dialog.openDirectory()
    if (!dir) return
    const saved = await window.api.settings.save({ savePath: dir })
    saveFolder.value = saved.effectiveSavePath ?? saved.savePath ?? dir
  } catch (e) {
    saveFolderError.value = e instanceof Error ? e.message : 'Could not use that folder. Pick another one.'
  } finally {
    saveFolderBusy.value = false
  }
}
const obsError = ref('')
const obsElevating = ref(false)
const obsElevationError = ref('')
const missionActive = ref(false)
const missionRecording = ref<PendingRecording | null>(null)
const missionTimeline = ref<RecordingTimeline | null>(null)
const missionCapturePreview = ref<string | null>(null)
const missionCaptureVerified = ref(false)
const missionCaptureRetryCount = ref(0)
const missionPreviewError = ref<string | null>(null)
const missionRuntime = ref({
  currentGame: null as string | null,
  valorantClientOpen: false,
  waitingForMatch: false,
  recording: false,
  recordingStartedAt: null as number | null,
  obsConnected: false,
  preflightPassed: false,
  obsRecording: false,
  obsError: null as string | null,
  currentQueueMode: null as string | null,
})
const missionNow = ref(Date.now())
let missionPollTimer: ReturnType<typeof setInterval> | null = null
let missionClockTimer: ReturnType<typeof setInterval> | null = null
let missionPreviewCapturedAt = 0
let missionPreviewInFlight = false
let missionWindowMinimizedForRecording = false
const missionEventCleanups: Array<() => void> = []

const selectedGame = ref<PrimaryGame>('valorant')

const missionStage = computed<OnboardingMissionStage>(() =>
  deriveOnboardingMissionStage(missionRuntime.value, missionRecording.value),
)
const missionHasRiotStats = computed(() => hasUsableOnboardingRiotData(missionRecording.value))
const missionProgress = computed(() => deriveOnboardingMissionProgress(missionStage.value, missionRecording.value))
const missionProgressPercent = computed(() => {
  const complete = missionProgress.value.filter((item) => item.state === 'complete').length
  const hasActive = missionProgress.value.some((item) => item.state === 'active')
  return Math.min(100, Math.round(((complete + (hasActive ? 0.35 : 0)) / missionProgress.value.length) * 100))
})
const missionElapsed = computed(() => {
  const startedAt = missionRecording.value?.recordedAt
  if (!startedAt) return null
  const minutes = Math.max(0, Math.floor((missionNow.value - startedAt) / 60_000))
  return minutes < 1 ? 'Less than a minute' : `${minutes} min elapsed`
})
const missionTip = computed(() => {
  const startedAt = missionRecording.value?.recordedAt ?? missionNow.value
  const index = Math.floor(Math.max(0, missionNow.value - startedAt) / 12_000) % VALORANT_WAITING_TIPS.length
  return VALORANT_WAITING_TIPS[index]
})
const missionProgressRows = computed(() => missionProgress.value.map((item) => {
  const content = {
    recording: {
      label: 'Recording secured',
      pending: 'Waiting for the match to end',
      active: 'Finalising the video file',
      complete: 'Saved safely on this PC',
    },
    riot: {
      label: 'Riot match data',
      pending: 'Starts after the recording is ready',
      active: missionRecording.value?.matchId ? 'Match found, syncing full stats' : 'Finding the correct match',
      complete: 'Matched to this recording',
    },
    upload: {
      label: 'Secure upload',
      pending: 'Waiting for match data',
      active: missionStage.value === 'uploading'
        ? `${Math.round(missionRecording.value?.uploadProgress ?? 0)}% uploaded`
        : 'Running final checks before upload',
      complete: 'Recording uploaded',
    },
    analysis: {
      label: 'Coaching report',
      pending: 'Starts after upload',
      active: missionRecording.value?.analysisStep
        || `${Math.round(missionRecording.value?.analysisProgress ?? 0)}% complete`,
      complete: 'Ready to review',
    },
  }[item.key]
  return { ...item, label: content.label, detail: content[item.state] }
}))
const missionIsAdminTest = computed(() => isAdmin.value)
const missionIsCaptureStage = computed(() =>
  ['ready_for_game', 'game_detected', 'waiting_for_match', 'recording'].includes(missionStage.value),
)
const missionRecordingDuration = computed(() => {
  const startedAt = missionRuntime.value.recordingStartedAt
  if (!startedAt) return '00:00'
  const seconds = Math.max(0, Math.floor((missionNow.value - startedAt) / 1000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
})
const missionCaptureReadiness = computed(() => deriveCaptureReadiness({
  obsConnected: missionRuntime.value.obsConnected,
  preflightPassed: missionRuntime.value.preflightPassed,
  gameDetected: missionRuntime.value.currentGame === 'valorant' || missionRuntime.value.valorantClientOpen,
  captureChecked: Boolean(missionCapturePreview.value || missionPreviewError.value),
  captureVerified: missionCaptureVerified.value,
  recording: missionRuntime.value.obsRecording,
  error: missionPreviewError.value,
}))
const missionCaptureSupportNeeded = computed(() =>
  shouldOfferOnboardingCaptureSupport(missionCaptureRetryCount.value, CAPTURE_RETRY_SUPPORT_THRESHOLD),
)
const missionCaptureChecks = computed(() => [
  {
    label: 'OBS',
    value: missionRuntime.value.preflightPassed
      ? 'Safety test passed'
      : missionRuntime.value.obsConnected ? 'Check required' : 'Disconnected',
    state: missionRuntime.value.preflightPassed ? 'ok' : missionRuntime.value.obsConnected ? 'pending' : 'error',
  },
  {
    label: 'Valorant',
    value: missionRuntime.value.currentGame === 'valorant' || missionRuntime.value.valorantClientOpen ? 'Client detected' : 'Not detected',
    state: missionRuntime.value.currentGame === 'valorant' || missionRuntime.value.valorantClientOpen ? 'ok' : 'pending',
  },
  {
    label: 'Capture',
    value: missionCaptureVerified.value ? 'Picture verified' : 'Not verified',
    state: missionCaptureVerified.value ? 'ok' : 'pending',
  },
  {
    label: 'Recording',
    value: missionRuntime.value.obsRecording
      ? `${missionRuntime.value.currentQueueMode || 'Match'} · ${missionRecordingDuration.value}`
      : 'Waiting for match',
    state: missionRuntime.value.obsRecording ? 'active' : 'pending',
  },
])
const missionCaptureMessage = computed(() => {
  if (missionCaptureReadiness.value === 'recording_unverified') return 'Recording has started, but the picture is not verified. Check the preview and confirm that it shows your game.'
  if (missionCaptureReadiness.value === 'obs_disconnected') return missionRuntime.value.obsError || 'OBS disconnected. Reconnect it before playing.'
  if (missionCaptureReadiness.value === 'preflight_required') return 'OBS is connected, but the recording safety test needs to pass before you queue.'
  if (missionCaptureReadiness.value === 'waiting_for_game') return 'OBS is ready. Open Valorant and UpForge will verify the capture before you queue.'
  if (missionCaptureReadiness.value === 'checking_capture') return 'Valorant is detected. UpForge is requesting an OBS preview for you to confirm.'
  if (missionCaptureSupportNeeded.value) return 'We could not get a confirmed capture after several tries. You can retry or get help on Discord.'
  if (missionCaptureReadiness.value === 'capture_blocked') return 'Valorant is detected, but OBS has not returned a usable picture. Bring Valorant forward and UpForge will retry.'
  if (missionCaptureReadiness.value === 'recording') return 'OBS has confirmed it is recording this match. You can keep playing.'
  if (missionRuntime.value.waitingForMatch) return 'Safe to queue. Play Swiftplay, Competitive or Premier; recording starts automatically at match begin.'
  return 'Safe to queue. You confirmed the OBS capture, and UpForge is watching for the match hook.'
})
const missionCaptureMessageTone = computed(() =>
  !missionRuntime.value.obsConnected || (missionRuntime.value.currentGame === 'valorant' && !missionCaptureVerified.value)
    ? 'text-amber-200/80'
    : missionRuntime.value.obsRecording
      ? 'text-red-200'
      : 'text-emerald-200/80',
)

const missionCaptureToneV3 = computed(() => captureMessageTone({
  obsConnected: missionRuntime.value.obsConnected,
  valorantInFront: missionRuntime.value.currentGame === 'valorant',
  captureVerified: missionCaptureVerified.value,
  obsRecording: missionRuntime.value.obsRecording,
}))

const missionCopy = computed(() => {
  const copy: Record<OnboardingMissionStage, { title: string; body: string }> = {
    ready_for_game: {
      title: 'Open Valorant when you are ready',
      body: 'Keep UpForge and OBS open, then play a Swiftplay, Competitive or Premier match.',
    },
    game_detected: {
      title: 'Valorant detected',
      body: 'UpForge can see the game. Queue a supported match and recording will start at match begin.',
    },
    waiting_for_match: {
      title: 'Waiting for the match to begin',
      body: 'Your game is detected. Recording has not started yet.',
    },
    recording: {
      title: 'Recording your onboarding match',
      body: 'Play normally. UpForge will stop safely when the match ends.',
    },
    processing: {
      title: 'Preparing your recording',
      body: 'UpForge is finalising the match file before upload.',
    },
    waiting_match_data: {
      title: missionHasRiotStats.value ? 'Preparing your match for upload' : 'Matching your Riot game',
      body: missionHasRiotStats.value
        ? 'Riot stats are linked. UpForge is finishing the checks that keep your recording and stats in sync.'
        : 'Your recording is safe. UpForge is finding the correct match and waiting for the full stats.',
    },
    uploading: {
      title: 'Uploading your match',
      body: 'Your recording is being sent securely to UpForge.',
    },
    analysing: {
      title: 'Building your coaching report',
      body: 'Your match is safe. Analysis usually takes 20–30 minutes, and we will email you when it is ready.',
    },
    failed: {
      title: 'This match needs attention',
      body: missionRecording.value?.lastAnalysisError || 'This match could not be analysed yet.',
    },
    ready: {
      title: 'Your free Pro analysis is ready',
      body: 'This onboarding analysis was on us. Your normal free analysis is still available.',
    },
  }
  return copy[missionStage.value]
})

const missionStats = computed(() => missionTimeline.value?.finalStats ?? missionRecording.value?.timeline?.finalStats ?? null)
const missionScore = computed(() => missionRecording.value?.timeline?.finalScore ?? null)
const missionKills = computed(() => missionTimeline.value?.kills?.length ?? 0)
const missionDuelClips = computed(() =>
  missionTimeline.value?.duelMoments?.filter((moment) => Boolean(moment.clip_s3_key?.trim())).length ?? 0,
)

const riotAccounts = ref<RiotAccount[]>([])
const riotAccountsMax = ref(1)
const showRiotForm = ref(true)
const riotName = ref('')
const riotTag = ref('')
const riotRegion = ref('na')
const riotBusy = ref(false)

const cs2SteamName = ref('')
const cs2SteamId = ref<string | null>(null)
const faceitNickname = ref('')
const cs2Linked = ref(false)

const steamSearch = ref('')
const steamResults = ref<Array<{ account_id: number; personaname: string }>>([])
const deadlockLinked = ref(false)

const lolName = ref('')
const lolTag = ref('')
const lolPlatform = ref('EUW1')
const lolLinked = ref(false)
const lolDisplayName = ref('')

const accountBusy = ref(false)
const accountsLoading = ref(false)
const accountError = ref('')
const accountSuccess = ref('')

const stepLabels = ['Sign in', 'Your game', 'Game account', 'Capture check', 'Your first match'] as const

// Roster flow (UI v3): "I have a coach" reminder shown on Home until they join a roster.
const coachInviteLater = ref(readJoinCoachLater())
/** Step 4 choice: off unless the player picks it (saved at once so the guided mission keeps it). */
const autoAnalyseChosen = ref(false)
async function chooseAutoAnalyse(enabled: boolean) {
  autoAnalyseChosen.value = enabled
  if (isPreview.value || !window.api) return
  try {
    await window.api.settings.save(autoAnalyseChoicePatch(enabled))
  } catch (e) {
    console.warn('[Onboarding] Could not save the auto-analyse choice:', e)
  }
}
/** Step 4 choice: asked once, pre-selected from LAUNCH_ON_STARTUP_SETUP_DEFAULT; saved when setup finishes or on change. */
const launchOnStartupChosen = ref(LAUNCH_ON_STARTUP_SETUP_DEFAULT)
const isWindowsPlatform = typeof navigator !== 'undefined' && /^win/i.test(navigator.platform ?? '')
async function chooseLaunchOnStartup(enabled: boolean) {
  launchOnStartupChosen.value = enabled
  if (isPreview.value || !window.api) return
  try {
    await window.api.settings.save(launchOnStartupChoicePatch(enabled))
  } catch (e) {
    console.warn('[Onboarding] Could not save the launch-on-startup choice:', e)
  }
}
watch(coachInviteLater, (on) => setJoinCoachLater(on))


const GAMES = [
  { id: 'valorant' as const, name: 'Valorant', img: PRIMARY_GAME_ARTWORK.valorant, desc: 'Full AI coaching and VOD analysis' },
  { id: 'cs2' as const, name: 'CS2', img: PRIMARY_GAME_ARTWORK.cs2, desc: 'Demo analysis and FACEIT sync' },
  { id: 'deadlock' as const, name: 'Deadlock', img: PRIMARY_GAME_ARTWORK.deadlock, desc: 'Replay analysis and rank tracking' },
  { id: 'lol' as const, name: 'League of Legends', img: PRIMARY_GAME_ARTWORK.lol, desc: 'VOD coaching and match history' },
]

const LOL_PLATFORMS = [
  { value: 'EUW1', label: 'EUW' },
  { value: 'EUN1', label: 'EUNE' },
  { value: 'NA1', label: 'NA' },
  { value: 'KR', label: 'KR' },
  { value: 'BR1', label: 'BR' },
  { value: 'LA1', label: 'LAN' },
  { value: 'LA2', label: 'LAS' },
  { value: 'OC1', label: 'OCE' },
  { value: 'JP1', label: 'JP' },
  { value: 'TR1', label: 'TR' },
  { value: 'RU', label: 'RU' },
  { value: 'PH2', label: 'PH' },
  { value: 'SG2', label: 'SG' },
  { value: 'TH2', label: 'TH' },
  { value: 'TW2', label: 'TW' },
  { value: 'VN2', label: 'VN' },
]

const riotAccountsCanAdd = computed(() => riotAccounts.value.length < riotAccountsMax.value)

const gameCaptureLabel = computed(() => {
  if (selectedGame.value === 'cs2') return 'CS2'
  if (selectedGame.value === 'deadlock') return 'Deadlock'
  if (selectedGame.value === 'lol') return 'League'
  return 'Valorant'
})

const accountStepBlurb = computed(() => {
  if (selectedGame.value === 'valorant') {
    return 'Connect the Riot ID you play on so your matches stay together.'
  }
  if (selectedGame.value === 'cs2') return 'Save your Steam/in-game name so demos and stats match the right player.'
  if (selectedGame.value === 'deadlock') return 'Connect Steam so Deadlock match history and replays sync.'
  return 'Link your League Riot ID (can differ from Valorant).'
})

const accountLinked = computed(() => {
  if (selectedGame.value === 'valorant') return riotAccounts.value.length > 0
  if (selectedGame.value === 'cs2') return cs2Linked.value
  if (selectedGame.value === 'deadlock') return deadlockLinked.value
  return lolLinked.value
})

const recordingSetupReady = computed(() => hasVerifiedOnboardingRecording({
  connected: obsConnected.value,
  testPassed: guidedSetupPassed.value,
}))

const accountSummary = computed(() => {
  let accountValue = 'Not linked'
  if (selectedGame.value === 'valorant' && riotAccounts.value.length) {
    const active = riotAccounts.value.find((a) => a.is_active) ?? riotAccounts.value[0]
    accountValue =
      riotAccounts.value.length > 1
        ? `${active.riot_name}#${active.riot_tag} (+${riotAccounts.value.length - 1})`
        : `${active.riot_name}#${active.riot_tag}`
  } else if (selectedGame.value === 'cs2' && cs2Linked.value) {
    accountValue = cs2SteamName.value.trim() || 'Saved'
  } else if (selectedGame.value === 'deadlock' && deadlockLinked.value) {
    accountValue = 'Steam connected'
  } else if (selectedGame.value === 'lol' && lolLinked.value) {
    accountValue = lolDisplayName.value || 'Linked'
  }

  return accountValue
})

watch(step, async (s) => {
  if (s === 4) {
    if (!recordingSetupReady.value) void setupRecordingAutomatically()
    if (selectedGame.value === 'valorant' && !missionActive.value) {
      bonusLoading.value = true
      bonusEligible.value = false
      try {
        const bonus = await window.api.auth.getOnboardingBonus()
        bonusEligible.value = isAdmin.value || bonus.eligible
        if (bonus.error) completeError.value = bonus.error + '. You can continue to the dashboard.'
      } catch {
        completeError.value = 'Could not check the free analysis. You can continue to the dashboard.'
      } finally { bonusLoading.value = false }
    }
  }
})

watch(selectedGame, async () => {
  guidedSetupPassed.value = false
  guidedStudioVersion.value = ''
  obsError.value = ''
  bonusEligible.value = false
  accountError.value = ''
  accountSuccess.value = ''
  if (step.value === 3) {
    await loadAccountState()
  } else {
    showRiotForm.value = selectedGame.value === 'valorant' && riotAccounts.value.length === 0
  }
})

onMounted(async () => {
  if (isPreview.value && !window.api) return
  if (window.api) missionEventCleanups.push(window.api.on('obs:setup-progress', (...args: unknown[]) => {
    const stage = args[0]
    if (typeof stage === 'string' && Object.hasOwn(guidedSetupLabels, stage)) guidedSetupStage.value = stage
  }))
  if (window.api) missionEventCleanups.push(window.api.on('obs:install-progress', (...args: unknown[]) => {
    const progress = readObsInstallProgress(args[0])
    if (progress) obsInstallProgress.value = progress
  }))
  void loadSaveFolder()
  missionEventCleanups.push(window.api.on('obs:connection-changed', (...args: unknown[]) => {
    const data = args[0] as { connected?: boolean; error?: string | null } | undefined
    if (typeof data?.connected !== 'boolean') return

    // The mission is a continuation of the onboarding preflight, not a new OBS
    // session. Keep both views on the same live connection signal.
    obsConnected.value = data.connected
    if (!data.connected) {
      guidedSetupPassed.value = false
      if (obsConnecting.value && ['testing', 'complete'].includes(guidedSetupStage.value)) {
        recordingCheckInterrupted = true
      }
      if (!obsConnecting.value) obsError.value = 'OBS disconnected. Check again before recording your next match.'
    }
    missionRuntime.value = {
      ...missionRuntime.value,
      obsConnected: data.connected,
      obsError: data.connected ? null : (data.error ?? missionRuntime.value.obsError),
    }
    // A screenshot from before a reconnect is not proof that the newly-connected
    // OBS session can still see Valorant. Require a fresh frame.
    missionCapturePreview.value = null
    void clearMissionCaptureConfirmation()
    missionPreviewError.value = null
    missionPreviewCapturedAt = 0
  }))
  missionEventCleanups.push(window.api.on('game:client-changed', (...args: unknown[]) => {
    const data = args[0] as { game?: string; open?: boolean } | undefined
    if (data?.game !== 'valorant' || typeof data.open !== 'boolean') return
    missionRuntime.value = { ...missionRuntime.value, valorantClientOpen: data.open }
    if (!data.open && missionRuntime.value.currentGame !== 'valorant') {
      clearMissionCaptureProof()
    } else if (data.open && missionActive.value) {
      void refreshMissionState({ forceCapture: true })
    }
  }))
  missionEventCleanups.push(window.api.on('game:status-changed', (...args: unknown[]) => {
    const data = args[0] as { game?: string; active?: boolean } | undefined
    if (data?.game !== 'valorant' || typeof data.active !== 'boolean') return
    missionRuntime.value = {
      ...missionRuntime.value,
      currentGame: data.active ? 'valorant' : null,
      waitingForMatch: data.active ? missionRuntime.value.waitingForMatch : false,
    }
    if (data.active && missionActive.value) void refreshMissionState({ forceCapture: true })
  }))
  missionEventCleanups.push(window.api.on('recording:waiting-for-match', (...args: unknown[]) => {
    const data = args[0] as { waiting?: boolean } | undefined
    if (typeof data?.waiting !== 'boolean') return
    missionRuntime.value = { ...missionRuntime.value, waitingForMatch: data.waiting }
  }))
  missionEventCleanups.push(window.api.on('recording:status-changed', (...args: unknown[]) => {
    const data = args[0] as { recording?: boolean; error?: string | null } | undefined
    if (typeof data?.recording !== 'boolean') return
    missionRuntime.value = {
      ...missionRuntime.value,
      recording: data.recording,
      obsRecording: data.recording,
      recordingStartedAt: data.recording
        ? (missionRuntime.value.recordingStartedAt ?? Date.now())
        : null,
      obsError: data.error ?? missionRuntime.value.obsError,
    }
    minimizeOnboardingOnceRecordingConfirmed(data.recording)
  }))
  try {
    const saved = await window.api.settings.get().catch(() => null)
    autoAnalyseChosen.value = saved?.autoAnalyse === true
    launchOnStartupChosen.value = initialLaunchOnStartupChoice(saved)
  } catch { /* keep off */ }
  try {
    await refreshAuthState()
    await ensureAuthedOrStay()
    await refreshMissionState()
  } catch {
    signInError.value = 'Could not load your account. Sign in to try again.'
  } finally {
    initializing.value = false
  }
  const handleVisibilityChange = () => {
    if (!document.hidden) { void refreshMissionState(); recheckObsOnReturn() }
  }
  document.addEventListener('visibilitychange', handleVisibilityChange)
  missionEventCleanups.push(() => document.removeEventListener('visibilitychange', handleVisibilityChange))
  window.addEventListener('focus', recheckObsOnReturn)
  missionEventCleanups.push(() => window.removeEventListener('focus', recheckObsOnReturn))
  missionPollTimer = setInterval(() => {
    if (!document.hidden) void refreshMissionState()
  }, 5_000)
  missionClockTimer = setInterval(() => {
    if (!document.hidden) missionNow.value = Date.now()
  }, 1000)
})

onUnmounted(() => {
  if (obsInstallTimer) clearInterval(obsInstallTimer)
  if (missionPollTimer) clearInterval(missionPollTimer)
  if (missionClockTimer) clearInterval(missionClockTimer)
  for (const cleanup of missionEventCleanups.splice(0)) cleanup()
})

function clearMissionCaptureProof() {
  missionCapturePreview.value = null
  missionCaptureVerified.value = false
  missionPreviewError.value = null
  missionPreviewCapturedAt = 0
  missionCaptureRetryCount.value = 0
}

async function clearMissionCaptureConfirmation() {
  clearMissionCaptureProof()
  const settings = await window.api.settings.get().catch(() => null)
  const mission = settings?.onboardingMatchMission
  if (!mission?.active || (mission.captureConfirmedAt == null && mission.captureRetryCount == null)) return
  await window.api.settings.save({
    onboardingMatchMission: { ...mission, captureConfirmedAt: undefined, captureRetryCount: 0 },
  }).catch(() => undefined)
}

function minimizeOnboardingOnceRecordingConfirmed(recording: boolean) {
  if (!shouldMinimizeOnboardingForRecording({
    missionActive: missionActive.value,
    recording,
    alreadyMinimized: missionWindowMinimizedForRecording,
    captureConfirmed: missionCaptureVerified.value,
  })) return

  missionWindowMinimizedForRecording = true
  void window.api.window.minimize().catch(() => {
    missionWindowMinimizedForRecording = false
  })
}

async function refreshAuthState() {
  const user = await window.api.auth.getUser() as { is_admin?: boolean; name?: string | null; email?: string | null } | null
  isAuthed.value = Boolean(user)
  isAdmin.value = user?.is_admin === true
  rememberSignedIn(user)
}

async function ensureAuthedOrStay() {
  const user = await window.api.auth.getUser()
  isAuthed.value = Boolean(user)
  rememberSignedIn(user as { name?: string | null; email?: string | null } | null)
  if (user) {
    const settings = await window.api.settings.get()
    if (settings.onboardingMatchMission?.active) {
      selectedGame.value = settings.onboardingMatchMission.game
      missionActive.value = true
      step.value = 5
      return
    }
    if (!isPreview.value) {
      const campaign = await window.api.auth.startOnboardingCampaign()
      if (!campaign.ok) {
        completeError.value = campaign.error
      }
      await resumeAccountSetup()
    }
  }
}

async function refreshMissionState(options: { forceCapture?: boolean } = {}) {
  if (!shouldPollOnboardingMission(isPreview.value, missionActive.value)) return
  const settings = await window.api.settings.get().catch(() => null)
  const mission = settings?.onboardingMatchMission
  missionActive.value = mission?.active === true
  if (!mission?.active) return

  missionCaptureVerified.value = mission.captureConfirmedAt != null
  missionCaptureRetryCount.value = mission.captureRetryCount ?? 0

  if (mission?.game) selectedGame.value = mission.game
  const [status, obsStatus, recordings, postGameSession] = await Promise.all([
    window.api.app.getStatus().catch(() => null),
    window.api.obs.getStatus().catch(() => null),
    // Completed analyses leave the pending dashboard list. The full library is
    // required so a renderer reload cannot send onboarding back to capture setup.
    window.api.recordings.listAll().catch(() => [] as PendingRecording[]),
    window.api.postGame.sync().catch(() => null),
  ])
  const currentRuntime = missionRuntime.value
  missionRuntime.value = {
    currentGame: status?.currentGame ?? currentRuntime.currentGame,
    valorantClientOpen: status?.valorantClientOpen ?? currentRuntime.valorantClientOpen,
    waitingForMatch: status?.waitingForMatch ?? currentRuntime.waitingForMatch,
    recording: status?.recording ?? currentRuntime.recording,
    recordingStartedAt: status?.recordingStartedAt ?? currentRuntime.recordingStartedAt,
    // OBS status is independently authoritative. Do not turn a just-passed
    // preflight into a false disconnect because app:get-status is momentarily unavailable.
    obsConnected: obsStatus?.connected ?? status?.obsConnected ?? obsConnected.value,
    preflightPassed: settings?.obsPreflightPassed === true,
    obsRecording: obsStatus?.recording ?? status?.recording ?? currentRuntime.obsRecording,
    obsError: obsStatus?.lastError ?? currentRuntime.obsError,
    currentQueueMode: status?.currentQueueMode ?? currentRuntime.currentQueueMode,
  }
  obsConnected.value = missionRuntime.value.obsConnected
  minimizeOnboardingOnceRecordingConfirmed(missionRuntime.value.recording)

  missionRecording.value = findLatestOnboardingRecording(recordings, mission?.startedAt)

  if (status) {

    if (status.currentGame !== 'valorant' && !status.valorantClientOpen) {
      void clearMissionCaptureConfirmation()
    }

    const shouldRefreshPreview = shouldRequestOnboardingPreview({
      missionActive: missionActive.value,
      valorantDetected: status.currentGame === 'valorant' || status.valorantClientOpen,
      recording: status.recording,
      onboardingRecordingFound: missionRecording.value != null,
      postGamePhase: postGameSession?.phase ?? null,
      previewInFlight: missionPreviewInFlight,
      captureConfirmed: missionCaptureVerified.value,
      force: options.forceCapture === true,
      now: Date.now(),
      lastCapturedAt: missionPreviewCapturedAt,
    })
    if (shouldRefreshPreview) {
      missionPreviewCapturedAt = Date.now()
      missionPreviewInFlight = true
      try {
        const preview = await window.api.obs.capturePreview().catch(() => null)
        if (preview?.ok) {
          missionCapturePreview.value = preview.dataUrl
          // A real OBS screenshot is shown to the player. They decide whether it
          // is their Valorant capture; luminance heuristics must not reject it.
          missionPreviewError.value = null
        } else {
          missionCaptureVerified.value = false
          missionPreviewError.value = preview?.error || 'capture_preview_failed'
        }
      } finally {
        missionPreviewInFlight = false
      }
    }
  }

  if (missionRecording.value?.analysisId != null) {
    missionTimeline.value = await window.api.recordings.getTimeline(missionRecording.value.id).catch(() => null)
  }
}

async function reconnectMissionObs() {
  await launchAndConnectObs()
  await refreshMissionState({ forceCapture: true })
}

async function restartMissionObsElevated() {
  obsElevating.value = true
  obsElevationError.value = ''
  try {
    const result = await window.api.obs.restartElevatedAndConnect()
    if (!result.ok) {
      obsElevationError.value = result.error ?? 'Windows could not restart OBS as administrator.'
      return
    }
    obsConnected.value = true
    missionRuntime.value = {
      ...missionRuntime.value,
      obsConnected: true,
      obsError: null,
    }
    missionPreviewCapturedAt = 0
    await refreshMissionState({ forceCapture: true })
  } catch (error) {
    obsElevationError.value = error instanceof Error
      ? error.message
      : 'Windows could not restart OBS as administrator.'
  } finally {
    obsElevating.value = false
  }
}

async function confirmMissionCapture() {
  const settings = await window.api.settings.get()
  const mission = settings.onboardingMatchMission
  if (!mission?.active || !missionCapturePreview.value) return
  saving.value = true
  try {
    await window.api.settings.save({
      onboardingMatchMission: { ...mission, captureConfirmedAt: Date.now(), captureRetryCount: 0 },
    })
    missionCaptureVerified.value = true
    minimizeOnboardingOnceRecordingConfirmed(missionRuntime.value.recording)
    missionCaptureRetryCount.value = 0
    missionPreviewError.value = null
  } finally {
    saving.value = false
  }
}

async function rejectMissionCapture() {
  await retryMissionCapture('capture_not_confirmed')
}

async function retryMissionCapture(error: string | null = null) {
  const settings = await window.api.settings.get()
  const mission = settings.onboardingMatchMission
  if (!mission?.active) return
  saving.value = true
  try {
    const captureRetryCount = (mission.captureRetryCount ?? 0) + 1
    await window.api.settings.save({
      onboardingMatchMission: { ...mission, captureConfirmedAt: undefined, captureRetryCount },
    })
    missionCaptureVerified.value = false
    missionCaptureRetryCount.value = captureRetryCount
    missionPreviewError.value = error
    missionPreviewCapturedAt = 0
    await refreshMissionState({ forceCapture: true })
  } finally {
    saving.value = false
  }
}

async function openCaptureSupport() {
  const status = await window.api.app.getStatus().catch(() => null)
  const summary = [
    'UpForge capture setup help',
    `App version: ${status?.version ?? 'unknown'}`,
    `Valorant detected: ${status?.currentGame === 'valorant' || status?.valorantClientOpen ? 'yes' : 'no'}`,
    `OBS connected: ${missionRuntime.value.obsConnected ? 'yes' : 'no'}`,
    `Capture retries: ${missionCaptureRetryCount.value}`,
    `Last capture error: ${missionPreviewError.value ?? 'none'}`,
  ].join('\n')
  await navigator.clipboard.writeText(summary).catch(() => undefined)
  await window.api.app.openUrl(DISCORD_INVITE_URL)
}

async function startBonusMission() {
  completeError.value = ''
  if (isPreview.value && !isAdmin.value) {
    completeError.value = 'A live onboarding test from Preview requires an admin account.'
    return
  }
  if (selectedGame.value !== 'valorant') {
    completeError.value = 'The guided bonus match is launching with Valorant first. Other games are coming next.'
    return
  }
  if (!obsConnected.value) {
    step.value = 4
    return
  }

  saving.value = true
  try {
    // Recheck the live scene without repeating the file test that just passed.
    const preflight = await window.api.obs.runPreflight(!recordingSetupReady.value)
    if (!preflight.ok) {
      guidedSetupPassed.value = false
      obsError.value = preflight.userMessage
        || preflight.error
        || 'OBS could not complete the recording safety check. Return to OBS setup and repair it.'
      step.value = 4
      return
    }

    // The preflight has just proved the exact OBS connection and recording path
    // that this screen will show. Preserve that result while the live poll starts.
    obsConnected.value = true
    missionRuntime.value = {
      ...missionRuntime.value,
      obsConnected: true,
      preflightPassed: true,
      obsError: null,
    }

    if (isAdmin.value) {
      const reset = await window.api.auth.resetOnboardingBonusTest()
      if (!reset.ok) {
        completeError.value = reset.error || 'Could not prepare the admin onboarding test.'
        return
      }
    }

    const bonus = await window.api.auth.getOnboardingBonus()
    if (!bonus.eligible) {
      completeError.value = bonus.claimed
        ? 'This account has already used its free Pro onboarding analysis.'
        : (bonus.error || 'This account is not eligible for the free Pro onboarding analysis.')
      return
    }

    const settings = await window.api.settings.get()
    const previousModes = [...settings.recordedModesByGame.valorant]
    const missionModes = Array.from(new Set([...previousModes, 'SWIFTPLAY']))
    await window.api.settings.save({
      primaryGame: 'valorant',
      autoAnalyse: true,
      fullMatchRecording: true,
      recordedModes: missionModes,
      recordedModesByGame: {
        ...settings.recordedModesByGame,
        valorant: missionModes,
      },
      onboardingMatchMission: {
        active: true,
        game: 'valorant',
        startedAt: Date.now(),
        previousValorantModes: previousModes,
        previousAutoAnalyse: settings.autoAnalyse,
        previousFullMatchRecording: settings.fullMatchRecording,
        adminTest: isAdmin.value,
      },
    })
    missionActive.value = true
    step.value = 5
    await refreshMissionState()
  } catch {
    completeError.value = 'Could not start the free analysis setup. Please try again.'
  } finally {
    saving.value = false
  }
}

async function restoreMissionSettings() {
  const settings = await window.api.settings.get()
  const mission = settings.onboardingMatchMission
  const previousModes = mission?.previousValorantModes
  await window.api.settings.save({
    ...(previousModes
      ? {
          recordedModes: previousModes,
          recordedModesByGame: {
            ...settings.recordedModesByGame,
            valorant: previousModes,
          },
        }
      : {}),
    ...(typeof mission?.previousAutoAnalyse === 'boolean' ? { autoAnalyse: mission.previousAutoAnalyse } : {}),
    ...(typeof mission?.previousFullMatchRecording === 'boolean'
      ? { fullMatchRecording: mission.previousFullMatchRecording }
      : {}),
    onboardingMatchMission: null,
  })
  missionActive.value = false
}

async function skipBonusMission() {
  if (missionActive.value) await restoreMissionSettings()
  await handleComplete()
}

// "Try again" on a failed first match: retry in place (stats sync or analysis, capped per recording);
// a match that can't be retried opens that recording, never the general dashboard.
const missionRetrying = ref(false)
const missionRetryMessage = ref<string | null>(null)
const missionRetries = ref<Record<string, number>>({})
const missionRetryKind = computed(() => {
  const rec = missionRecording.value
  if (!rec) return 'open' as const
  return missionRetryAction(pendingMatchPrimaryAction(rec), { fileAvailable: canWatchRawRecording(rec), attempts: missionRetries.value[rec.id] ?? 0 })
})
watch(() => missionRecording.value?.id, () => { missionRetryMessage.value = null })

async function retryMission() {
  const rec = missionRecording.value
  if (!rec || missionRetrying.value) return
  const kind = missionRetryKind.value
  if (kind === 'open') {
    await restoreMissionSettings()
    await handleComplete({ destination: 'analysis', recordingId: rec.id })
    return
  }
  missionRetries.value = { ...missionRetries.value, [rec.id]: (missionRetries.value[rec.id] ?? 0) + 1 }
  missionRetrying.value = true
  missionRetryMessage.value = null
  try {
    const result = kind === 'retry_stats'
      ? await window.api.recordings.retryMatchStats(rec.id)
      : await window.api.recordings.analyse(rec.id) as { ok?: boolean; error?: string }
    if (result?.error) missionRetryMessage.value = result.error
  } catch {
    missionRetryMessage.value = 'Could not retry this match. Check your connection and try again.'
  } finally {
    missionRetrying.value = false
  }
  await refreshMissionState()
}

async function openBonusAnalysis() {
  const recording = missionRecording.value
  if (!recording || recording.analysisId == null) return
  await restoreMissionSettings()
  await handleComplete({ destination: 'analysis', recordingId: recording.id })
}

async function prefillGameFromUser(): Promise<boolean> {
  const user = (await window.api.auth.getUser()) as {
    primary_game?: string | null
    game_preference?: string | null
  } | null
  const raw = user?.primary_game ?? user?.game_preference
  if (isPrimaryGame(raw)) {
    selectedGame.value = raw
    return true
  }
  return false
}

async function resumeAccountSetup() {
  const hasSavedGame = await prefillGameFromUser()
  if (hasSavedGame) await loadAccountState()
  step.value = resolveOnboardingStep({
    authenticated: isAuthed.value,
    hasSavedGame,
    accountLinked: accountLinked.value,
    activeMission: missionActive.value,
  })
}

function openRegister() {
  if (signInLoading.value || browserBusy.value) return
  rememberSignup()
  void startBrowser({ signUp: true })
}

function startBrowserSignIn() {
  if (signInLoading.value) return
  void startBrowser()
}

/** Signed in (password or browser): start the campaign and move on to the next setup step. */
async function afterSignIn() {
  clearPendingSignup()
  isAuthed.value = true
  await refreshAuthState()
  const campaign = await window.api.auth.startOnboardingCampaign()
  if (!campaign.ok) {
    signInError.value = campaign.error
    return
  }
  await resumeAccountSetup()
}

async function handleSignIn() {
  if (browserBusy.value) return
  signInError.value = ''
  signInLoading.value = true
  try {
    const result = await window.api.auth.login(email.value, password.value)
    noteLoginResult(result)
    if (result.ok) {
      await afterSignIn()
    } else {
      signInError.value = (result as { error?: string }).error || 'Invalid email or password.'
    }
  } catch (e) {
    signInError.value = e instanceof Error ? e.message : 'Sign in failed'
  } finally {
    signInLoading.value = false
  }
}

async function loadAccountState() {
  if (isPreview.value && !window.api) return
  accountError.value = ''
  accountSuccess.value = ''
  accountsLoading.value = true
  try {
    const refreshed = await window.api.auth.refreshUser().catch(() => null) as {
      riot_name?: string | null
      riot_tag?: string | null
      riot_region?: string | null
      riot_accounts?: RiotAccount[]
      max_valorant_accounts?: number
      tier?: string | null
      is_admin?: boolean
      deadlock_account_id?: number | null
      lol_riot_name?: string | null
      lol_riot_tag?: string | null
      lol_platform?: string | null
      primary_game?: string | null
      game_preference?: string | null
    } | null
    isAdmin.value = refreshed?.is_admin === true

    if (selectedGame.value === 'valorant') {
      let accounts: RiotAccount[] = []
      let max = resolveMaxValorantAccounts({
        tier: refreshed?.tier,
        isAdmin: refreshed?.is_admin,
        userMax: refreshed?.max_valorant_accounts,
      })
      try {
        const result = await window.api.auth.listRiotAccounts()
        accounts = Array.isArray(result?.accounts) ? result.accounts : []
        max = resolveMaxValorantAccounts({
          apiMax: result?.max,
          tier: refreshed?.tier,
          isAdmin: refreshed?.is_admin,
          userMax: refreshed?.max_valorant_accounts,
        })
      } catch {
        accounts = []
      }

      // Fallback: session still has a single Riot mirror before / when list is empty
      if (!accounts.length) {
        const user = refreshed ?? (await window.api.auth.getUser()) as {
          riot_name?: string | null
          riot_tag?: string | null
          riot_region?: string | null
          riot_accounts?: RiotAccount[]
          max_valorant_accounts?: number
          tier?: string | null
          is_admin?: boolean
        } | null
        if (user?.riot_accounts?.length) {
          accounts = user.riot_accounts
          max = resolveMaxValorantAccounts({
            apiMax: max,
            tier: user.tier ?? refreshed?.tier,
            isAdmin: user.is_admin ?? refreshed?.is_admin,
            userMax: user.max_valorant_accounts,
          })
        } else if (user?.riot_name?.trim() && user?.riot_tag?.trim()) {
          accounts = [{
            id: 0,
            riot_name: user.riot_name.trim(),
            riot_tag: user.riot_tag.trim(),
            riot_region: user.riot_region ?? null,
            is_active: true,
          }]
          max = resolveMaxValorantAccounts({
            apiMax: max,
            tier: user.tier ?? refreshed?.tier,
            isAdmin: user.is_admin ?? refreshed?.is_admin,
            userMax: user.max_valorant_accounts,
          })
        }
      }

      riotAccounts.value = accounts
      riotAccountsMax.value = max
      showRiotForm.value = accounts.length === 0
    } else if (selectedGame.value === 'cs2') {
      const settings = await window.api.settings.get()
      cs2SteamName.value = settings.cs2SteamName?.trim() || ''
      cs2SteamId.value = null
      const profile = await window.api.cs2.getProfile()
      if (profile?.identity) {
        cs2SteamId.value = profile.identity.steam_id
        if (profile.identity.steam_display_name) {
          cs2SteamName.value = profile.identity.steam_display_name
          if (!isPreview.value && settings.cs2SteamName !== cs2SteamName.value) {
            await window.api.settings.save({ cs2SteamName: cs2SteamName.value })
          }
        }
      }
      cs2Linked.value = Boolean(cs2SteamId.value || cs2SteamName.value)
      try {
        const faceit = await window.api.cs2.getFaceitConnection()
        if (faceit?.connected && faceit.nickname) faceitNickname.value = faceit.nickname
      } catch { /* optional */ }
    } else if (selectedGame.value === 'deadlock') {
      const user = (await window.api.auth.getUser()) as { deadlock_account_id?: number | null } | null
      deadlockLinked.value = Boolean(user?.deadlock_account_id)
    } else {
      const user = (await window.api.auth.getUser()) as {
        lol_riot_name?: string | null
        lol_riot_tag?: string | null
        lol_platform?: string | null
      } | null
      if (user?.lol_riot_name && user?.lol_riot_tag) {
        lolLinked.value = true
        lolDisplayName.value = `${user.lol_riot_name}#${user.lol_riot_tag}`
        if (user.lol_platform) lolPlatform.value = user.lol_platform
      } else {
        lolLinked.value = false
        lolDisplayName.value = ''
      }
    }
  } catch {
    accountError.value = 'Could not load account status. You can continue and link in Settings.'
  } finally {
    accountsLoading.value = false
  }
}

async function linkValorant() {
  accountError.value = ''
  accountSuccess.value = ''
  if (!riotName.value.trim() || !riotTag.value.trim()) {
    accountError.value = 'Enter your Riot name and tag (e.g. PlayerName + 1234).'
    return
  }
  riotBusy.value = true
  try {
    if (isPreview.value) {
      accountSuccess.value = 'Preview only · not saved'
      return
    }
    const result = await window.api.auth.linkRiotAccount({
      riot_name: riotName.value.trim(),
      riot_tag: riotTag.value.trim().replace(/^#/, ''),
      riot_region: riotRegion.value,
    })
    if (!result.ok) {
      accountError.value = result.error || 'Could not link Riot account'
      return
    }
    riotName.value = ''
    riotTag.value = ''
    accountSuccess.value = 'Riot account linked'
    showRiotForm.value = false
    await loadAccountState()
    await window.api.app.refreshDashboard().catch(() => null)
    if (accountLinked.value) step.value = 4
  } finally {
    riotBusy.value = false
  }
}

async function activateRiot(id: number) {
  if (isPreview.value) return
  riotBusy.value = true
  accountError.value = ''
  try {
    const result = await window.api.auth.activateRiotAccount(id)
    if (!result.ok) {
      accountError.value = result.error || 'Could not set active account'
      return
    }
    await loadAccountState()
  } finally {
    riotBusy.value = false
  }
}

async function saveCs2() {
  accountError.value = ''
  if (!cs2SteamName.value.trim()) {
    accountError.value = 'Enter your Steam / in-game name.'
    return
  }
  accountBusy.value = true
  try {
    if (!isPreview.value) {
      await window.api.settings.save({ cs2SteamName: cs2SteamName.value.trim() })
    }
    cs2Linked.value = true
    accountSuccess.value = 'CS2 name saved'
    step.value = 4
  } catch {
    accountError.value = 'Could not save CS2 name'
  } finally {
    accountBusy.value = false
  }
}

async function linkFaceit() {
  if (!faceitNickname.value.trim()) {
    accountError.value = 'Enter a FACEIT nickname.'
    return
  }
  accountBusy.value = true
  accountError.value = ''
  try {
    if (isPreview.value) {
      accountSuccess.value = 'Preview only · not saved'
      return
    }
    const result = await window.api.cs2.connectFaceit(faceitNickname.value.trim())
    if (!result.ok) {
      accountError.value = result.error || 'Could not link FACEIT'
      return
    }
    accountSuccess.value = 'FACEIT linked'
  } finally {
    accountBusy.value = false
  }
}

async function searchDeadlock() {
  const q = steamSearch.value.trim()
  if (!q) {
    accountError.value = 'Enter a Steam name or ID.'
    return
  }
  accountBusy.value = true
  accountError.value = ''
  steamResults.value = []
  try {
    steamResults.value = await window.api.deadlock.searchPlayers(q)
    if (!steamResults.value.length) accountError.value = 'No players found'
  } catch {
    accountError.value = 'Search failed'
  } finally {
    accountBusy.value = false
  }
}

async function connectDeadlock(accountId: number) {
  accountBusy.value = true
  accountError.value = ''
  try {
    if (isPreview.value) {
      deadlockLinked.value = true
      accountSuccess.value = 'Preview only · not saved'
      return
    }
    const result = await window.api.deadlock.connectAccount(accountId)
    if (!result?.ok && result?.error) {
      accountError.value = result.error
      return
    }
    deadlockLinked.value = true
    steamResults.value = []
    accountSuccess.value = 'Steam connected'
    step.value = 4
  } catch (e) {
    accountError.value = e instanceof Error ? e.message : 'Could not connect'
  } finally {
    accountBusy.value = false
  }
}

async function linkLol() {
  accountError.value = ''
  if (!lolName.value.trim() || !lolTag.value.trim()) {
    accountError.value = 'Enter your League Riot name and tag.'
    return
  }
  accountBusy.value = true
  try {
    if (isPreview.value) {
      lolLinked.value = true
      lolDisplayName.value = `${lolName.value.trim()}#${lolTag.value.trim().replace(/^#/, '')}`
      accountSuccess.value = 'Preview only · not saved'
      return
    }
    const result = await window.api.auth.linkLolAccount({
      riot_name: lolName.value.trim(),
      riot_tag: lolTag.value.trim().replace(/^#/, ''),
      lol_platform: lolPlatform.value,
    })
    if (!result.ok) {
      accountError.value = result.error || 'Could not link League account'
      return
    }
    lolLinked.value = true
    lolDisplayName.value = `${lolName.value.trim()}#${lolTag.value.trim().replace(/^#/, '')}`
    accountSuccess.value = 'League account linked'
    step.value = 4
  } finally {
    accountBusy.value = false
  }
}

function openObsDownload() {
  window.open(OBS_DOWNLOAD_URL, '_blank')
  obsWaitingForInstall.value = true
}

// Step 4 with an OBS error: coming back to the app (e.g. after installing OBS) re-runs the check
// by itself, at most once every 30 s and 10 times per visit.
const obsWaitingForInstall = ref(false)
let obsReturnRechecks = 0
let obsReturnRecheckAt = 0
function recheckObsOnReturn() {
  const now = Date.now()
  if (!shouldRecheckObsOnReturn({
    onRecordingStep: step.value === 4,
    hasError: Boolean(obsError.value),
    checking: obsConnecting.value,
    preview: isPreview.value,
    tries: obsReturnRechecks,
    lastAt: obsReturnRecheckAt,
    now,
  })) return
  obsReturnRechecks += 1
  obsReturnRecheckAt = now
  void setupRecordingAutomatically()
}
watch(obsError, (err) => { if (!err) obsWaitingForInstall.value = false })

async function setupRecordingAutomatically() {
  if (obsConnecting.value || isPreview.value) return
  obsConnecting.value = true
  guidedSetupPassed.value = false
  recordingCheckInterrupted = false
  guidedSetupStage.value = 'checking'
  obsError.value = ''
  const checkedGame = selectedGame.value
  try {
    const result = await window.api.obs.guidedSetup(checkedGame)
    if (selectedGame.value !== checkedGame) return
    if (result.ok) {
      // Do not turn a completed test into a ready state after OBS disconnected.
      const status = await window.api.obs.getStatus()
      obsConnected.value = status.connected
      guidedStudioVersion.value = result.studioVersion
      guidedSetupPassed.value = status.connected && !recordingCheckInterrupted
      if (guidedSetupPassed.value) clearObsSkipFlag()
      else if (status.connected) obsError.value = 'OBS reconnected during the recording check. Check again before playing.'
      else obsError.value = 'OBS disconnected after the recording check. Check again before playing.'
    } else {
      obsError.value = result.error
    }
  } catch {
    obsError.value = 'Recording could not be checked. Try again before playing.'
  } finally {
    obsConnecting.value = false
  }
}

async function launchAndConnectObs() {
  obsConnecting.value = true
  obsError.value = ''
  try {
    const result = await window.api.obs.launchAndConnect()
    if (result.ok) {
      obsConnected.value = true
      clearObsSkipFlag()
    } else {
      obsError.value =
        result.error
        ?? 'Could not launch OBS automatically. Download it, open it yourself, then use Connect only.'
    }
  } catch (e) {
    obsError.value = e instanceof Error ? e.message : 'Launch failed'
  } finally {
    obsConnecting.value = false
  }
}

function clearObsSkipFlag() {
  try {
    localStorage.removeItem(OBS_SKIP_KEY)
  } catch { /* ignore */ }
}

async function nextStep() {
  if (step.value === 1) {
    if (!isAuthed.value && !isPreview.value) return
    if (isPreview.value) step.value = 2
    else await resumeAccountSetup()
  } else if (step.value === 2) {
    await loadAccountState()
    step.value = accountLinked.value ? 4 : 3
  } else if (step.value === 3) {
    step.value = 4
  }
  slideDir.value = 'slide-left'
}

function editGame() {
  slideDir.value = 'slide-right'
  step.value = 2
}

function prevStep() {
  slideDir.value = 'slide-right'
  step.value = step.value === 5 ? 4 : 2
}

async function handleComplete(opts?: { destination?: 'dashboard' | 'analysis'; recordingId?: string }) {
  if (saving.value) return
  completeError.value = ''
  if (isPreview.value) {
    // Leaving a preview goes back to where it was opened (Settings → Advanced, Dev tools), unless the
    // preview's own first-report action picked a destination.
    const back = opts?.destination ? null : previewReturnRoute(route.query.from)
    router.push(back ?? resolveOnboardingCompletionRoute(opts))
    return
  }
  saving.value = true
  try {
    const current = await window.api.settings.get()
    if (recordingSetupReady.value) clearObsSkipFlag()
    else {
      try { localStorage.setItem(OBS_SKIP_KEY, '1') } catch { /* storage may be unavailable */ }
    }
    await window.api.settings.save({
      onboardingComplete: true,
      onboardingRecordingVerified: recordingSetupReady.value,
      // Local first: the campaign call syncs in the background and retries on the next launch.
      onboardingCampaignSyncPending: true,
      firstRun: false,
      primaryGame: selectedGame.value,
      // The pre-selected startup answer counts even if the player never touched it (asked once).
      ...(isWindowsPlatform && !current.launchOnStartupPromptAnswered ? launchOnStartupChoicePatch(launchOnStartupChosen.value) : {}),
      // The trainer follows games it has a sensitivity scale for (not League), with that game's own sensitivity.
      ...(isTrainerGame(selectedGame.value) ? { trainerMouse: { ...current.trainerMouse, game: selectedGame.value } } : {}),
    })
    void syncPendingOnboardingCampaign({
      complete: () => window.api.auth.completeOnboardingCampaign(),
      saveSettings: (patch) => window.api.settings.save(patch),
    })
    router.push(resolveOnboardingCompletionRoute(opts))
  } catch (e) {
    console.error('[Onboarding] Failed to save settings:', e)
    completeError.value = 'Could not save setup on this PC. Try again.'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.wiz-root {
  background: #111111;
  position: relative;
}

.wiz-shell {
  background: #111111;
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.05) inset,
    0 24px 80px rgba(0, 0, 0, 0.55);
}

.wiz-step {
  padding: 28px 28px 32px;
}

.wiz-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
}

.wiz-shell :deep(.btn-primary) {
  box-shadow: none;
  padding: 10px 16px;
}

.wiz-shell :deep(.btn-primary:hover:not(:disabled)) {
  box-shadow: none;
  filter: brightness(1.1);
  transform: none;
}

.wiz-input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.wiz-input:focus {
  border-color: #ff4655;
  background: rgba(255, 255, 255, 0.05);
}

.wiz-input::placeholder {
  color: #4b5563;
}

.slide-left-enter-active,
.slide-right-enter-active {
  transition: all 0.24s cubic-bezier(0.4, 0, 0.2, 1);
}
.slide-left-leave-active,
.slide-right-leave-active {
  transition: all 0.24s cubic-bezier(0.4, 0, 0.2, 1);
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
}

.slide-left-enter-from {
  transform: translateX(40px);
  opacity: 0;
}
.slide-left-leave-to {
  transform: translateX(-40px);
  opacity: 0;
}

.slide-right-enter-from {
  transform: translateX(-40px);
  opacity: 0;
}
.slide-right-leave-to {
  transform: translateX(40px);
  opacity: 0;
}
</style>
