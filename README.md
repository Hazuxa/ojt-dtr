# OJT DTR

A personal Daily Time Record for tracking OJT hours.

- **Frontend:** a static site (`public/`) hosted on **Vercel**.
- **Backend:** **Supabase**, which handles the Postgres database, sign-in, and Row Level Security.

The site talks straight to Supabase using your signed-in session. Every table has Row Level Security turned on, so each account can only read and change its own rows. Visitors who aren't signed in get nothing.

```
ojt-dtr/
├── public/
│   ├── index.html        the app (intro → sign in → setup → DTR)
│   └── app.js            app logic + Supabase calls
├── supabase/
│   └── schema.sql        tables, security rules — run once in Supabase
├── build.js              writes public/config.js from env vars (runs on Vercel)
├── config.example.js     template for running on your own computer
├── vercel.json           Vercel build + headers
└── package.json
```

---

## 1. Set up Supabase (about 5 minutes)

1. **Create a project.** Go to [supabase.com](https://supabase.com) and create a free project. Pick the region closest to you, for example Singapore.
2. **Create the tables.**
   1. Open **SQL Editor** → **New query**.
   2. Paste all of `supabase/schema.sql` → **Run**.

   It's safe to run again later.
3. **Create your account.**
   1. Open **Authentication** → **Users** → **Add user** → **Create new user**.
   2. Enter your email and a password.
   3. Tick **Auto Confirm User**.
4. **Turn off public sign-ups.**
   1. Open **Authentication** → **Sign In / Providers**.
   2. Switch off **Allow new users to sign up**.

   The app has no sign-up page, but this stops anyone from creating accounts on your project through the API.
5. **Copy your keys.** Open **Project Settings**:
   - **Project URL:** for example `https://abcd1234.supabase.co`.
   - **Publishable key:** under **API Keys**, it starts with `sb_publishable_`.

   ⚠️ Never use the **secret** key (`sb_secret_…`) or the old **service_role** key in this site. `build.js` refuses to deploy with one.

> Older projects may only show an `anon` key. It still works for now, but Supabase is retiring anon keys, so create a publishable key if you can.

## 2. Deploy to Vercel

### Option A: from GitHub (recommended)

1. Push this folder to a new GitHub repository.
2. In [vercel.com](https://vercel.com), click **Add New → Project** and import the repository.
   - **Framework Preset:** Other. The build and output settings come from `vercel.json`.
3. Under **Environment Variables**, add:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | your Project URL |
   | `SUPABASE_PUBLISHABLE_KEY` | your publishable key |

4. Click **Deploy**.

Every push to GitHub redeploys automatically.

### Option B: from your computer with the Vercel CLI

```bash
npm i -g vercel
vercel link
vercel env add SUPABASE_URL              # paste the URL, choose all environments
vercel env add SUPABASE_PUBLISHABLE_KEY  # paste the key, choose all environments
vercel --prod
```

Open the URL Vercel gives you → **Open** → sign in with the account from step 1.3 → fill in your details. Your Philippine holidays are added on first setup.

## 3. Run it on your computer (optional)

```bash
cp config.example.js public/config.js   # then put your URL and key in it
npm run dev                              # http://localhost:3000
```

`public/config.js` is in `.gitignore`, so your local copy won't get committed.

---

## How it works

| Table | What's in it |
|---|---|
| `profiles` | One row per user: name, school, course, company, supervisor, start date, required hours, hours/day, days/week, usual lunch |
| `entries` | One row per day: date, time in, time out, lunch. **`hours` is calculated by the database** as (time out − time in) − lunch. |
| `holidays` | Your holiday list, used by the finish-date estimate |

The database also blocks bad data:

- time out must be after time in
- lunch can't be longer than the time worked
- each row must belong to the signed-in user

**Print / PDF** builds a printable DTR sheet in the browser. Choose *Save as PDF* in the print window to get a file.

## Notes

- **Records from the old single-file version** were saved inside that browser only, so they don't move over automatically. Re-enter them, or ask for an import tool.
- **Free Supabase projects** pause after a week with no activity. Open the site at least weekly, or click **Restore** in the Supabase dashboard if it pauses.
- **Eid'l Fitr and Eid'l Adha** aren't in the holiday list, because their dates are announced later. Add them from the Holidays panel.
