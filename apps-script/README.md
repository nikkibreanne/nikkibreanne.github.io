# Boyfriend Application backend (Google Apps Script)

The `/apply/` page is static, so it can't keep a secret or enforce anything.
This script is the trusted piece. It runs on Google's servers as a web app
bound to a private Google Sheet, and for every submission it:

1. asks Twitch who the login token belongs to, and that it was issued to the
   okrafans Twitch app (it never trusts a name or id sent by the browser);
2. asks Twitch whether that account currently subscribes to the channel.
   The one exception is the channel owner (`BROADCASTER_LOGIN` itself), who
   can't subscribe to their own channel and is always let in. Their row's sub
   tier reads "Broadcaster";
3. allows one application per Twitch account, validates every answer, stores
   formulas as plain text, and appends one row. It never stores the token.

```
browser ──login──▶ Twitch ──token──▶ okrafans.com/apply/ ──token + answers──▶ Apps Script ──▶ Sheet
                                                                                │
                                                                    asks Twitch: who? subbed?
```

There are **no secrets**. The Twitch app is a *public* client (no client
secret), its Client ID is public by design, and the `/exec` URL is safe to
publish because every request needs a real subscriber's Twitch login.

## One-time setup

You'll need a Google account to own the Sheet (a dedicated one is easiest)
and the okrafans Twitch app's Client ID (already in `_config.yml`).

1. **Create the Sheet** in that Google account, e.g. *OKRAFANS Boyfriend
   Applications*. Don't share it publicly.
2. **Open Extensions → Apps Script.** Replace the contents of `Code.gs` with
   [`Code.gs`](Code.gs) from this folder, then save.
3. **Add Script properties** under Project Settings (the gear) → Script properties:

   | Property            | Value                                                   |
   |---------------------|---------------------------------------------------------|
   | `TWITCH_CLIENT_ID`  | the Client ID from `_config.yml` → `apply.twitch_client_id` |
   | `BROADCASTER_LOGIN` | `nikkibreanne`, or while testing a channel **you** sub to |
   | `APPLICATIONS_OPEN` | optional, `false` closes applications without a redeploy |

4. **Deploy → New deployment →** type **Web app**:
   - *Execute as:* **Me**
   - *Who has access:* **Anyone**

   Google shows "Google hasn't verified this app". That's expected for your own
   script: **Advanced → Go to (project name)** and allow it. It asks for access
   to the Sheet and to "connect to an external service" (Twitch).
5. **Copy the web app URL** (ends in `/exec`) into `_config.yml` →
   `apply.endpoint`. Opening it in a browser should show
   `{"ok":true,"service":"okrafans-apply","configured":true}`.

The **Applications** tab and its header row are created on the first request.

## Changing the script later

Paste the new `Code.gs`, then **Deploy → Manage deployments → ✏️ Edit →
Version: New version → Deploy**. That keeps the same `/exec` URL. Choosing
*New deployment* again would create a new URL instead.

The questions live in two places that must match: `FIELDS` in `Code.gs`
(what the script accepts) and `_data/application.yml` (what the page shows).
Change both, then run the tests.

## Testing

```bash
node --test 'apps-script/test/*.test.mjs'
```

The tests load `Code.gs` with fakes for the Apps Script services and for
Twitch's HTTP responses. They also check that the questions match
`_data/application.yml`. CI runs them on every PR (`apps-script` job).

For a live test without your own sub to Nikki, set `BROADCASTER_LOGIN` to a
channel you do sub to, apply, then delete your test row and switch it back.
There is deliberately no bypass in the code.

## Launch phases

`_config.yml` → `apply.status` controls the page. Keep the script's
`APPLICATIONS_OPEN` property in step with it, because that is the real lock:
the page is static, so only the script can refuse a submission.

| Phase     | `apply.status` | `APPLICATIONS_OPEN` | What visitors see |
|-----------|----------------|---------------------|-------------------|
| Review    | `preview`      | `false`             | `/apply/` says "opening soon"; `/apply/?preview` runs the real Twitch login and sub check (non-subs can still click through to read the questions) with submitting disabled |
| Live      | `open`         | `true`              | the real application |
| Over      | `closed`       | `false`             | "applications are closed" |

## Reviewing and closing

- Tick **Selected** on the applications Nikki should see on stream.
- To close: set `APPLICATIONS_OPEN` to `false` (the page then says it's
  closed), or clear `apply.endpoint` in `_config.yml` (the page shows
  "opening soon").
- When it's over, delete the Sheet. The page promises applicants that their
  answers are deleted when it closes.
