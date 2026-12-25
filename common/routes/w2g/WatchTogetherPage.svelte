<script context='module'>
  import { copyToClipboard } from '@/modules/clipboard.js'
  import { EventEmitter } from 'events'
  import { writable } from 'simple-store-svelte'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { page } from '@/modules/navigation.js'
  import { IPC } from '@/modules/bridge.js'
  import WPC from '@/modules/wpc.js'
  import 'browser-event-target-emitter'
  import Debug from 'debug'
  const debug = Debug('ui:w2g')

  export const w2gEmitter = new EventEmitter()

  /** @type {import('simple-store-svelte').Writable<W2GClient | null>} */
  export const state = writable(null)

  function joinLobby (code) {
    debug('Joining lobby with code:', code)
    if (state.value) state.value.destroy()
    const w2g = new W2GClient(code)
    state.value = w2g
    w2g.on('index', i => w2gEmitter.emit('setindex', i))
    w2g.on('player', state => w2gEmitter.emit('playerupdate', { time: state.time, paused: state.paused }))

    if (!code) invite()
  }
  WPC.listen('magnet', (detail) => state.value?.magnetLink(detail))

  w2gEmitter.on('player', data => state.value?.playerStateChanged(data))
  w2gEmitter.on('index', index => state.value?.mediaIndexChanged(index))

  IPC.on('w2glink', (link) => {
    joinLobby(link)
    page.navigateTo(page.WATCH_TOGETHER)
  })

  function invite () {
    if (!state.value?.inviteLink) return
    copyToClipboard(state.value.inviteLink, 'invite code')
  }
</script>

<script>
  import Lobby from '@/routes/w2g/components/Lobby.svelte'
  import { Plus, UserPlus } from 'lucide-svelte'
  import { W2GClient } from '@/routes/w2g/components/w2g.js'
  import { click } from '@/modules/click.js'

  let joinText = ''
  let joinError = ''

  const inviteRx = /([A-Za-z0-9]{16})/
  function checkInvite (value, showError = false) {
    if (!value?.trim()) {
      joinError = ''
      return false
    }
    const match = value.match(inviteRx)?.[1]
    if (!match) {
      if (showError) joinError = 'Enter a valid 16-character lobby code or froyo://w2g/ invite link.'
      return false
    }
    joinError = ''
    page.navigateTo(page.WATCH_TOGETHER)
    joinLobby(match)
    joinText = ''
    return true
  }

  function submitJoin () {
    if (!joinText.trim()) {
      joinError = 'Paste a lobby code or invite link first.'
      return
    }
    checkInvite(joinText, true)
  }

  function handleJoinInput () {
    if (joinError) joinError = ''
    if (inviteRx.test(joinText)) checkInvite(joinText)
  }
</script>

<div class='d-flex h-full align-items-center justify-content-md-center flex-column px-15 px-md-20 pb-20 overflow-y-auto scroll-container' class:pt-safe-area={!$status.match(/offline/i)}>
  {#if !$state}
    <h1 class='font-scale-50 font-weight-bold pt-20 mt-20 mt-md-0 mb-0 root text-center'>Watch Together</h1>
    <p class='text-muted font-size-16 text-center mt-10 mb-20 px-10'>Sync playback and chat with friends in a peer-to-peer room.</p>
    <div class='w2g-cards d-flex flex-row flex-wrap justify-content-center align-items-stretch mb-20 pb-20 root position-relative w-full'>
      <div class='card w2g-card d-flex flex-column align-items-center justify-content-between m-0 p-20'>
        <div class='d-flex flex-column align-items-center justify-content-center flex-grow-1 w-full'>
          <UserPlus size='5.5rem' class='text-primary mb-15' aria-hidden='true' />
          <h2 class='font-weight-bold font-scale-34 m-0'>Join Lobby</h2>
        </div>
        <div class='w-full mt-15'>
          <label class='sr-only' for='w2g-join-input'>Lobby code or invite link</label>
          <input
            id='w2g-join-input'
            type='text'
            class='form-control text-center w-full'
            autocomplete='off'
            aria-label='Lobby code or invite link'
            aria-invalid={joinError ? 'true' : undefined}
            aria-describedby={joinError ? 'w2g-join-error' : undefined}
            bind:value={joinText}
            on:input={handleJoinInput}
            data-option='search'
            placeholder='Lobby Code or Link'
            on:keydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitJoin() } }} />
          {#if joinError}
            <div id='w2g-join-error' class='text-danger font-size-12 mt-5 text-center' role='alert'>{joinError}</div>
          {/if}
          <button class='btn w2g-join-btn btn-lg mt-10 btn-block d-flex align-items-center justify-content-center' type='button' use:click={submitJoin}><span>Join Lobby</span></button>
        </div>
      </div>
      <div class='card w2g-card d-flex flex-column align-items-center justify-content-between m-0 p-20'>
        <div class='d-flex flex-column align-items-center justify-content-center flex-grow-1 w-full'>
          <Plus size='5.5rem' class='text-primary mb-15' aria-hidden='true' />
          <h2 class='font-weight-bold font-scale-34 m-0'>Create Lobby</h2>
        </div>
        <div class='w-full mt-15'>
          <p class='text-muted font-size-12 text-center mb-10'>Generates a private code and copies your invite link.</p>
          <button class='btn btn-primary btn-lg btn-block d-flex align-items-center justify-content-center' type='button' use:click={() => joinLobby()}><span>Create Lobby</span></button>
        </div>
      </div>
    </div>
  {:else}
    <Lobby {state} {invite} />
  {/if}
</div>

<style>
  .w2g-cards {
    gap: 2rem;
    max-width: 72rem;
  }
  .w2g-card {
    width: min(30rem, 100%);
    min-height: 30rem;
    background: var(--dark-color-light) !important;
    border: 1px solid var(--border-color-sp) !important;
    border-radius: 1rem;
  }
  .w2g-join-btn {
    background: var(--dark-color-very-light) !important;
    color: var(--dm-text-color, #fff) !important;
    border: 1px solid var(--border-color-sp) !important;
  }
  .w2g-join-btn:hover {
    background: var(--gray-color-light) !important;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>