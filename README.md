# Digitale Stempelkarte (Pilot)

Web-App für Treuekarten: Kunden holen sich ihre Karte per QR-Code, das Personal stempelt mit der Handykamera. Node.js 22 und PostgreSQL.

| Adresse | Für wen |
|---|---|
| `/n/<laden>` | Ladenseite mit Karte, Preisliste, WLAN, Sudoku und Meinung (steht auf dem Aufsteller) |
| `/k/<kennung>` | Karte des Kunden |
| `/scan` | Scanner für Personal und Inhaber |
| `/laden` | Übersicht: Zahlen, Meinungen, letzte Vorgänge, Aufsteller |
| `/laden/personal` | Zugänge für das Personal |
| `/laden/gestalten` | Ladenseite und Karte bearbeiten |
| `/admin` | Betreiber: Läden anlegen und sperren |

## Lokal starten
1. `npm ci`, dann `cp .env.example .env` und `DATABASE_URL` eintragen
2. `npm run admin -- meinname` zeigt einmalig das Betreiber-Passwort
3. `npm run dev`, dann http://localhost:3000

Die Tabellen entstehen beim Start von selbst.

## Online stellen mit Render
`render.yaml` beschreibt App und Datenbank in Frankfurt, zunächst mit Gratis-Tarifen zum Testen. Der Betreiber heißt `betreiber`, sein Passwort steht im Render-Dashboard bei der App unter „Environment“ als `ADMIN_PASSWORD`. Nach der ersten Anmeldung unter „Konto“ ändern. Ohne Zugang zum Dashboard: `SETUP_LINK` auf `<sha256 eines Zufallstokens>:<Ablauf in Millisekunden>` setzen, dann lässt sich das Passwort einmalig unter `/einrichten/<token>` festlegen. Mit eigener Domain zusätzlich `BASE_URL` setzen.

## Online stellen bei anderen Hostern
1. PostgreSQL-Datenbank mit EU-Standort anlegen. Bei Supabase die Verbindung über den Session-Pooler nehmen, das CA-Zertifikat herunterladen, zum Projekt legen und `DATABASE_CA_FILE` setzen.
2. Hoster wählen, der ein Dockerfile dauerhaft ausführt (nur **eine** Instanz, die Zugriffsbremse liegt im Arbeitsspeicher).
3. `BASE_URL` (https, eigene Domain), `DATABASE_URL` und `TRUST_PROXY=1` setzen. `BASE_URL` steckt in jedem gedruckten QR-Code, also vor dem ersten Aufsteller endgültig festlegen.
4. `content/impressum.txt` und `content/datenschutz.txt` ausfüllen und prüfen lassen.
5. Betreiber anlegen: `npm run admin -- meinname`, lokal mit der echten `DATABASE_URL` in `.env`.
6. Tägliche Datensicherung der Datenbank einschalten.

`/health` eignet sich für die Überwachung.

## Regeln
- 1 bis 5 Stempel je Scan, danach Sperrzeit (Standard 3 Minuten, je Laden einstellbar)
- Überzählige Stempel zählen für die nächste Karte
- Rückgängig: nur der letzte Vorgang, innerhalb von 10 Minuten
- Karten ohne Vorgang in 24 Monaten und Nachrichten nach 12 Monaten werden gelöscht
- Vorname und Geburtstag sind freiwillig und je Laden abschaltbar

## Tests
`TEST_DATABASE_URL=postgres://... npm test`. Die Datenbank muss leer sein und wird danach geleert.

## Vorführ-Demo
`demo/index.html` ist die klickbare Demo fürs Verkaufsgespräch, ohne Server und mit simuliertem Scan.
`demo/ladenseite.html` zeigt die ganze Ladenseite mit allen Knöpfen, frei anpassbar.
