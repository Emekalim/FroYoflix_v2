<script>
    import { writable } from 'simple-store-svelte'
    import { tick } from 'svelte'
    import { click } from '@/modules/click.js'
    import { createListener } from '@/modules/util.js'

    export let id
    export let form = null
    export let value
    export let altValue = null
    export let constrainAlt = true
    export let headers = null
    export let options
    export let arrayValue = true
    export let displaySize = 20
    export let disabled = false
    export let ariaLabel = ''

    let inputEl
    let menuEl
    let flipUp = false
    let activeIndex = -1

    function getOptions() {
        if (Array.isArray(options) && options.every(item => typeof item === 'string' || typeof item === 'number')) return options
        else if (typeof options === 'object' && options != null) return Object.keys(options)
        throw new Error('Invalid list format')
    }

    function getOptionDisplay(option) {
        if (Array.isArray(options) && options.every(item => typeof item === 'string' || typeof item === 'number')) return String(option)
        else if (typeof options === 'object' && options != null) return Object.prototype.hasOwnProperty.call(options, option) ? options[option] : null
    }

    const dropdown = writable(false)
    let listenerInit = null
    function createDropdownListener() {
        const { reactive, init } = createListener([`custom-menu-${id}`])
        listenerInit = init
        init(true, true)
        reactive.subscribe(isActive => {
            if (!isActive) {
                closeDropdown(false)
            }
        })
    }

    function closeDropdown(returnFocus = false) {
        dropdown.update(() => {
            listenerInit?.(false, true)
            listenerInit = null
            searchTextInput = ''
            activeIndex = -1
            return false
        })
        if (returnFocus) inputEl?.focus()
    }

    function updateMenuPlacement() {
        if (!inputEl) return
        const rect = inputEl.getBoundingClientRect()
        const spaceBelow = window.innerHeight - rect.bottom
        const spaceAbove = rect.top
        flipUp = spaceBelow < 220 && spaceAbove > spaceBelow
    }

    async function openDropdown() {
        if (disabled) return
        if (!$dropdown) {
            updateMenuPlacement()
            dropdown.set(true)
            createDropdownListener()
            activeIndex = -1
            await tick()
            updateMenuPlacement()
        }
    }

    function includes(value1, value2) {
        return arrayValue ? value1?.includes(value2) : String(value1)?.includes(String(value2))
    }

    function selectOption(option, isAlt = false) {
        const targetValue = isAlt ? altValue : value
        const oppositeValue = isAlt ? value : altValue
        if (isAlt && altValue === null) return

        if (includes(targetValue, option)) {
            const next = arrayValue ? targetValue.filter(item => item !== option) : null
            if (isAlt) altValue = next
            else value = next
        } else {
            const next = arrayValue ? [...(Array.isArray(targetValue) ? targetValue : targetValue ? [targetValue] : []), option] : option
            if (isAlt) altValue = next
            else value = next

            if (oppositeValue && constrainAlt) {
                if (isAlt) value = arrayValue ? [] : null
                else altValue = arrayValue ? [] : null
            } else if (includes(oppositeValue, option)) {
                const cleaned = arrayValue ? oppositeValue.filter(item => item !== option) : null
                if (isAlt) value = cleaned
                else altValue = cleaned
            }
        }
        setTimeout(() => form?.dispatchEvent(new Event('input', { bubbles: true })))
    }

    let searchTextInput = ''
    let headerEntries = []
    let headerSections = []
    let visibleGroups = []
    let flatOptions = []
    $: headerEntries = Object.entries(headers || {})
    $: headerSections = buildHeaderSections(headerEntries, options)

    function buildHeaderSections(entries, _options) {
        const allOptions = getOptions()
        const sections = []
        for (let i = 0; i < entries.length; i++) {
            const [startValue, headerLabel] = entries[i]
            const startIndex = allOptions.indexOf(startValue)
            const endIndex = i + 1 < entries.length ? allOptions.indexOf(entries[i + 1][0]) : allOptions.length
            if (startIndex !== -1) sections.push({ header: headerLabel, start: startIndex, end: endIndex })
        }
        return sections
    }

    $: visibleGroups = computeVisibleGroups(searchTextInput, options, headerSections, value, altValue, displaySize)
    $: flatOptions = visibleGroups.flatMap(g => g.options)
    $: if (activeIndex >= flatOptions.length) activeIndex = flatOptions.length - 1
    $: activeOptionId = ($dropdown && activeIndex >= 0 && flatOptions[activeIndex] !== undefined) ? `opt-${id}-${activeIndex}` : ''

    function computeVisibleGroups(rawInput, _options, sections, selected, excluded, maxDisplay) {
        const allOptions = getOptions()
        const query = rawInput ? rawInput.toLowerCase() : null
        const term = query ? (query.startsWith('!') ? query.slice(1) : query) : null
        const sourceSections = sections?.length ? sections : [{ header: null, start: 0, end: allOptions.length || 1 }]
        let count = 0
        const groups = []
        for (const { header, start, end } of sourceSections) {
            const limit = Math.max(0, (sections?.length ? end : maxDisplay) - count)
            const opts = allOptions
                .slice(start, end)
                .filter(val => !term || includes(getOptionDisplay(val)?.toLowerCase(), term))
                .sort((a, b) => ((includes(selected, a) ? -1 : 1) - (includes(selected, b) ? -1 : 1)) || ((includes(excluded, a) ? 0 : 1) - (includes(excluded, b) ? 0 : 1)))
                .slice(0, limit)
            if (opts.length > 0) {
                const startOffset = count
                groups.push({ header, options: opts, startOffset })
                count += opts.length
            }
        }
        return groups
    }

    function scrollActiveIntoView() {
        if (!menuEl || activeIndex < 0) return
        const el = menuEl.querySelector(`#opt-${CSS.escape(id)}-${activeIndex}`)
        el?.scrollIntoView({ block: 'nearest' })
    }

    async function filterTags(event, trigger) {
        if (trigger === 'keydown') {
            if (event.key === 'Escape') {
                if ($dropdown) {
                    event.preventDefault()
                    event.stopPropagation()
                    closeDropdown(true)
                }
                return
            }
            if (event.key === 'Tab') {
                if ($dropdown) closeDropdown(false)
                return
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                event.stopPropagation()
                if (!$dropdown) {
                    await openDropdown()
                    activeIndex = flatOptions.length ? (event.key === 'ArrowDown' ? 0 : flatOptions.length - 1) : -1
                } else if (flatOptions.length) {
                    const delta = event.key === 'ArrowDown' ? 1 : -1
                    activeIndex = (activeIndex + delta + flatOptions.length) % flatOptions.length
                }
                await tick()
                scrollActiveIntoView()
                return
            }
            if (event.key === 'Home' && $dropdown && flatOptions.length) {
                event.preventDefault()
                event.stopPropagation()
                activeIndex = 0
                await tick()
                scrollActiveIntoView()
                return
            }
            if (event.key === 'End' && $dropdown && flatOptions.length) {
                event.preventDefault()
                event.stopPropagation()
                activeIndex = flatOptions.length - 1
                await tick()
                scrollActiveIntoView()
                return
            }
            if (event.key === 'Enter' && $dropdown && activeIndex >= 0 && flatOptions[activeIndex] !== undefined) {
                event.preventDefault()
                event.stopPropagation()
                const isAlt = event.target.value.startsWith('!') && altValue !== null
                selectOption(flatOptions[activeIndex], isAlt)
                searchTextInput = ''
                return
            }
        }

        const textValue = event.target.value
        const isAlt = textValue.startsWith('!')
        const inputValue = isAlt ? textValue.slice(1) : textValue
        let bestMatch = getOptions().find(item => getOptionDisplay(item)?.toLowerCase() === inputValue.toLowerCase())
        let found = false
        if ((trigger === 'keydown' && (event.key === 'Enter' || event.code === 'Enter')) || (trigger === 'input' && bestMatch)) {
            if (!bestMatch || inputValue.endsWith('*')) {
                bestMatch = (inputValue.endsWith('*') && inputValue.slice(0, -1)) ||
                    getOptions().find(item => getOptionDisplay(item)?.toLowerCase().startsWith(inputValue.toLowerCase())) ||
                    getOptions().find(item => getOptionDisplay(item)?.toLowerCase().endsWith(inputValue.toLowerCase()))
            }
            if (bestMatch) {
                if (trigger === 'keydown') {
                    event.preventDefault()
                    event.stopPropagation()
                }
                selectOption(bestMatch, isAlt && altValue !== null)
                searchTextInput = ''
                activeIndex = -1
                found = true
            }
        }
        if (trigger === 'input') activeIndex = -1
        if (!found && !(event.key === 'Tab' || event.code === 'Tab') && !$dropdown) {
            await openDropdown()
        }
    }

    function toggleDropdown() {
        if ($dropdown) closeDropdown(false)
        else openDropdown()
    }

    $: placeholderText = (Array.isArray(value) && value.length ? value.map((v) => getOptionDisplay(v) || v) : [])
        .concat(Array.isArray(altValue) && altValue?.length ? altValue?.map((v) => '!' + (getOptionDisplay(v) || v)) : [])
        .join(', ') || (!arrayValue && ([value, (altValue ? '!' + altValue : '')].filter(Boolean).join(', '))) || 'Any'
    $: hasSelection = (Array.isArray(value) && value.length > 0) || (Array.isArray(altValue) && altValue.length > 0) || (!arrayValue && Boolean(value || altValue))
