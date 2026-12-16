export type SharedPlaygroundState = {
  code: string
  mode?: 'code' | 'visual'
  tab?: 'app' | 'contrast' | 'outputs'
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''

  for (const b of bytes) {
    binary += String.fromCharCode(b)
  }

  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll(/=+$/g, '')
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded =
    b64url.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (b64url.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes
}

async function compressBytes(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  void writer.write(input as BufferSource)
  void writer.close()

  return new Uint8Array(await new Response(stream.readable).arrayBuffer())
}

async function decompressBytes(input: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  void writer.write(input as BufferSource)
  void writer.close()

  return new Uint8Array(await new Response(stream.readable).arrayBuffer())
}

/** Encodes playground state into a `#code=...` URL hash using browser-native deflate-raw + base64url. */
export async function encodeShareHash(state: SharedPlaygroundState): Promise<string> {
  const payload = JSON.stringify(state)
  const rawBytes = new TextEncoder().encode(payload)

  if (typeof CompressionStream === 'function') {
    const compressed = await compressBytes(rawBytes)

    return `#code=z.${bytesToBase64Url(compressed)}`
  }

  return `#code=u.${bytesToBase64Url(rawBytes)}`
}

/** Decodes a `#code=...` URL hash back into playground state, returning `null` if absent or invalid. */
export async function decodeShareHash(hash: string): Promise<SharedPlaygroundState | null> {
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash
  const params = new URLSearchParams(trimmed)
  const encoded = params.get('code')

  if (!encoded) {
    return null
  }

  try {
    let bytes: Uint8Array

    if (encoded.startsWith('z.') && typeof DecompressionStream === 'function') {
      bytes = await decompressBytes(base64UrlToBytes(encoded.slice(2)))
    } else if (encoded.startsWith('u.')) {
      bytes = base64UrlToBytes(encoded.slice(2))
    } else {
      bytes = base64UrlToBytes(encoded)
    }

    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<SharedPlaygroundState>

    if (typeof parsed.code !== 'string') {
      return null
    }

    return {
      code: parsed.code,
      mode: parsed.mode === 'visual' ? 'visual' : parsed.mode === 'code' ? 'code' : undefined,
      tab:
        parsed.tab === 'contrast' || parsed.tab === 'outputs' || parsed.tab === 'app'
          ? parsed.tab
          : undefined,
    }
  } catch {
    return null
  }
}
