# T3 Watch

Apri una chat di T3 Code dal polso con Amazfit Active 2 (rotondo): scegli il progetto, detta o scrivi, leggi la risposta e rispondi.

## Installazione con T3 Connect

Sul Mac, lascia attivo T3 Connect in **Condivisione e accesso**. Attiva Tailscale sul Mac e sul telefono nella stessa rete privata: serve per trasferire il pacchetto in sicurezza durante l'installazione. Per preparare l'app che userà il tunnel Cloudflare già aperto da T3 Code, esegui nella cartella del progetto:

```sh
npm run installa:connect
```

In Zepp apri **Modalità sviluppatore → Scansiona → Mini Program** e inquadra il QR. Se la modalità sviluppatore manca, in **Profilo → Impostazioni → Informazioni** tocca sette volte il logo Zepp. Quando l'app è sull'orologio premi Ctrl+C. Puoi poi disattivare Tailscale: T3 Connect usa il tunnel di T3 Code.

Sul Mac, avvia l'autorizzazione separata per Zepp:

```sh
npm run autorizza:connect
```

Il comando rileva il tunnel esistente e autorizza T3 Watch in modalità supervisionata tramite il codice monouso di T3 Code. Verifica l'accesso all'API e mette il collegamento negli appunti del Mac. Incollalo sul telefono in **Zepp → T3 Watch → Collega T3 Connect**. Tieni privato il collegamento. Alla scadenza, ripeti l'autorizzazione senza reinstallare l'app. Puoi revocarla da **Condivisione e accesso** in T3 Code.

Dopo l'installazione, l'orologio passa a Zepp via Bluetooth. Zepp chiama l'API MCP di T3 Code tramite il suo tunnel Cloudflare e può usare i dati mobili. Nella modalità T3 Connect, **Detta** apre la voce di sistema dell'orologio. Il Mac deve essere acceso, sveglio, connesso a Internet e con T3 aperto. Zepp deve restare attivo sul telefono.

## Installazione con il ponte locale

Serve il telefono Android con l'orologio collegato a Zepp. Attiva Tailscale sul Mac e sul telefono nella stessa rete privata: il trasferimento iniziale del pacchetto, che contiene la chiave del ponte, avviene attraverso la VPN. Per usare il ponte a casa, collega anche telefono e Mac alla stessa rete locale e lancia nella cartella del progetto:

```sh
npm run installa
```

Per installarlo e usarlo anche fuori casa, attiva Tailscale sul Mac e sul telefono nella stessa rete privata Tailscale, poi lancia sul Mac:

```sh
T3_WATCH_TAILSCALE=1 npm run installa
```

Questa build prova l'indirizzo privato Tailscale del Mac e, se presente al momento della build, anche il suo indirizzo di rete locale. Quando sei fuori casa puoi usare i dati mobili, con Tailscale attivo su entrambi i dispositivi. Con la prima build, dopo l'installazione puoi disattivare Tailscale e usare la rete locale.

In Zepp apri la modalità sviluppatore dell'orologio, **Scansiona → Mini Program**, e inquadra il QR. Se la modalità non c'è, in **Profilo → Impostazioni → Informazioni** tocca sette volte il logo Zepp. Quando l'app è sull'orologio premi Ctrl+C.

Non ci sono codici né abbinamenti: il comando mette indirizzo e chiave del Mac dentro l'app e attiva il ponte, che parte da solo a ogni accesso. Compila anche il trascrittore della dettatura: servono macOS 26 e gli strumenti Swift (`xcode-select --install`). Se mancano, l'app usa la voce di sistema dell'orologio.

## Uso

- **Nuova chat**: scegli il progetto (il più recente è in alto), poi **Detta** o **Scrivi**, controlla la bozza e tocca **Invia**. In T3 compare subito una chat nuova.
- **Provider**: il pulsante sopra **Detta** mostra chi risponderà, per esempio Claude o Codex, e con quale modello. Toccalo per cambiarlo: l'elenco contiene i provider attivi in T3, compresi i profili aggiunti da te. La scelta resta dopo l'invio, anche per le chat successive; finché non ne fai una, vale l'ultimo provider usato in T3. Il modello è l'ultimo che hai usato in T3 con quel provider, altrimenti il suo predefinito. Con un solo provider il pulsante non c'è, e in una chat già aperta il provider non si cambia.
- **Detta**: il microfono parte subito. Quando l'orologio vibra e mostra **Ti ascolto**, parla: si ferma da solo dopo 2 secondi di silenzio, con un avviso un secondo prima, oppure quando tocchi lo schermo. Al massimo 60 secondi. Se compare **Tocca quando hai finito**, o se vicino a te parlano forte, la pausa può non essere riconosciuta e serve il tocco.
- Il testo diventa sempre una bozza: **+ Detta** aggiunge altre parole, **Modifica** apre la tastiera, e parte solo con **Invia**. **Annulla** scarta tutto.
- **Chat**: le ultime 10 chat di T3, dalla più recente, anche quelle nate sul Mac o importate. In fondo **Mostra altre** ne aggiunge 10. Tocca una chat per leggere l'ultima risposta.
- **Rispondi**: continua la chat aperta. Con **Chat** torni all'elenco nello stesso punto.

