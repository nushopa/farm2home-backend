# Referrals, phone login and data rewards

## What the customer sees
* **Sign up** needs a valid phone number (unique per account) and has an optional **Referral code**.
* **Log in** with an email address *or* a phone number (`08031234567`, `+234 803 123 4567` and `2348031234567` are the same number).
* **Refer & Earn** (web: user menu -> Refer & Earn, `/refer`; mobile: Profile -> Refer & Earn) shows the customer's code, progress toward 5 paying referrals, and the reward status.
* A referral **counts only after the referred person has placed an order and the payment was verified**. Signing up alone does not count.
* When the 5th referral pays, a **1GB data reward** is created as *Under review*. Nothing is sent until an admin approves it.

## Rules (constant/referralRules.js, all overridable by env)
| Env var | Default | Meaning |
|---|---|---|
| `REFERRALS_REQUIRED` | `5` | Paying referrals needed per reward |
| `REFERRAL_REWARD_PLAN` | `1GB` | Label of the bundle |
| `REFERRAL_REWARD_REPEATABLE` | `false` | `false` = one reward per person ever. `true` = another reward for every further 5 |
| `REFERRAL_AUTO_APPROVE` | `false` | `true` skips manual approval (not recommended) |

Anti-abuse built in: one referral per person; you cannot use your own code; a code can only be added before the first order; only customers (2001) and market reps (6000) own codes; suspended/rejected reps' codes stop working; phone numbers are unique so one person cannot easily create several accounts.

## Admin approval (Admin app -> Referrals)
`Needs approval` -> **Approve** (optionally choose the network; otherwise it is detected from the number prefix) -> data is credited -> `Credited`.
* The phone number used is the referrer's **current** number at approval time.
* Network prefixes are only a guess (number portability). Check the network before approving if unsure.
* **Reject** keeps the reward from ever being credited. A credited reward cannot be rejected.

## How the data is actually sent
`DATA_PROVIDER` decides:
* `manual` (default): approving marks it *Approved*. Buy the 1GB yourself (any VTU wallet/app) and press **Mark credited**. The customer is notified.
* `vtpass`: approving buys the data through VTpass automatically. **Not tested against a live account** - try it in the VTpass sandbox first.
  ```
  DATA_PROVIDER=vtpass
  VTPASS_API_KEY=...        VTPASS_SECRET_KEY=...
  VTPASS_BASE_URL=https://sandbox.vtpass.com/api      # production: https://vtpass.com/api
  VTPASS_PLAN_MTN=...  VTPASS_PLAN_AIRTEL=...  VTPASS_PLAN_GLO=...  VTPASS_PLAN_9MOBILE=...
  ```
  The `VTPASS_PLAN_*` values are VTpass `variation_code`s for the 1GB plan on each network. List them with `GET {base}/service-variations?serviceID=mtn-data` (also `airtel-data`, `glo-data`, `etisalat-data`). Plan codes change; check them.
  If VTpass doesn't answer (timeout), the reward goes to *Processing* and is **never re-sent automatically** - use **Check status** to ask VTpass what happened. This prevents paying twice.

## Deploying phone-number uniqueness (do this once)
1. Deploy the backend. Mongoose creates the unique indexes on start.
2. Back-fill existing customers and find duplicates:
   ```
   node scripts/backfillPhoneNumbers.js             # dry run, prints a report
   node scripts/backfillPhoneNumbers.js --apply     # saves normalised numbers
   ```
   (add `--production` to use `.env.production`). When two old accounts share a number the **oldest keeps it**; the others are listed so you can resolve them. Nobody is deleted. Those accounts can still sign in by email and can add a different number from Refer & Earn.
3. Existing customers can already log in with their phone before the back-fill (the login also matches numbers saved in older formats).

## API
Customer (auth): `GET /referral/me`, `POST /referral/apply {code}`, `PUT /referral/phone {phone_number}`
Admin only (role 5000): `GET /referral/admin/rewards?status&search&page&limit`, `POST /referral/admin/rewards/:id/{approve|reject|mark-credited|check-status|retry}`
Auth: `POST /login {identifier, password}` (`email` still accepted), `POST /create {..., phone_number, referral_code?}`
