# A World I’m Making

Youyou’s English-language Digital Media portfolio, hosted on GitHub Pages.

The original tarot design and Week 1–5 entries remain in the static HTML. A shared blog layer adds browser publishing, private drafts, image uploads, likes and comments using Supabase.

## Writing from the website

1. Choose **Owner sign in** in the header. Enter the author email and website password. Choose **Set or reset password** to set a password through a link sent to the author email. An email sign-in link is also available for existing accounts.
2. The **Your writing desk** bar offers **New post** and **Posts & drafts** on every page.
3. Choose a collection, write and format the post, and use **Add image** for JPG, PNG, WebP or GIF files up to 6 MB. Add an image description for accessibility.
4. **Save draft** stores a new post privately in Supabase. **Publish post** makes it visible on Notes and in its selected collection. Published new posts can return to drafts from the editor. Existing static portfolio entries use **Update post**, since their original text is already public in the HTML.
5. Journal, Reflections and Projects are collection indexes. Open an entry, then choose **Edit this entry** on its individual reading page. Evidence images and charts are retained.
6. Comments appear under each published entry. The author can hide and restore comments. Readers can like/unlike and leave comments without an email account; Supabase assigns a guest session to their browser.

Unsubmitted writing is recovered on the same device. The editor labels these copies as local drafts; they are not shared between devices. Explicitly saved drafts are stored in the database. Clearing browser storage resets a visitor’s guest identity and local writing recovery.

## Backend and access

- `blog-config.js` contains the project URL and **publishable** browser key. It must never contain a database password, secret key or `service_role` key.
- `database/schema.sql` creates RLS-protected posts, comments, likes, helper functions and a private `blog-media` bucket.
- `database/seed.sql` registers the 11 original entries. Their original HTML remains the fallback until an author updates an entry.
- The private author allowlist is maintained in `blog_private.owner_emails`, outside the exposed API schema. It is configured directly in the database; no author email or privileged credential belongs in this repository. A confirmed Supabase email identity matching that allowlist is required for publishing and uploads.
- Guest auth is enabled for likes and comments. Every comment is limited to 2,000 characters, with a 45-second cooldown and 10 comments per visitor per day. Supabase’s anonymous sign-in rate limit also applies. Enable CAPTCHA in Auth and implement its token flow before opening the site to substantial traffic.
- Draft images are private. Published media is served using one-hour signed URLs, so an already-issued URL can remain readable for up to one hour after a post returns to drafts.
- Do not reuse the initial migration on an already-initialised database: use a new, reviewed migration for schema changes. The seed inserts are safe to repeat.

Supabase Auth Site URL points to the live `blog.html`. The redirect allowlist includes the exact live `blog.html?desk=1` and the development URL `http://127.0.0.1:8771/blog.html?desk=1`. Password reset and email sign-in links use the project email service for the author; configure custom SMTP before offering email accounts to other users. Anonymous visitors do not need auth emails.

## Local preview and verification

Serve the repository, for example with `python3 -m http.server 8771 --bind 127.0.0.1`. Do not open the HTML via `file://` for authentication testing.

- `tests/public_permissions.py` uses only the website’s public key to check the actual public API boundary, guest likes and protected writes. It creates one anonymous visitor and removes its test like. No test posts or comments are published.
- `tests/permissions.sql` runs transactional database checks for private drafts, author updates, comment creation, cooldowns and moderation, then rolls back all fixtures.
- `?editor-preview=1` is a localhost-only layout preview. It never creates a database client or publishes data.

The dependency versions and original license notices are in `vendor/`. All application copy is English.

## Article navigation

Each original portfolio entry now has its own static HTML page, such as `journal-week-2.html`. Collection pages contain summaries and direct reading links. Existing incoming links such as `journal.html#week-2` and `blog.html?post=journal-week-2` redirect to the individual entry.

The site header and article chooser remain available while reading. The chooser and previous/next links navigate to separate pages. New Supabase posts use the same reading navigation, and retain their existing `blog.html?post=...` URLs. All existing database IDs, likes and comments remain attached to their original entries; no database migration is needed.

`content/legacy-entries.json` preserves the original fallback article bodies and evidence. Run `python3 scripts/build-reading-pages.py` to rebuild the 11 static reading pages and three collection indexes. Live author edits continue to override the fallback through Supabase. The old `scripts/integrate-blog.py` is the initial scaffold only and will refuse to overwrite an established reading layout.

`python3 tests/reading_pages.py` checks complete article preservation, one full entry per page, and the collection/previous/next routes.

Authors who are already signed in can choose **Change password** in **Your writing desk** to set a website password without requesting another email. The dialog shows the signed-in account; passwords are submitted directly to Supabase Auth and never committed to the repository.
