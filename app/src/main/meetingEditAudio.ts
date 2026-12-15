import { createReadStream, lstatSync, readdirSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { wavHeader } from './asr/cleanMic'
import { wavBytes } from './asr/transcribe'
import type { MeetingEditError } from '../shared/meetingEdits'

export class EditFailure extends Error {
  constructor(readonly code: MeetingEditError) { super(code) }
}

export type Decode = (file: string) => AsyncIterable<Float32Array>
type Track = 'me' | 'them' | 'me-clean'
type File = { path: string; size: number; modified: number; ino: number }
type Tracks = Partial<Record<Track, File>>

/** Snapshot only regular, finished tracks. Never guess which of two versions to keep. */
export function inspectAudio(dir: string): Tracks {
  const tracks: Tracks = {}
  let folder
  try { folder = lstatSync(dir, { throwIfNoEntry: false }) } catch { throw new EditFailure('audio') }
  if (!folder) return tracks
  if (!folder.isDirectory()) throw new EditFailure('audio')
  for (const name of readdirSync(dir).sort()) {
    if (/^part\.\d+\.json$|^(me|them)\.\d+\.|^(me|them)(-clean)?\..*\.(part|tmp|joined)$/.test(name)) throw new EditFailure('audio')
    const match = /^(me|them|me-clean)\.(wav|m4a|ogg)$/.exec(name)
    if (!match && /^(me|them)(-clean)?\./i.test(name)) throw new EditFailure('audio')
    if (!match) continue
    const track = match[1] as Track, path = join(dir, name), stat = lstatSync(path)
    if (tracks[track] || !stat.isFile() || !stat.size) throw new EditFailure('audio')
    tracks[track] = { path, size: stat.size, modified: stat.mtimeMs, ino: stat.ino }
  }
  if (tracks['me-clean'] && !tracks.me) throw new EditFailure('audio')
  return tracks
}

/** Preserve uploaded PCM bit-for-bit. The recorder's helper decodes native tracks in chunks. */
async function* pcm(file: File, decode: Decode): AsyncGenerator<Buffer> {
  if (file.path.endsWith('.wav')) {
    if (file.size <= 44 || file.size % 2 !== 0 || file.size > 0xffffffff) throw new EditFailure('audio')
    let header = true, read = 0
    for await (const chunk of createReadStream(file.path) as AsyncIterable<Buffer>) {
      read += chunk.length
      if (header && !chunk.subarray(0, 44).equals(wavHeader((file.size - 44) / 2))) throw new EditFailure('audio')
      yield header ? chunk.subarray(44) : chunk
      header = false
    }
    if (read !== file.size) throw new EditFailure('audio')
    return
  }
  for await (const samples of decode(file.path)) {
    if (samples.some(x => !Number.isFinite(x))) throw new EditFailure('audio')
    yield wavBytes(samples).subarray(44)
  }
}

async function write(file: FileHandle, data: Buffer, position: number) {
  let offset = 0
  while (offset < data.length) {
    const { bytesWritten } = await file.write(data, offset, data.length - offset, position + offset)
    if (!bytesWritten) throw new EditFailure('failed')
    offset += bytesWritten
  }
}

const BYTES_PER_MS = 32 // 16 kHz, mono, signed 16-bit PCM
const MAX_BYTES = 24 * 3600_000 * BYTES_PER_MS // same limit as audio imports

/** At most two inputs and two outputs. Each input is decoded once, regardless of cut time or track length. */
export async function renderAudio(
  inputs: { tracks: Tracks; durationMs: number }[], dirs: string[], cutMs: number | undefined, decode: Decode,
): Promise<number[]> {
  const cut = cutMs == null ? Infinity : cutMs * BYTES_PER_MS
  const tracks = (['me', 'them', 'me-clean'] as const).filter(track => inputs.some(input => input.tracks[track]))
  const outputs: Partial<Record<Track, FileHandle>>[] = dirs.map(() => ({}))
  const durations: number[] = []
  let offset = 0
  try {
    for (const [i, dir] of dirs.entries()) {
      for (const track of tracks) outputs[i][track] = await open(join(dir, track + '.wav'), 'wx', 0o600)
    }
    for (const input of inputs) {
      let longest = 0
      for (const track of tracks) {
        const source = input.tracks[track]
        if (!source) continue
        // The player prefers the clean mic. Where only the original mic exists, put it on both.
        const targets: Track[] = track === 'me' && !input.tracks['me-clean'] && outputs[0]['me-clean'] ? ['me', 'me-clean'] : [track]
        let end = offset
        for await (const chunk of pcm(source, decode)) {
          if (end + chunk.length > MAX_BYTES) throw new EditFailure('too-long')
          const first = Math.max(0, Math.min(chunk.length, cut - end))
          for (const name of targets) {
            if (first) await write(outputs[0][name]!, chunk.subarray(0, first), 44 + end)
            if (first < chunk.length) await write(outputs[1][name]!, chunk.subarray(first), 44 + Math.max(0, end - cut))
          }
          end += chunk.length
        }
        if (end === offset) throw new EditFailure('audio')
        longest = Math.max(longest, end - offset)
      }
      if (cut >= longest && cut !== Infinity) throw new EditFailure('time')
      const length = Math.max(longest, 2 * Math.ceil(input.durationMs * 16))
      offset += length
      if (offset > MAX_BYTES) throw new EditFailure('too-long')
      durations.push(length / BYTES_PER_MS)
    }
    // Extending the shorter track fills the gap with silence, preserving the other side's timestamps.
    for (const [i, output] of outputs.entries()) {
      const length = i === 0 ? Math.min(cut, offset) : offset - cut
      for (const file of Object.values(output)) {
        await file.truncate(44 + length)
        await write(file, wavHeader(length / 2), 0)
        await file.sync()
      }
    }
    return durations
  } catch (error) {
    if (error instanceof EditFailure) throw error
    throw new EditFailure('audio')
  } finally {
    await Promise.all(outputs.flatMap(output => Object.values(output).map(file => file.close())))
  }
}
