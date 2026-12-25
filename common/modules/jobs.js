import { IPC } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'

export const activeRepairs = writable([])
export const queuedRepairs = writable([])
export const repairErrors = writable({})
export const repairCacheSize = writable(0)

const supportsRepairs = () => !SUPPORTS.isAndroid && typeof window !== 'undefined' && Boolean(window.electron) && Boolean(IPC?.invoke)

let listenerAttached = false

function categorizeRepairs(repairs) {
  const active = []
  const queued = []
  const errors = {}

  for (const repair of repairs) {
    if (!repair?.id) continue
    if (repair.status === 'error') {
      errors[repair.id] = {
        error: repair.error || 'Unknown error',
        timestamp: Date.now()
      }
    } else if (repair.status === 'queued') {
      queued.push(repair)
    } else if (repair.status !== 'complete') {
      active.push(repair)
    }
  }

  activeRepairs.value = active
  queuedRepairs.value = queued
  repairErrors.value = errors
}

function handleRepairProgress(repairs) {
  if (Array.isArray(repairs)) categorizeRepairs(repairs)
}

export async function initializeJobsStore() {
  if (!supportsRepairs()) return
  try {
    if (!listenerAttached && IPC?.on) {
      IPC.on('repair-progress', handleRepairProgress)
      listenerAttached = true
    }
    const [initialRepairs, size] = await Promise.all([
      IPC.invoke('get-active-repairs'),
      IPC.invoke('get-repair-cache-size')
    ])
    if (Array.isArray(initialRepairs)) categorizeRepairs(initialRepairs)
    repairCacheSize.value = size || 0
  } catch (error) {
    console.error('[JobsStore] Failed to initialize:', error)
    toast.error('Failed to load repair jobs', { description: error?.message })
  }
}

export function stopJobsStore() {
  if (!listenerAttached) return
  IPC?.off?.('repair-progress')
  listenerAttached = false
}

export async function refreshRepairCacheSize() {
  if (!supportsRepairs()) return 0
  try {
    const size = await IPC.invoke('get-repair-cache-size')
    repairCacheSize.value = size || 0
    return repairCacheSize.value
  } catch (error) {
    console.error('[JobsStore] Failed to fetch cache size:', error)
    return 0
  }
}

export async function clearRepairCache() {
  if (!supportsRepairs()) return { success: false, error: 'Not supported on this platform' }
  try {
    const response = await IPC.invoke('clear-repair-cache')
    if (response?.success) {
      await refreshRepairCacheSize()
      return { success: true, count: response.clearedCount || 0 }
    }
    return { success: false, error: response?.error || 'Unknown error' }
  } catch (error) {
    console.error('[JobsStore] Failed to clear cache:', error)
    return { success: false, error: error?.message }
  }
}

export async function cancelRepair(hash) {
  if (!supportsRepairs()) return { success: false, error: 'Not supported on this platform' }
  try {
    const response = await IPC.invoke('cancel-repair', hash)
    if (response?.success) {
      activeRepairs.value = activeRepairs.value.filter(r => r.id !== hash)
      queuedRepairs.value = queuedRepairs.value.filter(r => r.id !== hash)
      return { success: true }
    }
    return { success: false, error: response?.error || 'Unknown error' }
  } catch (error) {
    console.error('[JobsStore] Failed to cancel repair:', error)
    return { success: false, error: error?.message }
  }
}
