# Bill to Marg

A small web app for pharmacies. Staff photograph a distributor's purchase bill on their phone, Gemini reads the
items (batch, expiry, pack, qty, free, MRP, rate, discount, GST, HSN), they check it, and the app makes a file that
Marg ERP 9+ imports through **Transactions > Transaction Import > Marg Bill Import**.

- Each shop has its own logins and sees only its own bills and photos.
- Bills are saved with their photos, the time they were taken and saved, who saved them, supplier, GSTIN, bill number
  and date. They can be read later, many at once.
- One Marg file can hold many bills; there is also a zip with one file per bill and a plain CSV.
- Bill photos are sent to Google (Gemini API) to be read, using the key in `.env`.

The Marg file copies the layout of a real Marg export (`static/bills/core.js`, `margFile`). Not yet confirmed against
a real import: which column holds free quantity, and whether Marg takes several bills from one file.

## Hosting on Vercel (free plan) with a free Neon database

Vercel keeps no files between requests, so bills **and photos** are stored in Postgres (Neon's free plan holds
0.5 GB, roughly 1,000 to 2,000 shrunk bill photos). Vercel's terms say its free Hobby plan is for personal or
non-commercial use.

1. Sign in at vercel.com with GitHub, choose **Add New > Project** and import `CurryNChop/bill-to-marg`
   (let Vercel see this repo if it asks). The first build fails until step 3 is done, which is expected.
2. In the project, open **Storage > Create Database > Neon** (free plan) and connect it to the project. Pick an
   Asia region if offered. This adds `DATABASE_URL`.
3. In **Settings > Environment Variables** add:
   - `DJANGO_SECRET_KEY` (optional): a long random string. Without it, the app derives one from the database address.
   - `GEMINI_API_KEY`: your Google AI Studio key
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD`: your own admin login, created on the next deploy
4. **Deployments > Redeploy.** Each deploy runs `build.py`, which applies database changes and creates the admin login.
5. Open `https://<your-project>.vercel.app/admin/`, sign in, add the shop's login under **Users**, then add a
   **Shop** with that user as a member. The shop signs in at `https://<your-project>.vercel.app/`.

Every push to `main` deploys again by itself. Functions run in Singapore (`sin1`, set in `vercel.json`, next to the Neon database) and may take
up to 5 minutes per request, which covers reading a bill.

The app also runs on other hosts that give it a `DATABASE_URL` (Render, Railway and the like) with the same settings,
or on your own server with Docker as below.

## Own server with Docker (instead of Vercel)

This runs as a Docker container behind an existing Caddy reverse proxy.

1. **DNS:** add an A record for your chosen name (`bills.example.com` below) pointing at the server.
2. **Code and settings:**
   ```sh
   git clone https://github.com/CurryNChop/bill-to-marg.git
   cd bill-to-marg
   cp .env.example .env
   python3 -c "import secrets; print(secrets.token_urlsafe(50))"   # paste as DJANGO_SECRET_KEY in .env
   nano .env                         # also set GEMINI_API_KEY, the host name, and PROXY_NETWORK (Caddy's Docker network)
   ```
3. **Start it:**
   ```sh
   docker compose up -d --build
   docker compose ps          # should show the app as healthy after about 30 seconds
   ```
4. **Caddy:** add the block from `Caddyfile.example` to your Caddyfile and reload Caddy.
5. **Logins:**
   ```sh
   docker compose exec app python manage.py createsuperuser                                  # your own admin login
   docker compose exec app python manage.py addshopuser --shop "Example Pharmacy" --username example
   ```
   Add more shops and logins the same way, or in the admin at `https://bills.example.com/admin/`.

## Updating

```sh
cd bill-to-marg && git pull && docker compose up -d --build
```

The database (SQLite, photos included) lives in the `bill_data` Docker volume, so it survives updates.
Back it up with `docker run --rm -v bill-to-marg_bill_data:/d -v $PWD:/b alpine tar czf /b/bills-backup.tgz -C /d .`

## On a laptop

```sh
pip install -r requirements.txt
export DJANGO_DEBUG=1 GEMINI_API_KEY=...        # key optional; without it reading shows a message
python manage.py migrate
python manage.py addshopuser --shop "Test Shop" --username test
python manage.py runserver
python manage.py test                             # the test suite
```
