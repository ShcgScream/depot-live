# Flowreel

Bild → Video und Idee → Video über OpenRouter-Videomodelle (Wan 2.6 / 2.7 / 3.0).
Statische Web-App (PWA): läuft auf Vercel, Netlify oder jedem anderen Static-Hosting, und lässt sich zum Home-Bildschirm hinzufügen.

## Start
1. Lokal: `python3 -m http.server` im Ordner ausführen und http://localhost:8000 öffnen.
2. ⚙︎ → OpenRouter-API-Key eintragen (Key erstellen unter openrouter.ai/keys). Der Key bleibt im Browser.
3. Bild hochladen (oder Tab „Idee → Video“), Szene beschreiben, **Generieren**.

## Supabase
Ist bereits eingerichtet (eigenes Projekt „FlowReel“, Frankfurt, getrennt von Mivyra; alles mit Präfix `flowreel_`, Bucket `flowreel-videos`).
Ohne Login: Jedes Gerät bekommt eine zufällige ID; Speichern/Lesen läuft über die Funktionen
`flowreel_save` und `flowreel_list`. Schema: `supabase/schema.sql`.

## Deploy
Läuft kostenlos über GitHub Pages (Settings → Pages → Branch `main`, Ordner `/`). Jede andere Static-Hosting-Lösung geht auch.
