import { networkInterfaces } from 'node:os'

function addresses() {
  const choices = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const { address, family } of list) {
      if (family !== 'IPv4') continue
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address)) {
        choices.push({ name, address })
      }
    }
  }
  return choices
}

export async function chooseHost(rl) {
  const choices = addresses()
  if (!choices.length) throw new Error('Connetti il Mac alla rete privata del telefono.')
  let index = 0
  if (choices.length > 1) {
    choices.forEach(({ name, address }, i) => console.log(i + 1, name, address))
    index = Number(await rl.question('Numero della rete condivisa con il telefono > ')) - 1
  }
  const host = choices[index]?.address
  if (!host) throw new Error('Selezione non valida.')
  return host
}
