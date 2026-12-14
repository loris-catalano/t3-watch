import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { paginate } from '../watch/page/pages.js'
import { simulatedWatch } from './simulated.js'

test('nuova chat, voce di sistema, modifica, risposta e seguito su quadrante 466', async () => {
  // Il Mac non sa trascrivere: Detta apre la tastiera vocale di sistema.
  const watch = simulatedWatch({ mac: false })
  // encryptKey blocca il firmware di Active 2 e riavvia l'orologio; TransferFile anche.
  for (const name of ['index', 'recorder', 'ear']) {
    assert.doesNotMatch(readFileSync(new URL('../watch/page/' + name + '.js', import.meta.url), 'utf8'), /@zos\/(crypto|ble\/TransferFile)/)
  }
  watch.page.build()
  watch.verifyRound()
  assert.equal(watch.requests.length, 0)
  watch.click('Nuova chat')
  watch.verifyRound()
  await setImmediate()
  watch.verifyRound()
  watch.click('>')
  watch.verifyRound()
  watch.click('<')
  watch.click('negozio')
  watch.verifyRound()
  watch.click('Detta')
  assert.equal(watch.keyboard().inputType, 4)
  watch.keyboard().onComplete(null, { data: 'prova' })
  watch.verifyRound()
  watch.click('Modifica')
  assert.equal(watch.keyboard().text, 'prova')
  watch.keyboard().onComplete(null, { data: 'modificato' })
  watch.click('Invia')
  await setImmediate()
  assert.equal(JSON.stringify(watch.requests[1]), JSON.stringify({ method: 'ask', ticket: 'uno', text: 'modificato', project: 'p1' }))
  watch.verifyRound()
  watch.tick()
  assert.ok(watch.texts().includes('T3 sta lavorando…'))
  assert.equal(JSON.stringify(watch.requests[2]), JSON.stringify({ method: 'show', chat: 'nuova' }))
  await setImmediate()
  watch.verifyRound()
  watch.click('>')
  watch.verifyRound()
  // Il seguito va nella stessa chat, senza progetto.
  watch.click('Rispondi')
  watch.verifyRound()
  watch.click('Scrivi')
  assert.equal(watch.keyboard().inputType, 2)
  watch.keyboard().onComplete(null, { data: 'continua' })
  watch.click('Invia')
  assert.equal(watch.requests.at(-1).ticket, 'due')
  assert.equal(watch.requests.at(-1).project, undefined)
  assert.equal(watch.requests.at(-1).chat, 'nuova')
  watch.page.onDestroy()
})

test('elenco chat: mostra altre, apri, rispondi lì e torna allo stesso punto', async () => {
  const watch = simulatedWatch()
  const titles = () => watch.list().data_array.map(row => row.title)
  watch.page.build()
  watch.click('Chat')
  await setImmediate()
  watch.verifyRound()
  assert.equal(titles().length, 14)
  assert.deepEqual([titles()[1], ...titles().slice(-2)], ['Menu', 'Mostra altre', 'Menu'])
  // Il titolo lungo occupa due righe separate, perché l'elenco non va a capo.
  const long = watch.list().data_array.filter(row => row.more)
  assert.ok(long.length > 5 && long.some(row => row.more.endsWith('…')))
  assert.ok(watch.list().data_array.every(row => row.title.length <= 24 && row.more.length <= 24))
  // L'elenco resta lo stesso oggetto, quindi non perde la posizione.
  const before = watch.list()
  watch.tap('Mostra altre')
  assert.ok(titles().includes('Un attimo…'))
  await setImmediate()
  assert.equal(watch.list(), before)
  assert.equal(before.on_page, 1)
  assert.deepEqual([...watch.requests.at(-1).after], ['ora', 'c9'])
  assert.equal(titles().length, 23)
  assert.ok(!titles().includes('Mostra altre') && !titles().includes('Un attimo…'))
  watch.verifyRound()
  // Solo ora si legge una chat, e tutto il resto riguarda quella.
  assert.ok(watch.requests.every(r => r.method === 'chats'))
  watch.tap('10')
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'show', chat: 'c10' }))
  await setImmediate()
  watch.verifyRound()
  watch.click('Rispondi')
  watch.verifyRound()
  watch.click('Scrivi')
  watch.keyboard().onComplete(null, { data: 'continua' })
  watch.click('Invia')
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'ask', ticket: 'due', text: 'continua', chat: 'c10' }))
  await setImmediate()
  watch.verifyRound()
  watch.tick()
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'show', chat: 'c10' }))
  await setImmediate()
  const count = watch.requests.length
  watch.click('Chat')
  assert.equal(watch.requests.length, count)
  // Lo stesso elenco, solo nascosto nel frattempo: la posizione la tiene il firmware.
  assert.equal(watch.list(), before)
  assert.ok(!watch.texts().includes('Rispondi'))
  assert.equal(titles().length, 23)
  watch.tap('Menu')
  assert.ok(watch.texts().includes('Nuova chat'))
  assert.equal(watch.list(), undefined)
  watch.page.onDestroy()
})

test('anche codice, righe e caratteri Unicode si ricompongono senza perdite', () => {
  const text = 'Test 👋\n è OK  ' + 'x'.repeat(1200) + '😃'.repeat(123)
  for (const limit of [1, 21, 100, 177]) {
    const pages = paginate(text, chunk => chunk.length <= limit)
    assert.equal(pages.join(''), text)
    assert.ok(pages.every(p => p.isWellFormed()))
  }
})

test('errori: si può riprovare o tornare al menu, e una risposta tardiva non disturba', async () => {
  const watch = simulatedWatch()
  let resolve
  watch.page.request = () => new Promise(ok => { resolve = ok })
  watch.page.build()
  assert.equal(watch.page.bright, 60000)
  watch.click('Nuova chat')
  watch.tick()
  assert.ok(watch.texts().some(text => text.includes('Apri Zepp')))
  watch.verifyRound()
  watch.click('Riprova')
  watch.click('Menu')
  resolve({ state: 'menu', projects: [], ticket: 'x' })
  await setImmediate()
  assert.ok(watch.texts().includes('Chat'))
  for (const answer of [{ state: 'chats', chats: [] }, { state: 'waiting', chat: 'x', title: 'x', text: 'Rispondi da T3' }, { error: 'Mac non raggiungibile.' }]) {
    watch.click('Chat')
    resolve(answer)
    await setImmediate()
    watch.verifyRound()
    watch.page.startScreen()
  }
  watch.page.onDestroy()
})
