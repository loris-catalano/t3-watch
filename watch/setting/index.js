import { connectConfig, connectSetting } from '../shared/connect-config.js'

AppSettingsPage({
  build({ settingsStorage }) {
    const config = connectConfig(settingsStorage.getItem(connectSetting))
    if (config && Date.now() < config.expiresAt) {
      return Button({ label: 'Unlink T3 Connect', onClick: () => settingsStorage.removeItem(connectSetting) })
    }
    return TextInput({
      label: 'Link T3 Connect',
      placeholder: 'Paste the link generated on the Mac',
      onChange(value) {
        if (connectConfig(value)) settingsStorage.setItem(connectSetting, value.trim())
      }
    })
  }
})
