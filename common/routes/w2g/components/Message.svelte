<script>
  /** @type {import("d:/Webdevelopment/froyo/common/modules/al").Viewer | {}} */
  export let user = {}

  /** @type {string[]} */
  export let messages = []

  /** @type {Date} */
  export let time

  /** @type {'incoming' | 'outgoing'} */
  export let type = 'incoming'
  const incoming = type === 'incoming'
</script>

<div class='message d-flex flex-row mt-15' class:flex-row={incoming} class:flex-row-reverse={!incoming}>
  <img src={user?.avatar?.medium || user?.picture || 'https://s4.anilist.co/file/anilistcdn/user/avatar/large/default.png'} alt={`${user?.name || 'Anonymous'} avatar`} class='w-50 h-50 rounded-circle p-5 mt-auto flex-shrink-0 avatar-img' />
  <div class='d-flex flex-column px-10 align-items-start flex-auto' class:align-items-start={incoming} class:align-items-end={!incoming} style='min-width: 0;'>
    <div class='pb-5 d-flex flex-row align-items-center px-5'>
      <div class='font-weight-bold font-size-16 line-height-normal text-truncate'>
        {user?.name || 'Anonymous'}
      </div>
      {#if time}
        <div class='text-muted pl-10 font-size-12 line-height-normal flex-shrink-0'>
          {time.toLocaleTimeString?.([], { hour: '2-digit', minute: '2-digit' }) || ''}
        </div>
      {/if}
    </div>
    {#each messages as message}
      <div class='msg-bubble py-10 px-15 rounded-top mb-5 select-all pre-wrap text-break-word'
        class:bg-dark-light={incoming} class:bg-accent={!incoming} class:text-white={!incoming}
        class:rounded-right={incoming} class:rounded-left={!incoming}>
        {message}
      </div>
    {/each}
  </div>
</div>

<style>
  .message {
    --base-border-radius: 1.3rem;
  }
  .avatar-img {
    object-fit: cover;
  }
  .msg-bubble {
    max-width: min(85%, 42rem);
  }
  .bg-accent {
    background-color: var(--accent-color);
  }
  .flex-auto {
    flex: auto;
  }
</style>
