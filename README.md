# Kalshi Game Day

Live dashboard for Jeff's NFL anytime-TD parlay. Information only, not betting advice. Never trades, never uses a Kalshi login.

- ESPN scoreboard and game summaries are read straight from the browser (CORS allowed).
- Kalshi blocks browser requests (CORS), so a small read-only relay on Jeff's box reads public Kalshi market data every 15s and publishes a snapshot to the `data` branch; the page finds the latest snapshot through an ntfy.sh pointer (falls back to the branch file, up to 5 minutes old).
- Position size (contracts / cost) is NOT in this repo. It lives in the viewer's browser (localStorage) and can be set with the "My position" button.
