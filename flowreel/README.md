# Flowreel

Bild → Video und Idee → Video über OpenRouter-Videomodelle (Wan 2.6 / 2.7 / 3.0).
Statische Web-App (PWA): läuft auf Vercel, Netlify oder jedem anderen Static-Hosting, und lässt sich zum Home-Bildschirm hinzufügen.

## Start
1. Lokal: `python3 -m http.server` im Ordner ausführen und http://localhost:8000 öffnen.
2. Passwort festlegen, dann ⚙︎ → OpenRouter-API-Key eintragen (Key erstellen unter openrouter.ai/keys). Der Key bleibt im Browser.
3. Bild hochladen (oder Tab „Idee → Video“), Szene beschreiben, **Generieren**.

## Anmeldung
Beim ersten Start legst du ein kurzes Passwort fest (mind. 4 Zeichen). Es wird nirgends gespeichert:
Aus dem Passwort wird mit PBKDF2 ein Schlüssel abgeleitet, mit dem dein OpenRouter-Key per AES-GCM
verschlüsselt im Browser liegt. Ohne Passwort ist der Key nicht nutzbar. Videos bleiben nur auf dem Gerät.
„Passwort vergessen?“ löscht Key und Videos auf diesem Gerät.

## Deploy
Läuft kostenlos über GitHub Pages (Settings → Pages → Branch `main`, Ordner `/`). Jede andere Static-Hosting-Lösung geht auch.