## Limiti

- Il Mac deve essere acceso, sveglio e con T3 aperto. Zepp deve restare attivo sul telefono, vicino all'orologio per il Bluetooth. Fuori casa, Zepp raggiunge il Mac via T3 Connect o, per la build del ponte, via Tailscale.
- Con T3 Connect valgono i permessi approvati per T3 Watch. Con il ponte, le chat nascono con accesso completo come impostazione predefinita della CLI di T3. Se l'agente chiede una conferma, rispondi da T3.
- Prompt fino a 3000 caratteri, risposte fino a 3500. Il resto si legge in T3. Nessuna notifica in background.
- La dettatura automatica usa la lingua del Mac. Per un'altra: `T3_WATCH_LANG=en-US npm run attiva`. La prima volta macOS può scaricare il modello vocale.
- Tra due dettature passano almeno 2 secondi: più vicine, su un altro modello Amazfit, potevano bloccare il microfono fino al riavvio.

## Se non va

| Messaggio | Cosa fare |
| --- | --- |
| Mac non raggiungibile | Controlla che il Mac sia sveglio. Fuori casa, controlla che Tailscale sia connesso su entrambi. Se hai ancora la build locale, reinstalla con `T3_WATCH_TAILSCALE=1 npm run installa`. |
| T3 Connect non risponde | Controlla che il Mac sia sveglio e che T3 Connect sia attivo in T3 Code. |
| Autorizzazione T3 scaduta o revocata | Ripeti `npm run autorizza:connect` e incolla in Zepp il nuovo collegamento. |
| T3 non risponde, Invio non riuscito | Apri T3 sul Mac e tocca **Riprova**. |
| App da aggiornare | L'app sull'orologio è più vecchia del ponte: ripeti `npm run installa`. |
| Il microfono non parte | Tocca **Riprova**. Se succede ancora, riavvia l'orologio. Intanto usa **Voce di sistema** o **Scrivi**. |
| Microfono non disponibile | Chiudi e riapri l'app. Nel registro, `errore=` dice quale passo non è riuscito. |
| Audio non inviato | L'audio è ancora sull'orologio: controlla Zepp e tocca **Riprova**, senza dettare di nuovo. |
| Il Mac non è riuscito a trascrivere | Ripeti `npm run attiva` sul Mac e leggi cosa dice della dettatura. |
| Detta apre la tastiera vocale di sistema | Sul Mac manca il trascrittore: vedi Installazione, poi `npm run attiva`. |
| Provider non più disponibile | È stato disattivato in T3: torna al menu e scegline un altro. |
| Manca il pulsante del provider | Serve più di un provider attivo e con l'accesso fatto in T3. |
| Richiesta rifiutata | Controlla data e ora automatiche, poi reinstalla l'app. |

Il registro del ponte è in `~/Library/Logs/t3-watch.log`. `npm run disattiva` lo ferma e toglie l'avvio automatico, `npm run attiva` lo ripristina. Ripeti `npm run attiva` anche dopo aver cambiato versione di Node.

## Come funziona

Con T3 Connect, Zepp manda richieste HTTPS all'API MCP per elencare progetti e chat, leggere le risposte e inviare messaggi. L'autorizzazione OAuth resta nelle impostazioni di Zepp. La build Connect non contiene chiavi e usa la voce di sistema per ottenere il testo prima dell'invio. I nuovi invii usano un identificatore conservato anche quando tocchi **Riprova**, così T3 può riconoscere una richiesta già ricevuta.

### Ponte locale

L'orologio manda le richieste a Zepp via Bluetooth. Zepp contatta il ponte sul Mac (porta 47863) sulla rete locale o tramite la VPN Tailscale. Il ponte passa la richiesta alla CLI `t3` e rimanda la risposta lungo lo stesso percorso. Tailscale consente al telefono di raggiungere il Mac via Internet, senza aprire porte pubbliche sul router.

