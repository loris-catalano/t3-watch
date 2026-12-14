import { xsalsa20poly1305 } from '@noble/ciphers/salsa.js'
import { bytesToHex, hexToBytes } from '@noble/ciphers/utils.js'

// Zepp non garantisce TextEncoder o Buffer. Usiamo JSON in UTF-16LE.
function encode(value) {
  const text = JSON.stringify(value)
  const data = new Uint8Array(text.length * 2)
  const view = new DataView(data.buffer)
  for (let i = 0; i < text.length; i++) view.setUint16(2 * i, text.charCodeAt(i), true)
  return data
}

function decode(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 2) {
    text += String.fromCharCode(bytes[i] + (bytes[i + 1] << 8))
  }
  return JSON.parse(text)
}

// Il primo byte separa richieste e risposte. La chiave cambia a ogni avvio.
// Un solo telefono per chiave, con contatore monotono persistito prima dell'invio.
function cipher(key, nonce, reply) {
  if (!/^[0-9a-f]{46}$/.test(nonce)) throw new Error('Nonce non valido')
  return xsalsa20poly1305(hexToBytes(key), hexToBytes((reply ? '01' : '00') + nonce))
}

export function seal(key, nonce, value, reply = false) {
  return bytesToHex(cipher(key, nonce, reply).encrypt(encode(value)))
}

export function open(key, nonce, data, reply = false) {
  return decode(cipher(key, nonce, reply).decrypt(hexToBytes(data)))
}
