# T3 Watch

Apri una chat di T3 Code dal polso con Amazfit Active 2 (rotondo): scegli il progetto, detta o scrivi, leggi la risposta e rispondi.

## Installazione, una volta sola

Serve il telefono Android sullo stesso Wi-Fi del Mac, con l'orologio collegato a Zepp. Nella cartella del progetto:

```sh
npm run installa
```

In Zepp apri la modalità sviluppatore dell'orologio, **Scansiona → Mini Program**, e inquadra il QR. Se la modalità non c'è, in **Profilo → Impostazioni → Informazioni** tocca sette volte il logo Zepp. Quando l'app è sull'orologio premi Ctrl+C.

Non ci sono codici né abbinamenti: il comando mette indirizzo e chiave del Mac dentro l'app e attiva il ponte, che parte da solo a ogni accesso. Compila anche il trascrittore della dettatura: servono macOS 26 e gli strumenti Swift (`xcode-select --install`). Se mancano, l'app usa la voce di sistema dell'orologio.

## Uso

- **Nuova chat**: scegli il progetto (il più recente è in alto), poi **Detta** o **Scrivi**, controlla la bozza e tocca **Invia**. In T3 compare subito una chat nuova, con il modello dell'ultima chat che hai aperto tu.
- **Detta**: il microfono parte subito. Quando l'orologio vibra e mostra **Ti ascolto**, parla: si ferma da solo dopo 2 secondi di silenzio, con un avviso un secondo prima, oppure quando tocchi lo schermo. Al massimo 60 secondi. Se compare **Tocca quando hai finito**, o se vicino a te parlano forte, la pausa può non essere riconosciuta e serve il tocco.
- Il testo diventa sempre una bozza: **+ Detta** aggiunge altre parole, **Modifica** apre la tastiera, e parte solo con **Invia**. **Annulla** scarta tutto.
- **Chat**: le ultime 10 chat di T3, dalla più recente, anche quelle nate sul Mac o importate. In fondo **Mostra altre** ne aggiunge 10. Tocca una chat per leggere l'ultima risposta.
- **Rispondi**: continua la chat aperta. Con **Chat** torni all'elenco nello stesso punto.

## Limiti

- Il Mac deve essere acceso, sveglio, con T3 aperto, e sullo stesso Wi-Fi del telefono. Zepp deve restare attivo sul telefono.
- Le chat nascono con accesso completo, come impostazione predefinita della CLI di T3. Se l'agente chiede una conferma, rispondi da T3.
- Prompt fino a 3000 caratteri, risposte fino a 3500. Il resto si legge in T3. Nessuna notifica in background.
- La dettatura automatica usa la lingua del Mac. Per un'altra: `T3_WATCH_LANG=en-US npm run attiva`. La prima volta macOS può scaricare il modello vocale.
- Tra due dettature passano almeno 2 secondi: più vicine, su un altro modello Amazfit, potevano bloccare il microfono fino al riavvio.

## Se non va

| Messaggio | Cosa fare |
| --- | --- |
| Mac non raggiungibile | Controlla Wi-Fi e Mac sveglio. Se il Mac ha cambiato rete, ripeti `npm run installa`. |
| T3 non risponde, Invio non riuscito | Apri T3 sul Mac e tocca **Riprova**. |
| App da aggiornare | L'app sull'orologio è più vecchia del ponte: ripeti `npm run installa`. |
| Il microfono non parte | Tocca **Riprova**. Se succede ancora, riavvia l'orologio. Intanto usa **Voce di sistema** o **Scrivi**. |
| Microfono non disponibile | Chiudi e riapri l'app. Nel registro, `errore=` dice quale passo non è riuscito. |
| Audio non inviato | L'audio è ancora sull'orologio: controlla Zepp e tocca **Riprova**, senza dettare di nuovo. |
| Il Mac non è riuscito a trascrivere | Ripeti `npm run attiva` sul Mac e leggi cosa dice della dettatura. |
| Detta apre la tastiera vocale di sistema | Sul Mac manca il trascrittore: vedi Installazione, poi `npm run attiva`. |
| Richiesta rifiutata | Controlla data e ora automatiche, poi reinstalla l'app. |

Il registro del ponte è in `~/Library/Logs/t3-watch.log`. `npm run disattiva` lo ferma e toglie l'avvio automatico, `npm run attiva` lo ripristina. Ripeti `npm run attiva` anche dopo aver cambiato versione di Node.

## Come funziona

Orologio → servizio Zepp sul telefono → ponte sul Mac (porta 47863) → CLI `t3`. I messaggi tra telefono e Mac sono cifrati con XSalsa20-Poly1305; il ponte scarta richieste senza chiave, vecchie o ripetute. La chiave sta in `~/.config/t3-watch/key` e nel pacchetto installato: non condividere `watch/dist` né il QR. Durante l'installazione il pacchetto viaggia in chiaro sul Wi-Fi, quindi installa solo da una rete fidata. Per cambiare chiave cancella il file e ripeti l'installazione.

La CLI non elenca i progetti né le chat di tutti i progetti: il ponte li legge, in sola lettura, dal database locale di T3 (`~/.t3/userdata/statev2.sqlite`). Un aggiornamento di T3 potrebbe cambiarne il formato. Come in T3, l'elenco esclude chat archiviate, subagenti e chat laterali.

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
