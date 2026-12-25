<script>
  import FullBanner from '@/components/banner/FullBanner.svelte'
  import BannerSk from '@/components/skeletons/BannerSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { settings } from '@/modules/settings.js'
  export let data

  function shuffle (media) {
    const array = media.filter(media => media.bannerImage || media.trailer?.id || (settings.value.adult === 'hentai' && settings.value.hentaiBanner && media.coverImage?.extraLarge)) // filter entries that shouldn't be considered first.
    let currentIndex = (array.length >= 10 ? 10 : array.length) // We only need the first 10 entries, anything else wouldn't really be high in popularity.
    let randomIndex
    while (currentIndex > 0) {
      randomIndex = Math.floor(Math.random() * currentIndex--);
      [array[currentIndex], array[randomIndex]] = [array[randomIndex], array[currentIndex]]
    }
    return array
  }

  function shuffleAndFilter (media) {
    return shuffle(media).slice(0, 5)
  }
</script>

<div class='w-full h-400 position-relative'>
  {#await data}
    <BannerSk />
  {:then res}
    {@const mediaList = res && !res.errors ? shuffleAndFilter(res?.data?.Page?.media?.filter(Boolean) || []) : []}
    {#if !res?.errors && mediaList.length}
      <FullBanner {mediaList} />
    {:else if res?.errors}
      <ErrorCard promise={res} compact={true} />
    {/if}
  {:catch error}
    <ErrorCard promise={Promise.reject(error)} compact={true} />
  {/await}
</div>