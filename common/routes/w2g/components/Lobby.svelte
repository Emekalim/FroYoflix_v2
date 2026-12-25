<script>
  import { onDestroy } from 'svelte'
  import { click } from '@/modules/click.js'
  import User from '@/routes/w2g/components/User.svelte'
  import Message from '@/routes/w2g/components/Message.svelte'
  import { SendHorizontal, DoorOpen, UserPlus, Check, Copy } from 'lucide-svelte'
  export let invite

  /** @type {import('simple-store-svelte').Writable<import('./w2g.js').W2GClient | null>} */
  export let state

  function cleanup () {
    state.value?.destroy()
    state.value = null
  }

  $: peers = $state?.peers
  $: peerList = $peers ? Object.values($peers) : []
  $: messages = $state?.messages
  $: groupedMessages = groupMessages($messages)
  $: roomCode = $state?.code || ''

  let copied = false
  let copiedTimeout = null
  function handleInvite () {
    invite?.()
    copied = true
    clearTimeout(copiedTimeout)
    copiedTimeout = setTimeout(() => { copied = false }, 2_000)
  }

  onDestroy(() => {
    clearTimeout(copiedTimeout)
  })

  /**
   * @param {{ message: string, user: import('@/modules/al.d.ts').Viewer | {id: string }, type: 'incoming' | 'outgoing', date: Date }[]} messages
   */
  function groupMessages (messages) {
    if (!messages?.length) return []
    const grouped = []
    for (const { message, user, type, date } of messages.slice(-50)) {
      const last = grouped[grouped.length - 1]
      if (last && last.user.id === user.id) {
        last.messages.push(message)
      } else {
        grouped.push({ user, messages: [message], type, date })
      }
    }
    return grouped
  }

  let message = ''
  $: rows = Math.min(4, Math.max(1, message.split('\n').length))

  function sendMessage () {
    const trimmed = message.trim()
    if (trimmed && state.value) {
      state.value.message(trimmed)
      message = ''
    }
  }

  function checkInput (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }
</script>

<div class='d-flex flex-column root w-full position-relative px-10 px-md-20 h-full overflow-hidden'>
  <div class='lobby-header d-flex flex-wrap align-items-center justify-content-between py-10 px-10 border-bottom'>
    <div class='d-flex align-items-center flex-wrap' style='gap: 1rem;'>
      <span class='lobby-status font-size-12 font-weight-bold px-10 py-5 rounded' role='status'>
        {peerList.length > 1 ? 'Connected' : 'Waiting for peers'}
      </span>
      {#if roomCode}
        <button
          type='button'
          class='btn btn-sm d-flex align-items-center border-0 shadow-none lobby-btn'
          aria-label={copied ? 'Invite link copied' : 'Copy room invite link'}
          title={copied ? 'Copied!' : 'Copy invite link'}
          use:click={handleInvite}>
          <span class='text-monospace mr-5'>{roomCode}</span>
          {#if copied}
            <Check size='1.5rem' class='text-success' aria-hidden='true' />
          {:else}
            <Copy size='1.5rem' aria-hidden='true' />
          {/if}
        </button>
      {/if}
      <span class='sr-only' aria-live='polite'>{copied ? 'Invite link copied to clipboard' : ''}</span>
    </div>
    <div class='d-flex align-items-center' style='gap: 0.75rem;'>
      <button
        class='btn d-flex align-items-center justify-content-center border-0 shadow-none lobby-btn text-success'
        title={copied ? 'Copied!' : 'Copy invite link'}
        aria-label={copied ? 'Invite link copied' : 'Copy invite link'}
        type='button'
        use:click={handleInvite}>
        {#if copied}
          <Check size='1.8rem' strokeWidth={2.5} aria-hidden='true' />
          <span class='ml-5 d-none d-sm-inline font-size-14'>Copied</span>
        {:else}
          <UserPlus size='1.8rem' strokeWidth={2.5} aria-hidden='true' />
          <span class='ml-5 d-none d-sm-inline font-size-14'>Invite</span>
        {/if}
      </button>
      <button
        class='btn d-flex align-items-center justify-content-center border-0 shadow-none lobby-btn text-danger'
        title='Leave lobby'
        aria-label='Leave lobby'
        type='button'
        use:click={cleanup}>
        <DoorOpen size='1.8rem' strokeWidth={2.5} aria-hidden='true' />
        <span class='ml-5 d-none d-sm-inline font-size-14'>Leave</span>
      </button>
    </div>
  </div>

  <div class='d-flex flex-md-row flex-column-reverse w-full flex-grow-1 overflow-hidden pt-10 pb-transition'>
    <div class='d-flex flex-column flex-grow-1 overflow-hidden px-10 px-md-15 pb-10 pb-md-20' style='min-height: 0;'>
      <div class='flex-grow-1 overflow-y-auto scroll-container pr-5 d-flex flex-column' role='log' aria-live='polite' aria-label='Lobby chat messages'>
        {#if !groupedMessages.length}
          <div class='my-auto text-center text-muted py-20 px-10' role='status'>
            <div class='font-size-18 font-weight-bold text-white mb-5'>
              {peerList.length > 1 ? 'Say hello!' : 'Waiting for others to join'}
            </div>
            <div class='font-size-14'>
              {peerList.length > 1
                ? 'Start playback or send a message below.'
                : 'Share the invite link above, then send a message below.'}
            </div>
          </div>
        {:else}
          <div class='mt-auto'>
            {#each groupedMessages as { user, messages, type, date }}
              <Message time={date} {user} {messages} {type} />
            {/each}
          </div>
        {/if}
      </div>
      <div class='d-flex align-items-end pt-10' style='gap: 0.75rem;'>
        <label class='sr-only' for='w2g-message-input'>Chat message</label>
        <textarea
          id='w2g-message-input'
          bind:value={message}
          class='form-control h-auto px-15 py-10 line-height-normal flex-grow-1 shadow-0 long-input'
          {rows}
          style='resize: none; min-height: 44px;'
          autocomplete='off'
          maxlength='2048'
          aria-label='Chat message'
          placeholder='Message'
          on:keydown={checkInput} />
        <button
          class='btn btn-primary d-flex align-items-center justify-content-center border-0 px-0 shadow-none lobby-btn flex-shrink-0'
          title='Send message'
          aria-label='Send message'
          type='button'
          disabled={!message.trim()}
          use:click={sendMessage}>
          <SendHorizontal size='1.8rem' strokeWidth={2.5} aria-hidden='true' />
        </button>
      </div>
    </div>
    <div class='lobby-members d-flex flex-column px-10 px-md-15 pb-10 pb-md-0 flex-shrink-0'>
      {#if peers}
        <h2 class='font-size-18 font-weight-bold pl-5 pb-5 m-0'>
          {peerList.length} {peerList.length === 1 ? 'Member' : 'Members'}
        </h2>
        <div class='overflow-y-auto scroll-container'>
          {#each peerList as { user }}
            <User {user} />
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .lobby-header {
    gap: 0.75rem;
    border-color: var(--border-color-sp) !important;
  }
  .lobby-status {
    background: var(--dark-color-light);
    color: var(--dm-text-color, #fff);
    white-space: nowrap;
    line-height: 1.4;
  }
  .lobby-btn {
    min-width: 44px;
    min-height: 44px;
  }
  .lobby-members {
    width: 100%;
    max-height: 14rem;
  }
  @media (min-width: 769px) {
    .lobby-members {
      width: 28rem;
      max-height: none;
    }
  }
  .pb-transition {
    transition: padding .4s ease;
    will-change: padding;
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