# T3 Watch

Su Amazfit Active 2 rotondo puoi dettare o scrivere, correggere la bozza, premere **Invia** e sfogliare la risposta. Il POCO usa il servizio integrato in Zepp. Sul Mac un processo locale inoltra i messaggi a una sola chat T3 Code, con gli stessi permessi e lo stesso agente della chat.

## 1. Installa sul polso

Sul Mac le dipendenze sono già installate. Metti Mac e POCO sulla stessa rete Wi-Fi, associa l'orologio a Zepp e aggiorna il firmware. Serve API Zepp OS 4.0 o superiore.

1. In Zepp apri **Profilo → Impostazioni → Informazioni** e tocca sette volte il logo Zepp. Cerca **Modalità sviluppatore** nella scheda dell'orologio.
2. Sul Mac apri Terminale ed esegui

   ```sh
   cd ~/Progetti/t3-watch
   npm run installa
   ```

3. Se compare la scelta della rete, seleziona il numero di **en0** se è la rete Wi-Fi condivisa. Il comando compila in modalità preview e controlla i manifest di orologio e telefono prima di mostrare il QR, valido dieci minuti.
4. Usa **Scansiona → Mini Program** nella modalità sviluppatore di Zepp e inquadra il nuovo QR. Attendi l'installazione di T3 Watch, poi premi **Ctrl+C** nel terminale. Per rigenerare il QR ripeti il comando.

Se compare “Only preview packages are supported”, chiudi il vecchio server con Ctrl+C e rigenera il QR. Il comando `npm run produzione` crea un archivio per la distribuzione, incompatibile con lo scanner. Se il problema persiste, prova la preview ufficiale con `npm run zeus`. Zeus può richiedere l'accesso a Zepp nel browser. Per la versione NFC puoi usare `cd watch && ../node_modules/.bin/zeus preview --local -t "Amazfit Active 2 NFC (Round)"` dalla radice del progetto. Entrambe le varianti sono nel pacchetto locale.

## 2. Collega il POCO

Avvia un solo comando dalla cartella del progetto. Per provare senza dare comandi a un agente scegli la prima riga.

| Comando | Uso |
| --- | --- |
| `npm run demo` | Eco locale del testo, sullo stesso Wi-Fi |
| `npm start` | Chat T3 reale, sullo stesso Wi-Fi |
| `npm run remoto` | Chat T3 reale, anche su rete mobile, con Quick Tunnel temporaneo |
| `npm run remoto -- --demo` | Prova del tunnel con eco del testo |

1. Per una chat reale apri T3 sul Mac, scegli una conversazione libera e copia **Copy → Thread link**. Incolla il link nel terminale quando richiesto. Funziona anche l'ID. Verifica il titolo.
2. Tieni il POCO sul Wi-Fi del Mac durante l'abbinamento. Sul polso apri **T3 Watch → Collega Mac**. Se hai già collegato la sessione usa **Apri chat**. Con **Prova voce** puoi verificare la dettatura senza mandare nulla al Mac.
3. Scrivi nel Terminale del Mac le otto cifre mostrate dal tuo orologio, premi Invio e tocca **Verifica** sul polso entro due minuti. In modalità remota puoi ora passare alla rete mobile.
4. Prova **Detta** con “Rispondi solo con ciao, senza usare strumenti”. Controlla la bozza e premi **Invia**. Se la dettatura di sistema non è disponibile o non riconosce l'italiano, usa **Scrivi**. Con **Modifica** puoi correggere prima di inviare.

Lascia il Mac sveglio, T3 in esecuzione e il terminale aperto. Zepp deve poter usare Bluetooth e restare attivo sul POCO. Se si disconnette a schermo spento controlla le limitazioni della batteria per Zepp. La mini app aggiorna la risposta ogni 3,5 secondi mentre è aperta. Puoi chiuderla e riaprirla per leggere l'ultima risposta finché il ponte resta attivo. Non invia notifiche in background.

## Limiti e controllo

