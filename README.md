# T3 Watch

Apri una chat di T3 Code dal polso con Amazfit Active 2 (rotondo): scegli il progetto, detta o scrivi, leggi la risposta e rispondi.

## Installazione, una volta sola

Serve il POCO sullo stesso Wi-Fi del Mac, con l'orologio collegato a Zepp.

```sh
cd ~/Progetti/t3-watch && npm run installa
```

In Zepp apri la modalità sviluppatore dell'orologio, **Scansiona → Mini Program**, e inquadra il QR. Se la modalità non c'è, in **Profilo → Impostazioni → Informazioni** tocca sette volte il logo Zepp. Quando l'app è sull'orologio premi Ctrl+C.

Non ci sono codici né abbinamenti: il comando mette indirizzo e chiave del Mac dentro l'app e attiva il ponte, che parte da solo a ogni accesso.

## Uso

- **Nuova chat**: scegli il progetto (il più recente è in alto), poi **Detta** o **Scrivi**, controlla la bozza e tocca **Invia**. In T3 compare subito una chat nuova, con il modello dell'ultima chat che hai aperto tu.
- **Rispondi**: continua la stessa chat.
- **Ultima chat**: riapre l'ultima chat creata dall'orologio, anche se l'hai proseguita in T3.

## Limiti

- Il Mac deve essere acceso, sveglio, con T3 aperto, e sullo stesso Wi-Fi del telefono. Zepp deve restare attivo sul telefono.
- Le chat nascono con accesso completo, come impostazione predefinita della CLI di T3. Se l'agente chiede una conferma, rispondi da T3.
- Prompt fino a 1000 caratteri, risposte fino a 3500. Il resto si legge in T3. Nessuna notifica in background.

## Se non va

| Messaggio | Cosa fare |
| --- | --- |
| Mac non raggiungibile | Controlla Wi-Fi e Mac sveglio. Se il Mac ha cambiato rete, ripeti `npm run installa`. |
| T3 non risponde, Invio non riuscito | Apri T3 sul Mac e tocca **Riprova**. |
| Richiesta rifiutata | Controlla data e ora automatiche, poi reinstalla l'app. |

Il registro del ponte è in `~/Library/Logs/t3-watch.log`. `npm run disattiva` lo ferma e toglie l'avvio automatico, `npm run attiva` lo ripristina. Ripeti `npm run attiva` anche dopo aver cambiato versione di Node.

## Come funziona

Orologio → servizio Zepp sul telefono → ponte sul Mac (porta 47863) → CLI `t3`. I messaggi tra telefono e Mac sono cifrati con XSalsa20-Poly1305; il ponte scarta richieste senza chiave, vecchie o ripetute. La chiave sta in `~/.config/t3-watch/key` e nel pacchetto installato: non condividere `watch/dist` né il QR. Durante l'installazione il pacchetto viaggia in chiaro sul Wi-Fi, quindi installa solo da una rete fidata. Per cambiare chiave cancella il file e ripeti l'installazione.

La CLI non elenca i progetti: il ponte li legge, in sola lettura, dal database locale di T3 (`~/.t3/userdata/statev2.sqlite`). Un aggiornamento di T3 potrebbe cambiarne il formato.

Non usare `@zos/crypto` nell'app dell'orologio: `encryptKey` blocca il firmware di Active 2.

`npm test` compila il pacchetto e prova servizio Zepp, ponte e interfaccia.
