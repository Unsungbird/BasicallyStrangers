# Basically Strangers — Guild Leaderboards

Simple open leaderboards for **Basically Strangers** (WoW Forever, Horde).

- **No player logins.** Anyone with the link taps **+ Add score**, types a name (names already on that board autofill), and enters a score.
- **One score per name per board.** A new score for an existing name replaces the old one on the board. The old one is kept in that player's history.
- **Lower-score warning.** If someone enters a score that's worse than the player's current one, they have to confirm before it saves.
- **Only you manage leaderboards**, from the hidden **Admin** page (link in the footer).
- **Nothing is ever erased.** Every entry is kept forever. Leaderboards can only be archived, never deleted, and the database itself refuses to delete a leaderboard that has scores. You can also download a full CSV backup anytime.

**How it fits together:** GitHub Pages serves the site. Supabase's free tier stores the data.

```
index.html, styles.css, app.js, config.js, assets/   ← the website (GitHub Pages)
supabase/schema.sql                                  ← database + rules
```

---

## Setup (about 15–20 minutes, one time)

### 1. Create the Supabase project
1. Sign up at <https://supabase.com> (free) → **New project**. Save the database password somewhere safe.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon / publishable key** into `config.js`.

### 2. Make yourself the admin
1. Go to **Authentication → Users → Add user → Create new user**. Enter your email and a strong password, and tick **Auto Confirm User**.
2. Copy the new user's **UID**, then run this in the **SQL Editor**:
   ```sql
   insert into public.admins (user_id) values ('PASTE-YOUR-UID-HERE');
   ```
3. Go to **Authentication → Sign In / Providers** and turn **off** "Allow new users to sign up", so nobody else can create an account.

### 3. Publish on GitHub Pages
```bash
git init && git add . && git commit -m "Guild leaderboards"
git branch -M main
git remote add origin https://github.com/YOUR-GITHUB-USERNAME/basically-strangers.git
git push -u origin main
```
On GitHub, go to **Settings → Pages → Build and deployment**. Choose **Deploy from a branch**, then `main` / `/ (root)`.
The site goes live at `https://YOUR-GITHUB-USERNAME.github.io/basically-strangers/`.

### 4. First run
1. Open the site and tap **Admin** in the footer. Sign in and create your first leaderboard.
2. Post the link in the guild Discord.

---

## How things work

| Thing | Behavior |
|---|---|
| Names | Matching ignores capitals and extra spaces, so "pork" updates "Pork". The board keeps the first spelling used. |
| Replacing | A new score for a name replaces the old one on the board, even if it's lower (after the warning). The old score stays in that name's history, which you see by tapping the name. |
| New leaderboards | Creating one never touches any other board. For seasons or events, just make a board like "Gold donated — Winter 2027". |
| Archiving | Makes a board read-only and moves it to the **Archived** tab. You can unarchive it anytime. |
| Bad entries | On the Admin page, **Remove** takes an entry off the board. **Restore** puts *any* past entry back as that name's score, which also undoes a mistaken replacement. |
| Backup | Admin → **Download CSV backup** saves every entry ever made, including replaced and removed ones. It opens in Excel or Google Sheets. |
| Time scores | Entered as `m:ss` or `h:mm:ss` and stored in seconds. |

## Trade-offs of open entry
- Anyone who has the link can add or overwrite a score under any name. Because full history is kept, you can always see what changed and restore it. Share the link only in the guild Discord. The page also tells search engines not to list it.
- Free Supabase projects pause after a week with **no activity at all**. Pausing doesn't delete data; you un-pause from the dashboard. A monthly CSV backup is cheap insurance.
