# TG Studio Hub: registration, channel and reporting integrations

No personal customer data is copied to Hub. Google Search Console configuration is unchanged. All external integrations default to **not configured** until their secrets and IDs are provided. Do not put secrets in GitHub.

## MenuCase
1. Rebuild MenuCase from latest main (server endpoint and signup metadata).
2. Generate a dedicated random >=32-character secret. Set `HUB_METRICS_TOKEN` in **MenuCase** and the same value as `MENUCASE_HUB_TOKEN` in **TG Studio Hub**, then rebuild/restart both services.
3. Endpoint `GET https://menucase.uz/api/hub/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD` uses the token only in the Authorization header. Registration and first approval dates are recorded for new actions; old records without a known date are not invented. Current active/pending totals include legacy registered restaurants still present. Deleted restaurants are not part of this snapshot. Source is a browser-supplied classification, may be Unknown. No customer information is returned.

## Profi.UZ
1. In the Profi.UZ Supabase SQL Editor run `supabase/tg_hub_acquisition.sql` from the Profi.UZ repository, as database owner.
2. Create a different dedicated secret of at least 32 characters. Compute its SHA-256 hex hash locally; use the example INSERT at the end of the SQL file to set only that hash in the protected config table. Do not put the plaintext in SQL history or GitHub.
3. Set the plaintext `PROFI_HUB_TOKEN` and the project's publishable key (`sb_publishable_...`, recommended) or legacy public anon key in `PROFI_SUPABASE_ANON_KEY` in TG Studio Hub. No service-role key required. RPC only returns counts after secret validation. Registration is counted by confirmation date, grouped by current profile role. Completed orders = orders created in the period that currently have completed status. Deleted accounts/orders cannot be reconstructed. Email signup passes browser source metadata; other registration paths without metadata are Unknown.
4. Rebuild Hub; Profi.UZ GitHub Pages should publish the updated optional signup attribution script.

## CaseonePOS
Hub counts real confirmed leads/customers only after the owner confirms them from a received conversation in Hub > Sources or CaseonePOS overview. Existing website consultation clicks are separate intent events; the website opens the manager's personal Telegram, and does not confirm message delivery. No changes to CaseonePOS are needed for manual confirmation.

## Telegram
For each project POS, PROFI, MENU, set `HUB_TELEGRAM_<PROJECT>_CHAT` to the channel @username or numeric chat ID and `HUB_TELEGRAM_<PROJECT>_TOKEN` to the corresponding bot's token (or use one `HUB_TELEGRAM_BOT_TOKEN` with access to all channels). Bot API must be able to query member count. A daily snapshot is stored on Hub. Net change requires both actual boundary snapshots; no history is fabricated. Member count does not measure unique people across channels, bot starts, or personal account chats.

## GA4
Create/use GA4 properties and web streams for each site, install tags separately after consent configuration. Enable Analytics Data API in the Google Cloud project of the existing Hub OAuth client. Set `GA4_POS_PROPERTY_ID`, `GA4_PROFI_PROPERTY_ID`, `GA4_MENU_PROPERTY_ID` (numeric GA4 property IDs), then click Connect Google Analytics in Integrations and grant the read-only analytics scope using an account that can view the properties. The OAuth refresh token is encrypted separately from Search Console. Alternatively, the existing service account path remains supported: give the service account Viewer access and set `GA4_SERVICE_ACCOUNT_JSON` only in the host environment. GA4 measurement ID G-... is different. GA4 has its own property timezone and processing latency. Channel table summarizes a limited set of top session sources. No GA4 tags are installed without IDs.

## AI and automation
`OPENAI_API_KEY` enables real model calls on explicit requests in Hub Chat or AI Agents; optional `OPENAI_MODEL` (default gpt-4.1-mini). Usage is billed by OpenAI; no automatic model calls. Only aggregate measurements and the operator's question are sent, not customer personal details. AI gives analysis, never executes ads or spends money.
Server automatically stores reports for 1, 7 and 30 days ending yesterday, every day after 09:00 Asia/Tashkent, with last 90 days retained. Daily report includes one HTTP availability check; no SLA claim. The general-purpose custom rules remain preferences, not executing jobs. No email/Telegram delivery configured. Live refresh queries connected providers independently; unknown data and missing permissions appear as unavailable, not fabricated zero.

## Yandex Metrica
Set YANDEX_METRIKA_TOKEN (OAuth token, metrika:read only) and YANDEX_METRIKA_POS_ID, YANDEX_METRIKA_PROFI_ID, YANDEX_METRIKA_MENU_ID (counter IDs). Create separate counters, turn off Webvisor/form capture, and install consent-gated tags on the public sites separately. Reports are read independently from GA4 and local visit counts. Never commit OAuth tokens.

## Yandex Webmaster

Verify the three HTTPS sites in Webmaster; set `YANDEX_WEBMASTER_TOKEN` in Bothost with the `webmaster:hostinfo` read access. Use a separate OAuth token from Metrica; no write or verification access is used by Hub. It reads verified hosts automatically and requests search history, top queries, indexing summary and diagnostics. Live search date ranges match Google Search Console's three-day reporting buffer; the provider's returned query dates and current index/diagnostic snapshot are displayed separately. Missing values remain null. Raw Webmaster query strings are not forwarded to the OpenAI agent. Do not commit the token.
