<script>
  import { click } from '@/modules/click.js'
  import { IPC } from '@/modules/bridge.js'
  import { ExternalLink } from 'lucide-svelte'

  /** @type {import("d:/Webdevelopment/froyo/common/modules/al").Viewer | {}} */
  export let user = {}
</script>

<div class='d-flex align-items-center pb-10' style='min-width: 0;'>
  <img src={user?.avatar?.medium || user?.picture || 'https://s4.anilist.co/file/anilistcdn/user/avatar/large/default.png'} alt={`${user?.name || 'Anonymous'} avatar`} class='w-50 h-50 rounded-circle p-5 flex-shrink-0' style='object-fit: cover;' />
  <div class='font-size-16 line-height-normal pl-5 text-truncate flex-grow-1' style='min-width: 0;'>
    {user?.name || 'Anonymous'}
  </div>
  {#if user?.name}
    <button
      type='button'
      class='btn btn-square btn-link text-primary d-flex align-items-center justify-content-center ml-auto flex-shrink-0 border-0 shadow-none'
      style='min-width: 44px; min-height: 44px;'
      aria-label={`Open ${user.name}'s profile`}
      title={`Open ${user.name}'s profile`}
      use:click={() => IPC.emit('open', (user?.avatar?.medium ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + user.name)}>
      <ExternalLink size='1.8rem' aria-hidden='true' />
    </button>
  {/if}
</div>
