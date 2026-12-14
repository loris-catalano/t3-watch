import nacl from './nacl.js'
import { bytesToHex, hexToBytes } from '@noble/ciphers/utils.js'

export function identity(seed) {
  const keys = nacl.box.keyPair.fromSecretKey(hexToBytes(seed))
  return { pub: bytesToHex(keys.publicKey), secret: keys.secretKey }
}

// MAC e telefono confrontano lo stesso numero, senza trasmetterlo in rete.
export function pairing(local, peer, isMac) {
  const remote = hexToBytes(peer)
  const raw = nacl.scalarMult(local.secret, remote)
  if (raw.every(n => n === 0)) throw new Error('Chiave non valida')
  const transcript = new Uint8Array(96)
  transcript.set(raw)
  transcript.set(hexToBytes(local.pub), isMac ? 32 : 64)
  transcript.set(remote, isMac ? 64 : 32)
  const hash = nacl.hash(transcript)
  const code = String(new DataView(hash.buffer, hash.byteOffset).getUint32(32) % 100000000).padStart(8, '0')
  return { code, key: bytesToHex(hash.slice(0, 32)) }
}
