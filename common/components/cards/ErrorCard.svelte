<script>
  import { RefreshCw } from 'lucide-svelte'

  export let promise
  export let onRetry = null
  export let compact = false
</script>

{#await promise then res}
  {#if !res || res?.errors}
    {@const errors = res?.errors}
    {@const errText = JSON.stringify(errors || '')}
    {@const filteredErrors = Array.isArray(errors) ? errors.filter(error => !error?.message?.match?.(/found no results|extension is not enabled/i)) : []}
    <div class='p-20 d-flex align-items-center justify-content-center w-full error-card' class:compact class:h-410={!compact} role='alert'>
      <div class='mw-full error-body'>
        <h2 class='mb-5 text-white font-weight-bold text-center m-0 font-scale-24'>
          Ooops!
        </h2>
        {#if errors}
          <div class='font-size-22 text-center text-muted'>
            {#if errText.match(/found no results/i) || errText.match(/will be released on|hasn't released yet/i)}
              No results found.
            {:else if (errText.match(/extension is not enabled/i) && !filteredErrors.length) || errText.match(/no torrent sources/i)}
              No Extensions Found
            {:else if errors?.length === 1 && Array.isArray(errors[0].message)}
              {errors[0].message[0]}
            {:else}
              Looks like something went wrong!
            {/if}
          </div>
        {/if}
        <div class='font-size-16 text-center text-muted mt-5 error-detail'>
          {#if !res?.errors}
            Looks like there's nothing here.
          {:else if errText.match(/extension is not enabled/i) && !filteredErrors.length}
            It looks like you haven't added any extension sources, manage your extensions in the settings.
          {:else if errText.match(/found no results/i)}
            You can manually specify a torrent by providing a link or file.
          {:else if errors?.length === 1 && Array.isArray(errors[0].message)}
            {#each errors[0].message.slice(1) as message}
              <div>{message}</div>
            {/each}
          {:else}
            {#each filteredErrors as error}
              <div>{error?.message || String(error)}</div>
            {/each}
          {/if}
        </div>
        {#if onRetry}
          <div class='d-flex justify-content-center mt-15'>
            <button type='button' class='btn btn-secondary d-flex align-items-center justify-content-center' on:click={onRetry}>
              <RefreshCw size='1.5rem' class='mr-5' />Retry
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
{:catch error}
  <div class='p-20 d-flex align-items-center justify-content-center w-full error-card' class:compact class:h-410={!compact} role='alert'>
    <div class='mw-full error-body'>
      <h2 class='mb-5 text-white font-weight-bold text-center m-0 font-scale-24'>
        Ooops!
      </h2>
      <div class='font-size-18 text-center text-muted'>
        Looks like something went wrong!
      </div>
      {#if error?.message}
        <div class='font-size-14 text-center text-muted mt-5 error-detail'>
          {error.message}
        </div>
      {/if}
      {#if onRetry}
        <div class='d-flex justify-content-center mt-15'>
          <button type='button' class='btn btn-secondary d-flex align-items-center justify-content-center' on:click={onRetry}>
            <RefreshCw size='1.5rem' class='mr-5' />Retry
          </button>
        </div>
      {/if}
    </div>
  </div>
{/await}

<style>
  .h-410 {
    min-height: 32rem;
  }
  .error-card.compact {
    min-height: 18rem;
  }
  .error-body {
    max-width: 56rem;
  }
  .error-detail {
    overflow-wrap: anywhere;
  }
</style>