- Il ponte accetta prompt di massimo 1.000 unità UTF-16. Mostra fino a 3.500 caratteri della risposta. Il testo completo resta in T3. Se la chat è occupata, attendi prima di inviare. Per le autorizzazioni usa T3 sul POCO o sul Mac, poi premi **Aggiorna** sul polso.
- La dettatura è gestita dal sistema Zepp. Il ponte riceve testo. Evita segreti nei prompt. Il destinatario è la chat scelta all'avvio, anche se cambi finestra sul Mac.
- Il codice è valido per la sessione corrente. Ripeti l'abbinamento dopo aver riavviato il ponte. Conferma solo le cifre che leggi sul tuo orologio. Il Mac usa la porta 47864 sulla rete locale per l'abbinamento e il POCO salva la configurazione in Zepp. **Ctrl+C** ferma il ponte. Un lavoro già consegnato a T3 può continuare.
- La modalità remota avvia una seconda istanza di cloudflared sulla porta locale 47863. Crea un indirizzo pubblico temporaneo. Le richieste e le risposte fra Zepp e il ponte usano XSalsa20-Poly1305 anche sul Wi-Fi. Il ponte controlla l'orario e scarta le repliche. Tieni data e ora automatiche su entrambi i dispositivi. I Quick Tunnel sono per prove, senza garanzia di continuità. Il ponte non cambia la configurazione di T3 Connect.
- Se la rete cade dopo **Invia**, premi **Aggiorna** e verifica la chat prima di ripetere il prompt. Se manca il collegamento locale prova la modalità remota demo. Se non appare il QR remoto controlla che cloudflared sia disponibile nella cartella degli strumenti di T3 o nel PATH.

## Se il collegamento non riesce

La versione 1.2.1 corregge il riavvio dell'orologio dopo **Collega Mac**, causato dal modulo crittografico di Zepp OS. L'app apre subito il menu e chiede all'orologio di tenere acceso lo schermo per 60 secondi. Il primo passaggio verifica il Bluetooth e il servizio di Zepp sul POCO. Se si ferma su **1 / 2 Zepp**, tieni Zepp in primo piano e verifica la connessione dell'orologio. Se si ferma su **2 / 2 Mac**, il telefono ha risposto. Verifica Wi-Fi e ponte sul Mac. Puoi usare **Menu** per tornare indietro.

L'indirizzo Wi-Fi del Mac viene incluso nella preview al momento della compilazione. Se cambia, rigenera la preview con `npm run installa`. Per usare un'altra interfaccia imposta `WATCH_INTERFACE` al posto di en0 durante la compilazione. Se l'app si chiude durante l'abbinamento, riaprila e tocca di nuovo **Collega Mac**. Ritrovi lo stesso codice. Dopo aver reinstallato l'app riavvia il ponte. Come alternativa, `WATCH_MANUAL=1 npm run demo` mostra il QR privato da cui copiare il testo completo nel campo manuale delle impostazioni di T3 Watch in Zepp. Non condividere il codice e non usarlo per una ricerca web.

## Verifica tecnica

Su macOS con Node 24.2 o successivo, npm e la CLI t3 nel PATH, esegui `npm ci` per ricreare le dipendenze e `npm test` per compilare e provare il pacchetto. Il test esegue il servizio Zepp compilato in un ambiente simulato e verifica l'archivio, i messaggi cifrati, il recupero dopo approvazione e i controlli del quadrante. La CLI T3 è stata provata in lettura. Restano da verificare su hardware il riconoscimento vocale, la tastiera, l'installazione, il Bluetooth e il ciclo completo con T3 e il tunnel reale.

La [tastiera di sistema Zepp](https://docs.zepp.com/docs/reference/device-app-api/newAPI/ui/widget/SYSTEM_KEYBOARD/) espone voce e caratteri. L'[elenco dispositivi](https://docs.zepp.com/docs/reference/related-resources/device-list/) identifica le varianti da 466 px. Zepp documenta la [modalità sviluppatore](https://docs.zepp.com/docs/guides/tools/zepp-app/) e le [richieste HTTP del servizio sul telefono](https://docs.zepp.com/docs/reference/side-service-api/fetch/). T3 documenta la [copia del link della chat](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md). Cloudflare descrive [durata e limiti dei Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).
