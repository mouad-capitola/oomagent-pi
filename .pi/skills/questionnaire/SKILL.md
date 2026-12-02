---
name: questionnaire
description: Stel gerichte vragen met echte selecteerbare opties in Pi om wensen, doelen en randvoorwaarden helder te krijgen. Gebruik bij questionnaire, questionair, een intake, meerkeuzevragen of wanneer de gebruiker met pijltjestoetsen en Enter opties wil kiezen.
compatibility: Pi met de questionnaire-extensie en een interactieve terminal of RPC-client met dialoogondersteuning.
---

# Questionnaire

Help de gebruiker een duidelijke opdracht te formuleren met een korte, gerichte intake. Gebruik de tool `questionnaire` voor echte keuzemenu's; een genummerde lijst in de chat is geen vervanging voor het gevraagde menu.

## Intake kiezen

- Kies op basis van de opdracht: algemene intake, bug, nieuwe functie, documentanalyse of configuratie.
- Lees `references/intakes.md` en gebruik alleen de vragen die bij het gekozen type en de ontbrekende informatie passen. Werk niet de hele checklist af.
- Bij meerdere onderwerpen: begin met het belangrijkste doel en behandel de overige onderwerpen apart.
- Geef bij een directe, duidelijke opdracht geen onnodige intake; voer die opdracht uit binnen de geldende instructies.

## Werkwijze

1. Lees de opdracht en beschikbare context. Vraag niet opnieuw naar informatie die al bekend is.
2. Bepaal welke ontbrekende informatie daadwerkelijk invloed heeft op de aanpak: doel, doelgroep, gewenste uitkomst, scope, randvoorwaarden en succescriteria.
3. Stel standaard één concrete vraag per beurt. Begin met de belangrijkste onzekerheid en pas vervolgvraagstukken aan op de antwoorden.
4. Geef twee tot vier korte, neutrale antwoordopties via `questionnaire`, met `allowOther: true` voor een eigen antwoord. Voeg zo nodig "weet ik nog niet" toe. De tool voegt zelf "Anders, zelf invullen…" toe; voeg die optie niet dubbel toe.
5. Houd de intake kort: meestal drie tot vijf vragen in totaal. Stop eerder als de opdracht voldoende duidelijk is. Stel alleen extra vragen wanneer een wezenlijke onzekerheid overblijft.
6. Als de gebruiker expliciet een volledige vragenlijst vraagt, groepeer dan de onafhankelijke vragen in één toolaanroep. Bij afhankelijke vragen: stel eerst de bepalende vraag en wacht op het antwoord.
7. Vat de antwoorden samen met `assets/opdracht-samenvatting.md`. Laat irrelevante velden weg. Benoem resterende aannames en vraag om bevestiging voordat je wijzigingen uitvoert.

## Gespreksvormen

- **Kort:** bij een verzoek om een snelle intake, stel maximaal twee essentiële vragen.
- **Standaard:** stel één vraag per beurt, meestal drie tot vijf in totaal.
- **Volledige vragenlijst:** geef op verzoek alle relevante onafhankelijke vragen in één keuzestroom, logisch gegroepeerd. Alleen bij een expliciet verzoek om tekst gebruik je een genummerde chatlijst.
- **Weet ik nog niet:** help met concrete opties en gevolgen, zonder een voorkeur als vereiste vast te leggen.
- **Overslaan:** noteer de onzekerheid; behandel een overgeslagen antwoord niet als toestemming of bevestigde aanname.

## Keuzemenu gebruiken

- Gebruik het onderwerp achter `/skill:questionnaire` en de gesprekscontext. Is het onderwerp onbekend, stel dan één startvraag via de tool: “Waarover wil je keuzes maken?” met “Nieuw project”, “Bestaand project aanpassen”, “Pi instellen” en `allowOther: true`.
- Zoek eerst met `tool_search` naar `questionnaire` als de tool nog niet beschikbaar is. Deze pakketextensie wordt bewust pas op verzoek geladen.
- Roep `questionnaire` rechtstreeks en afzonderlijk aan; start geen andere tools tegelijkertijd en wacht op de echte antwoorden voordat je vervolgkeuzes maakt.
- Gebruik per vraag een unieke `id`, een korte `label`, een volledige `prompt` en `options` met unieke `value`-waarden en zichtbare `label`-teksten. Voeg alleen nuttige korte `description`-teksten toe.
- De tool ondersteunt maximaal 8 vragen en 8 opties per vraag. Per vraag is één optie te kiezen; splits onafhankelijke ja/nee-keuzes zo nodig op. Doe niet alsof meerdere opties tegelijk aangevinkt kunnen worden.
- Bij `cancelled: true`: stop. Kies niets namens de gebruiker, behandel gedeeltelijke antwoorden niet als definitief en open de vragenlijst niet automatisch opnieuw.
- Ontbreekt de tool ook na zoeken, vraag om `/reload`. De extensie staat in `.pi/extensions/questionnaire.ts` in dit pakket; start geen tweede Pi-proces of los terminalprogramma als vervanging.
- Print/JSON-modus biedt geen interactieve dialoog. Meld dit; verzin geen antwoorden. De gebruiker kan Pi interactief openen of expliciet om een tekstvragenlijst vragen.

### Voorbeeld toolargumenten

Bij `/skill:questionnaire test` kun je één onschuldige testvraag stellen:

```json
{
  "questions": [
    {
      "id": "testkleur",
      "label": "Test keuzemenu",
      "prompt": "Welke kleur kies je? Dit is alleen een test; er wordt niets aangepast.",
      "options": [
        { "value": "blauw", "label": "Blauw" },
        { "value": "groen", "label": "Groen" },
        { "value": "rood", "label": "Rood" }
      ],
      "allowOther": true
    }
  ]
}
```

Pas echte intakevragen aan de opdracht aan; dit voorbeeld is geen vaste intake.

### Bediening

- ↑/↓: een optie aanwijzen; Enter: kiezen en doorgaan naar de volgende vraag.
- “Anders, zelf invullen…”: een eigen antwoord typen.
- Esc bij eigen invoer: terug naar de opties.
- Esc in het keuzemenu: de hele vragenlijst annuleren; eerdere antwoorden uit die aanroep worden niet ingediend.

## Afronden

Maak het gewenste resultaat toetsbaar: wat moet werken of opgeleverd worden, en hoe beoordelen we dat? Houd de samenvatting kort en stel één bevestigingsvraag. Als de gebruiker alleen een vragenlijst of intake wil, stop dan bij die oplevering; begin niet automatisch aan de uitvoering.

## Richtlijnen

- Gebruik de taal van de gebruiker; standaard Nederlands.
- Stel neutrale vragen zonder een antwoord te suggereren.
- Maak onderscheid tussen vereisten en voorkeuren.
- Vraag niet om wachtwoorden, tokens of andere geheimen.
- Respecteer een verzoek om vragen over te slaan of de intake te stoppen.
- Deze skill verduidelijkt de opdracht; hij geeft geen toestemming voor wijzigingen, commits of andere acties buiten de opdracht.
