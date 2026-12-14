AppSettingsPage({
  build({ settingsStorage }) {
    return View({ style: { padding: '20px' } }, [
      Text({ style: { fontSize: '22px', fontWeight: 'bold' } }, 'T3 Watch'),
      Text({}, 'Per collegarti, apri T3 Watch sul polso e tocca Collega Mac. Inserisci il numero nel Terminale del Mac.'),
      Text({}, settingsStorage.getItem('mac') ? 'Configurazione salvata.' : 'In attesa di collegamento.'),
      View({ style: { background: '#19604c', padding: '15px', marginTop: '24px', borderRadius: '12px', color: '#ffffff' } }, [
        TextInput({
          label: 'Tocca qui per il codice manuale',
          labelStyle: { color: '#ffffff', fontSize: '16px' },
          onChange: value => settingsStorage.setItem('mac', value.trim())
        })
      ])
    ])
  }
})
