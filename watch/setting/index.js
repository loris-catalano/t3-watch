import { connectConfig, connectSetting } from '../shared/connect-config.js'

AppSettingsPage({
  build({ settingsStorage }) {
    const config = connectConfig(settingsStorage.getItem(connectSetting))
    if (config && Date.now() < config.expiresAt) {
      return Button({ label: 'Scollega T3 Connect', onClick: () => settingsStorage.removeItem(connectSetting) })
    }
    return TextInput({
      label: 'Collega T3 Connect',
      placeholder: 'Incolla il collegamento generato sul Mac',
      onChange(value) {
        if (connectConfig(value)) settingsStorage.setItem(connectSetting, value.trim())
      }
    })
  }
})
