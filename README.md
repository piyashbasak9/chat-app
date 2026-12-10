# Cgram — a simple dating chat app

Django REST backend (PostgreSQL) + React Native (Expo) app. Phase 1 keeps everything deliberately simple.

```
backend/   Django + Django REST Framework + PostgreSQL
  accounts/  users, login, email codes, profile, album, people list
  chat/      conversations, messages (text / image / voice), push notifications
mobile/    Expo app (React Native)
  src/screens/  one file per page   ·   src/api.js  the only code that calls the server
```

## Quick start (two terminals)

```bash
./run-backend.sh   # terminal 1: server
./run-app.sh       # terminal 2: app (shows the QR code)
```

## Database (PostgreSQL)

Create a database once (`createdb spark`), then copy `backend/.env.example` to `backend/.env` and fill in `DB_USER`, `DB_PASSWORD`, etc.

## Run the backend

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py runserver 0.0.0.0:8000
```

Optional: `.venv/bin/python manage.py seed_demo` adds demo users (`anna@demo.com`, `ben@demo.com`, ... password `demo12345`).

Verification and reset codes are **printed in this terminal** in development (no email setup needed).
For real emails set `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`.
Run the tests with `.venv/bin/python manage.py test`.
Admin panel: `manage.py createsuperuser`, then `/admin/`.

## Run the app

1. Edit `mobile/src/config.js` and put your computer's IP address (phone and computer on the same Wi-Fi).
2. ```bash
   cd mobile
   npm install
   npx expo start
   ```
3. Scan the QR code with the Expo Go app.

> **Push notifications:** Expo Go on Android no longer receives remote push. Use a development build
> (`npx expo run:android` / EAS build). Everything else works in Expo Go. Notifications need a real phone.

## Use your PC as the server (ngrok)
1. Make a free account at ngrok.com, then run `~/bin/ngrok config add-authtoken YOUR_TOKEN` (install ngrok first if you don't have it).
2. In the ngrok dashboard, open Domains and copy your free fixed domain.
3. Add `NGROK_DOMAIN=your-name.ngrok-free.dev` to `backend/.env`, and put the same address (with `https://`) in `LIVE_URL` in `mobile/src/config.js`, then build the APK.
4. Run `./run-public.sh` and leave it open. The app works only while your PC is on and this script is running.

## Sign in with Google

The server checks Google's token and logs the person in (no email code needed). One-time setup:

1. Google Cloud Console → APIs & Services → Credentials → create **OAuth client IDs**: a *Web* one, plus *Android* (package name + SHA-1) and/or *iOS* (bundle id) for your app.
2. Put all the ids in the server: `GOOGLE_CLIENT_IDS=web-id,android-id,ios-id` in `backend/.env`.
3. Put the same ids in `mobile/src/config.js` (`GOOGLE`). The button appears once the id for your phone type is set.

Google blocks sign-in from **Expo Go**. Use a development build (`npx expo run:android` or an EAS build).

## How it works (the simple choices)

| Need | Choice | Why |
|---|---|---|
| New messages | App asks the server every 3 s while a chat is open | No websockets / Redis to run. Easy to replace by Django Channels later. |
| Online status | Every API call updates `last_seen`; online = seen in last 2 min | No extra service. |
| Notifications | Server calls Expo's free push API when a message is sent | One small file: `chat/push.py`. |
| Login | DRF token, stored in the phone's secure storage | Simple. |
| Dark mode | Auto (follows phone) or forced from Profile → Appearance | |

## Pages

Login · Register · Verify code · Forgot/reset password · Chats (search + list) · People (search, gender, age, online filters) ·
Profile (edit info, avatar, album, theme, log out, delete account) · User profile (message, report, block) · Chat (text, emoji, photo, voice, read ticks).

## Added beyond your list
Block and report users (reports show in the admin panel), resend code, first-login "complete your profile" step, unread badges, read receipts (✓ / ✓✓), last seen,
full-screen photo viewer, delete account (required by app stores), rate limit on login/code endpoints,
18+ age check, private notes never shown to others.

## Not in phase 1 (suggested next)
Web-socket realtime, delete message, typing indicator, likes/matches, photo moderation.