I messaggi tra telefono e Mac sono cifrati con XSalsa20-Poly1305. Il ponte scarta richieste senza chiave, vecchie o ripetute, anche dopo un riavvio. La chiave sta in `~/.config/t3-watch/key` e nel pacchetto installato, quindi non condividere `watch/dist` o il QR. L'installazione usa Tailscale e un percorso temporaneo casuale: il download HTTP passa all'interno della VPN. Non aprire la porta 47863 su Internet. Se la chiave è stata esposta, ferma il ponte con `npm run disattiva`, cancella il file della chiave e ripeti l'installazione su una rete Tailscale fidata.

Il collegamento T3 Connect contiene un token con accesso alle chat: non condividerlo e fai attenzione agli appunti sincronizzati. **Scollega** nelle impostazioni di Zepp elimina la copia dal telefono; per revocare il token anche su T3 usa **Condivisione e accesso** in T3 Code.

La CLI non elenca i progetti né le chat di tutti i progetti: il ponte li legge, in sola lettura, dal database locale di T3 (`~/.t3/userdata/statev2.sqlite`). I provider vengono dai file di stato che T3 scrive in `~/.t3/caches`, e la scelta fatta dall'orologio sta in `~/.config/t3-watch/provider`: cancella quel file per tornare a seguire T3. Un aggiornamento di T3 potrebbe cambiare questi formati; senza i file dei provider l'app funziona come prima, senza il pulsante. Come in T3, l'elenco esclude chat archiviate, subagenti e chat laterali.

L'elenco porta solo i titoli: il contenuto si chiede a T3 quando apri una chat. Ogni richiesta dell'orologio dice a quale chat si riferisce, e il ponte la accetta solo se la chat esiste ed è visibile in T3. Così una risposta non può finire in un'altra chat.

Dettatura: l'orologio registra in Opus nel proprio spazio privato e manda il file a pezzi da 3000 byte, già mentre parli. Il Mac risponde ogni volta da quale byte continuare, quindi un pezzo perso o ripetuto non fa danni. La pausa si riconosce sull'orologio, senza decodificare l'audio: dai primi simboli di ogni pacchetto SILK si leggono il bit di voce, il guadagno e la forma dello spettro, che insieme danno il volume. Conta come parlato solo quello vicino al volume di chi detta, e la ripresa si chiude quando negli ultimi 2 secondi non ne resta quasi più. Se il file non cresce durante la registrazione o i pacchetti sono di altro tipo, si finisce col tocco. Il Mac trascrive in locale con le API vocali di Apple (`bridge/stt.swift`, compilato in `~/.config/t3-watch/stt`). L'audio sul Mac resta in memoria e non tocca il disco; sull'orologio viene cancellato dopo la trascrizione.

Ogni dettatura lascia nel registro una riga di sole misure, mai il testo:

```
Dettatura fine=silenzio avvio=320ms evento_start=sì file_cresce=sì pacchetti=319 silk=sì toc=72 voce=1960ms calcolo=90ms evento_stop=sì byte=9567 invio=1012ms/3 trascrizione=516ms esito=testo
```

`fine` dice perché si è fermata: `silenzio`, `tocco`, `vuoto` (6 secondi senza voce), `tempo` (60 secondi), `sistema`, `muto` (il microfono non è partito), `negato` (permesso mancante). `avvio` va dal tocco alla registrazione, `calcolo` è il tempo speso dall'orologio a riconoscere la pausa, `invio` è il tempo di trasferimento e il numero di pezzi, senza l'ultimo. In fondo può comparire `errore=`, con il passo del microfono che non è riuscito (`crea`, `formato`, `avvio`) e il messaggio del firmware.

Segue una riga `Traccia`, al massimo 1300 caratteri, per tarare la pausa su riprese vere: due caratteri ogni 100 ms, volume e presenza di voce. Non contiene audio né parole. Il primo carattere, nell'alfabeto base64, è il volume a passi di 1,5 dB; il secondo vale 6 × pacchetti con voce + pacchetti con vocali, da 0 a 5 ciascuno.

Il firmware concede un solo registratore alla volta: finché il primo è vivo, un altro `create(id.RECORDER)` non restituisce nulla, e un ascoltatore che cita il registratore lo tiene vivo. Per questo l'app ne usa uno solo.

Non usare `@zos/crypto` nell'app dell'orologio: `encryptKey` blocca il firmware di Active 2. Evita anche `TransferFile`, segnalato per riavvii sullo stesso modello.

`npm test` compila il pacchetto e prova servizio Zepp, ponte e interfaccia.
