AppSettingsPage({
  build({ settingsStorage }) {
    return View({ style: { padding: '20px' } }, [
      Text({ style: { fontSize: '22px', fontWeight: 'bold' } }, 'T3 Watch'),
      Text({}, 'Scansiona il QR di collegamento con la fotocamera e incolla qui il testo completo. Tienilo privato.'),
      TextInput({
        label: 'Codice del Mac',
        placeholder: 'T3W1 …',
        value: '',
        onChange: value => settingsStorage.setItem('mac', value.trim())
      }),
      Text({}, settingsStorage.getItem('mac') ? 'Codice salvato. Riapri T3 Watch.' : 'In attesa del codice.')
    ])
  }
})
