import { constants, promises as fs } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

// Bound outstanding filesystem requests even for flat directories with thousands of files.
export async function scanLibraryFiles({ path, recursive = true, extensions }) {
  const results = []
  if (!path) return results
  const allowed = extensions && new Set(extensions)
  const directories = [path]
  while (directories.length) {
    const directory = directories.pop()
    const entries = await fs.readdir(directory, { withFileTypes: true })
    const files = []
    for (const entry of entries) {
      if (entry.name === '.froyo' || entry.name.startsWith('._')) continue
      const fullPath = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (recursive) directories.push(fullPath)
        else results.push({ path: fullPath, name: entry.name, type: 'directory' })
      } else if (entry.isFile() && (!allowed || allowed.has(extname(entry.name).slice(1).toLowerCase()))) {
        files.push({ path: fullPath, name: entry.name, type: 'file' })
      }
    }
    for (let offset = 0; offset < files.length; offset += 16) {
      const batch = files.slice(offset, offset + 16)
      await Promise.all(batch.map(async file => {
        const stat = await fs.stat(file.path)
        file.size = stat.size
        file.mtime = stat.mtimeMs
      }))
      results.push(...batch)
    }
  }
  return results
}

export async function missingLibraryFiles(paths) {
  const missing = []
  for (let offset = 0; offset < paths.length; offset += 16) {
    await Promise.all(paths.slice(offset, offset + 16).map(async path => {
      try {
        await fs.access(path)
      } catch (error) {
        if (error.code === 'ENOENT') missing.push(path)
      }
    }))
  }
  return missing
}

const infoHashRx = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i

async function hasZeroRegion(path, size, samples) {
  const handle = await fs.open(path, 'r')
  try {
    const buffer = Buffer.alloc(64 * 1024)
    for (let index = 0; index < samples; index++) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, Math.floor(size * index / samples))
      if (bytesRead && buffer.subarray(0, bytesRead).every(byte => byte === 0)) return true
    }
    return false
  } finally {
    await handle.close()
  }
}

// A torrent folder whose client record is gone can only be imported once
// every file is fully written. A missing piece leaves a sparse hole (APFS,
// ext4) or a zero-filled region (preallocated or NTFS files).
export async function verifyOrphanDownload({ rootPath, infoHash, minAgeMs = 10 * 60_000, samples = 128 }) {
  if (!rootPath || !infoHashRx.test(infoHash || '')) return false
  const hash = infoHash.toLowerCase()
  const froyo = join(rootPath, '.froyo')
  // The client still owns a torrent while its metadata is cached. Rescan or
  // completion handles those with a real piece check.
  try {
    await fs.access(join(froyo, 'cache', hash))
    return false
  } catch {}
  const directories = [join(froyo, 'incoming', hash)]
  const now = Date.now()
  try {
    while (directories.length) {
      const directory = directories.pop()
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) directories.push(path)
        if (!entry.isFile()) continue
        const stat = await fs.stat(path)
        if (now - stat.mtimeMs < minAgeMs) return false
        if (stat.size < 1024 * 1024) continue
        if (stat.blocks > 0 && stat.blocks * 512 < stat.size - 128 * 1024) return false
        if (await hasZeroRegion(path, stat.size, samples)) return false
      }
    }
  } catch {
    return false
  }
  return true
}

// Never rename over another release (or a file the player may be reading).
async function placeFile(src, dest) {
  try {
    await fs.link(src, dest)
  } catch (error) {
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS'].includes(error.code)) throw error
    await fs.copyFile(src, dest, constants.COPYFILE_EXCL)
    const [source, copy] = await Promise.all([fs.stat(src), fs.stat(dest)])
    if (source.size !== copy.size) {
      await fs.unlink(dest)
      throw new Error(`Library copy verification failed for ${src}`)
    }
  }
  await fs.unlink(src)
}

export async function moveLibraryFile({ src, dest, rootPath }) {
  if (!src || !dest) throw new Error('library:move requires src and dest')
  let path = dest
  if (resolve(src) !== resolve(dest)) {
    await fs.mkdir(dirname(dest), { recursive: true })
    const ext = extname(dest)
    for (let suffix = 2; ; suffix++) {
      try {
        await placeFile(src, path)
        if (rootPath) await pruneSource(src, rootPath).catch(error =>
          console.warn('[Library] Could not prune source directory', error.message))
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        path = `${dest.slice(0, dest.length - ext.length)} (${suffix})${ext}`
      }
    }
  }
  const stat = await fs.stat(path)
  return { path, size: stat.size, mtime: stat.mtimeMs }
}

// Only remove directories that are still empty at the time of removal. Never
// recurse through a link or prune a library bucket, the inbox or its manual root.
async function pruneSource(src, rootPath) {
  const root = resolve(rootPath)
  const parts = relative(root, dirname(resolve(src))).split(sep)
  if (parts[0] === '..' || isAbsolute(parts.join(sep))) return
  const protectedDepth = parts[0] === '.froyo'
    ? (parts[1] !== 'incoming' ? parts.length : parts[2] === 'manual' ? 3 : 2)
    : ['Movies', 'Shows', 'Anime', 'Dump'].includes(parts[0]) ? 1 : 0
  let dir = root
  for (const part of parts) {
    if (!part) return
    dir = join(dir, part)
    if (!(await fs.lstat(dir)).isDirectory()) return
  }
  for (let depth = parts.length; depth > protectedDepth; depth--) {
    if (!await removeEmpty(dir)) break
    dir = dirname(dir)
  }
}

async function removeEmpty(path) {
  try {
    await fs.rmdir(path)
    return true
  } catch (error) {
    if (['ENOTEMPTY', 'EEXIST', 'ENOENT', 'EBUSY'].includes(error.code)) return false
    throw error
  }
}

const releaseExtra = /^(?:\.DS_Store|Thumbs\.db|.+\.(?:torrent|nfo|txt|jpe?g|png|webp))$/i

// Nonempty folders are eligible only on explicit cleanup, and only via the
// operating system's Trash. Keep a release together if it has any other files.
export async function cleanDump(rootPath, trashItem) {
  const result = { empty: 0, trashed: 0, kept: 0 }
  if (!rootPath || !isAbsolute(rootPath)) return result
  const dump = join(rootPath, 'Dump')
  const stat = await fs.lstat(dump).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat?.isDirectory()) return result

  // Collect the largest eligible subtrees. Collections may contain an
  // extras-only sibling alongside a movie that still needs a manual match.
  const candidates = []
  async function inspect(directory) {
    const start = candidates.length
    let onlyExtras = true
    const entries = await fs.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        if (!await inspect(join(directory, entry.name))) onlyExtras = false
      } else if (!entry.isFile() || !releaseExtra.test(entry.name)) {
        onlyExtras = false
      }
    }
    if (!onlyExtras) return false
    if (await removeEmpty(directory)) result.empty++
    else if (trashItem) {
      candidates.length = start
      candidates.push(directory)
    }
    return true
  }

  async function stillEligible(directory) {
    if (!(await fs.lstat(directory)).isDirectory()) return false
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isFile() && releaseExtra.test(entry.name)) continue
      if (!entry.isDirectory() || entry.name.startsWith('.') || !await stillEligible(join(directory, entry.name))) return false
    }
    return true
  }

  for (const entry of await fs.readdir(dump, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (!await inspect(join(dump, entry.name))) result.kept++
  }
  for (const directory of candidates) {
    if (!await stillEligible(directory)) continue
    await trashItem(directory)
    result.trashed++
  }
  return result
}