</script>

<div class='custom-dropdown w-full position-relative'>
    <input
        bind:this={inputEl}
        id='search-{id}'
        type='search'
        role='combobox'
        aria-label={ariaLabel || undefined}
        aria-autocomplete='list'
        aria-expanded={$dropdown}
        aria-haspopup='listbox'
        aria-controls='listbox-{id}'
        aria-activedescendant={activeOptionId || undefined}
        class='form-control text-capitalize custom-menu-{id} no-bubbles text-truncate {$$restProps.class || ""}'
        class:fix-border={!form}
        class:bg-dark={!form}
        class:bg-dark-light={form}
        class:has-selection={hasSelection}
        disabled={disabled}
        class:not-reactive={disabled}
        autocomplete='off'
        spellcheck='false'
        bind:value={searchTextInput}
        on:keydown={(event) => filterTags(event, 'keydown')}
        on:input={(event) => filterTags(event, 'input')}
        use:click={() => toggleDropdown()}
        data-option='search'
        placeholder={placeholderText}
    />
    {#if $dropdown}
        <div
            bind:this={menuEl}
            id='listbox-{id}'
            role='listbox'
            aria-multiselectable={arrayValue || undefined}
            class='custom-dropdown-menu position-absolute mh-300 overflow-y-auto w-full bg-dark custom-menu-{id}'
            class:flip-up={flipUp}
        >
            {#if visibleGroups.length === 0}
                <div class='text-muted text-center p-10 font-size-12 not-reactive'>No matching options</div>
            {:else}
                {#each visibleGroups as { header, options: groupOptions, startOffset }}
                    {#if header}<div role='presentation' class='not-reactive font-weight-bold px-10 py-5 text-muted font-size-12'>{header}</div>{/if}
                    {#each groupOptions as option, localIdx}
                        {@const optIdx = startOffset + localIdx}
                        <div
                            id='opt-{id}-{optIdx}'
                            role='option'
                            aria-selected={includes(value, option)}
                            data-excluded={includes(altValue, option) ? 'true' : undefined}
                            tabindex='-1'
                            class='custom-dropdown-item {!headers ? `text-center` : `pl-20 pr-10`} py-5 not-reactive pointer custom-menu-{id}'
                            class:custom-dropdown-item-selected={includes(value, option)}
                            class:custom-dropdown-item-alt-selected={includes(altValue, option)}
                            class:custom-dropdown-item-active={activeIndex === optIdx}
                            on:mouseenter={() => { activeIndex = optIdx }}
                            on:mousedown|preventDefault
                            use:click={() => selectOption(option, false)}
                            on:contextmenu={(event) => {
                                event.preventDefault()
                                if (altValue !== null) selectOption(option, true)
                            }}
                        >
                            <span class='not-reactive'>{getOptionDisplay(option)}</span>
                        </div>
                    {/each}
                {/each}
            {/if}
        </div>
    {/if}
</div>

<style>
    .mh-300 {
        max-height: 30rem;
    }
    .fix-border {
        border-radius: 0 !important;
    }
    input::placeholder {
        color: var(--white-color-dim);
        opacity: 1;
    }
    input.has-selection::placeholder {
        color: var(--dm-text-color);
    }
    input:focus-visible {
        outline: 2px solid var(--tertiary-color);
        outline-offset: 1px;
    }
    .custom-dropdown-menu {
        top: 100%;
        left: 0;
        max-width: 100%;
        border-radius: 1rem;
        border: 0.1rem solid var(--border-color-sp);
        box-shadow: 0 0.25rem 0.75rem hsla(var(--black-color-hsl), 0.25);
        z-index: 45;
    }
    .custom-dropdown-menu.flip-up {
        top: auto;
        bottom: 100%;
        margin-bottom: 0.4rem;
    }
    .custom-dropdown-item {
        min-height: 3.2rem;
        display: flex;
        align-items: center;
    }
    .custom-dropdown-item:not(.pl-20) {
        justify-content: center;
    }
    @media (hover: hover) and (pointer: fine) {
      .custom-dropdown-item:hover {
        background-color: var(--tertiary-color-very-light);
        color: var(--black-color);
      }
    }
    .custom-dropdown-item-active {
        background-color: var(--tertiary-color-very-light);
        color: var(--black-color);
    }
    .custom-dropdown-item-selected {
        background-color: var(--tertiary-color);
        color: var(--black-color);
    }
    .custom-dropdown-item-alt-selected {
        background-color: var(--danger-color-very-dim);
        color: var(--highlight-color);
    }
</style>
