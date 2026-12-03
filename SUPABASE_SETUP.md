# Supabase & SMS Setup Guide — The Sealed Word

The Sealed Word runs out of the box with a built-in server-side relational SQLite database (`.data/sealed-word.db`) so every feature works immediately for testing. When you are ready to connect your production **Supabase** database and live **SMS OTP** provider, follow the steps below.

## 1. Create Your Supabase Schema & RLS Policies

1. Open your Supabase project dashboard and navigate to **SQL Editor**.
2. Paste the entire contents of `supabase/schema.sql` and click **Run**.
3. This creates the `participants`, `questions`, `responses`, `otp_challenges`, `sessions`, and `app_settings` tables along with:
   - `UNIQUE (participant_id, question_id)` preventing duplicate responses per question.
   - An immutability trigger blocking edits to sealed responses.
   - Strict **Row Level Security (RLS)** policies blocking any read access to `responses` before `reveal_at` (or manual unlock).

## 2. Configure Server Environment Secrets

Add these variables in your hosting environment or Secrets panel (never prefix them with `VITE_`):

- `SUPABASE_URL` — Your Supabase project URL (`https://<ref>.supabase.co`).
- `SUPABASE_SERVICE_ROLE_KEY` — Your Supabase service role key (used exclusively on the server backend).
- `ADMIN_ACCESS_PASSWORD` — A strong passphrase for the Administrator Dashboard. (If omitted, the Admin Dashboard offers a one-time First-Run Setup form.)

## 3. Configure Live SMS OTP Delivery (Optional)

By default, when no SMS gateway is configured, OTP verification operates in preview mode so you can verify the complete flow locally. To send real SMS verification codes to Nigerian and international phone numbers, configure **either**:

- **Termii** (recommended for Nigeria):
  - `TERMII_API_KEY`
  - `TERMII_SENDER_ID` (e.g. `SealedWord`)
- **Twilio**:
  - `TWILIO_ACCOUNT_SID`
  - `TWILIO_AUTH_TOKEN`
  - `TWILIO_FROM_NUMBER`

Restart the server after adding secrets. The backend automatically switches to Supabase PostgreSQL and live SMS delivery with no code changes required.
