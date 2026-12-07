# Shop Book API (for the frontend)

The contract between the Shop Book server and the phone app. **The app uses only what this file lists.** It is written by the backend project as each server task is built, and copied unchanged into the frontend project after every backend task. If this file and a plan disagree about a request or response, this file wins (and the plan is corrected).

---

## Changes

Newest first.

- **BE17 (Support tools and error monitoring):** `GET /api/health`'s **`version`** is now the release version set when the server is deployed (`APP_VERSION`; until it's set, the server's own version, `0.1.0`). Show it in Help and include it in "Report a problem". Server errors now also go to error monitoring, **without personal data**: only the request ID (`X-Request-Id`, the same reference a 500 shows), the route, and user, business and phone IDs. Nothing else changed for the app: no new endpoint, field, error code or sync operation (the support tools are command-line scripts on the developer's laptop, never endpoints).
- **BE16 (Practice shop, Epic 0 AC40):** new endpoints **`POST /api/practice/open`** (any member) and **`POST /api/practice/reset`** (owner). `me.businesses[]` gains **`practiceNumber`**. **Every push and pull of the practice shop must send `practiceNumber`**; an old one answers the new **`409 PRACTICE_RESET`** (clear the practice shop's records on this phone and start again). **The app must never open WhatsApp or SMS for the practice shop**: show a preview instead. Real businesses sync exactly as before. See "Practice shop".
- **After a business is deleted (BE15, clarified 4 Dec 2026):** what phones see once a closed business has been deleted (`404 NOT_FOUND` everywhere, gone from `me.businesses[]`), and exactly when the app may erase its local data: see "After a business is deleted". No change to the server.
- **BE15 (Download records, close a business):** new endpoints **`GET /api/export/:kind.csv`** (owner: `products`, `customers`, `sales`, `repayments`, `expenses`; CSV files for Excel, amounts as plain numbers with the currency in the column heading), **`POST /api/business/close`** (owner: current password and the business's name typed again; staff lose access at once; everything is deleted after 30 days) and **`DELETE /api/business/close`** (owner: cancel within the 30 days). `me.businesses[]` gains **`closesOn`**. While a business is closing, its **owner** may still use the export, the cancel and `GET /api/auth/me`; everything else answers `403 BUSINESS_CLOSING`, as before. New error code: `409 NOT_CLOSING`.
- **Refunds to check: the amount (30 Nov 2026):** a correction now keeps **`refundExcessMinor`**: how much of its money back was **beyond the rules** (more than was paid for that sale, less earlier refunds) when it arrived; at most its own `refundMinor`, `0` when it wasn't over, `null` for corrections saved before this change. **Owner and manager only:** in the `correction` pull row (not in an associate's) and in `GET /api/reports/day`'s `toCheck` entries for corrections (with `saleId`, `refundMinor` and `refundMethod`). Show it with the flag: "Refund to check: GH₵ 100.00 more cash was given back than was paid for sale K7M-0042". No change to `correction.create`'s payload.
- **BE12 (Daily summary and closing the day, Epic 6):** **the day rule** (below), with shared test fixtures the app's own copy must pass: the phone works out Today and the expected money per payment method **offline**, so a manager can close the day without a connection. New sync operation **`dayClose.create`** (owner and manager): what was counted per payment method, what the phone expected, the optional **"Change I started with"** (cash only), and a reason for any difference. Closing the same day again names the close it replaces with a reason; two phones closing the same day offline are **both kept** (the second becomes the later close, flagged `closedTwice`). New pull row type **`dayClose`** (owner and manager). New endpoint **`GET /api/reports/day?date=`** (owner and manager; profit and write-offs owner only): any day's figures, its closes, records that arrived after closing, price changes and things to check. **`afterDayClose` is now set** on sales, corrections, repayments (new in their flags) and expenses that arrive after their day was closed. New enums: close difference `reason`, day-close flag, things-to-check `type`. No new rejection codes.
- **BE11 (Expenses, Epic 6b):** new sync operations **`expenseCategory.upsert`** (every role **adds**; owner and manager **edit**; same names are a warning, `EXPENSE_CATEGORY_DUPLICATE`) and **`expense.create`** (every role; owner and manager **reverse** one in full with `correctsExpenseId` and a reason, once only, never of a reversal). An optional **`spentOn`** date (today or up to 7 days back) sets the expense's business day. New pull row types **`expenseCategory`** (everyone) and **`expense`** (owner and manager: all, with reversals; an associate: their own, never a reversal), each `expense` row with its **`businessDate`** for the day's figures. New enums: expense flags. No new rejection codes.
- **Repayments over what's owed (wording, 29 Nov 2026):** the app **warns and confirms**, never blocks, when a repayment is more than the phone shows owed (as for taking stock out). No change to `repayment.create` itself: the server already accepted it, kept the extra as credit and flagged it `overpaid`.
- **BE10 (returning exchanged goods, 25 Nov 2026):** an item coming back in `correction.create` may name **`exchangeItemId`** (an item that went out in an earlier exchange of the same sale) instead of `saleItemId`: the bag a customer got in an exchange can be returned later, by the same rules (capped by what went out, valued at the price it went out at, the return period counted from the exchange). A sale's debt now includes the credit part of its exchanges, so a return takes that off first. `correction` row items gain **`originalCorrectionItemId`**.
- **BE10 Part B (Exchanges):** `correction.create` now also takes **`type: "exchange"`**: items come back from one sale (as for a return) and **`outItems`** go out, priced like a sale's lines (the version the phone used, the original sale's retail or wholesale choice, a changed price needs a note; the server sets the cost). If what goes out is worth more, the customer pays the difference now (**`extraPaidMinor`**, `extraPaidMethod`) and/or on credit (**`extraCreditMinor`**: a new debt for the customer); if it's worth less, the difference is settled exactly like a return. New stock movement types in use: `exchange_in`, `exchange_out`. Correction flags gain `belowZeroOnArrival`, `belowCost` (owner only), `olderPrice` and `roundedLine` for items going out. The customer history gains **`exchange`** entries. No new error codes (`PRICE_VERSION_MISMATCH` and `UNKNOWN_PRICE_VERSION` now also apply to `outItems`).
- **BE10 Part A (Returns):** new sync operation **`correction.create`** with `type: "return"` (every role; associates only on **their own** sales): items come back from one sale, each naming its exact sale line, back in stock or damaged. The server works out the value and the debt part, and checks that the parts add up exactly. Never refused for what happened at the stall: money back beyond the rules is saved and flagged **`refundCheck`**, a return of **more than was sold** (two phones offline) is saved and flagged **`overReturn`**, a late one **`afterReturnPeriod`**. New pull row type **`correction`** (owner and manager: all; an associate: those they recorded **or** that correct their own sales). `stockMovement` rows (owner and manager) gain **`correctionId`**. The customer history gains **`return`** entries. New push rejection code: `CORRECTION_TOTALS_MISMATCH`. New enums: correction `reason`, item `condition`, correction flags. Exchanges come in Part B.
- **BE13 (Reminders, Epic 5):** **"Remind today" works offline**: the app builds it from pulled rows with **the reminder rule** (below), with shared test fixtures the app's own copy must pass. New sync operation **`reminder.record`** (owner and manager): "the Send button was tapped" on a reminder. New pull row type **`reminder`** (owner and manager only). The `customer` row gains **`remindersPausedUntil`** (owner and manager only; not in associates' rows), set with `customer.upsert` (owner and manager: pause reminders for an agreed payment plan). New endpoint **`GET /api/reports/reminders`** (owner and manager): the same list worked out on the server, as a check.
- **Team names and taking stock out (17 Nov 2026):** new pull row type **`teamMember`** (owner and managers only): `userId`, `name`, `role`, `active` for everyone who has **joined** the business (never a pending invitation), so the app can show who recorded what. Never a phone number or email. For the owner, a person's `membership` and `teamMember` rows come with the **same `serverSeq`**: a row is identified by its type and ID, not by its number alone. **Taking stock out never blocks** (owner's decision): if a removal is more than the phone shows, the app warns ("This phone shows only 3 in stock. Take out 5 anyway?") and saves when the person confirms; the server already accepts it and flags `belowZeroOnArrival`. No change to `stock.create` itself.
- **BE6.5 (Product photos):** new endpoints **`PUT /api/photos/:photoId`** (owner and manager: upload a photo's bytes; signed) and **`GET /api/photos/:photoId`** (every member: the photo back, cacheable for a year). `product.upsert` gains **`fields.photoId`** (UUID or `null`; may name a photo **not uploaded yet**), and the `product` pull row gains **`photoId`**. A photo change is an ordinary product edit (new `version`). New error codes: `PHOTO_TYPE_NOT_ALLOWED` (415), `PHOTO_TOO_LARGE` (413), `PHOTO_HAS_METADATA` (415), `PHOTO_ID_TAKEN` (409), `PHOTO_STORAGE_UNAVAILABLE` (503). See **Product photos** for how the app resizes, strips and uploads them, and when to upload again.
- **Product name (11 Nov 2026):** the product is now called **Tabova**. Text from the server that names it now says "Tabova" instead of "Shop Book": the privacy notice and terms in `GET /api/legal/current` (`version` stays `"1"`: nobody is asked to accept again), the account emails, and the messages of `403 ORIGIN_REQUIRED` and `403 RESET_NOT_ALLOWED`. No field, code or endpoint changed. ("Shop Book" elsewhere in this file is the working name.)
- **BE9 (Customers, credit and repayments):** `customer.upsert` now **edits** too (owner and manager; credit limit owner only; can't hide a customer who owes: `CUSTOMER_OWES`), customer names up to **80** characters, and a `CUSTOMER_PHONE_DUPLICATE` **warning** (never an error) in `result.warnings`. New sync operations **`repayment.create`** (every role; more than owed is saved and flagged `overpaid`; a switched-off method is saved and flagged `methodDisabled`), **`debtWriteOff.create`** (owner) and **`openingDebt.create`** (owner and manager), each with its **reversal** (the same type with `corrects…Id`, `customerId` and a reason; once only: `ALREADY_REVERSED`; never of a reversal: `CANNOT_REVERSE_A_REVERSAL`). Pull row types **`repayment`** (associates: their own, no reversals), **`debtWriteOff`** and **`openingDebt`** (owner and manager). `customer.balanceMinor` can now be **below zero** (in credit). New endpoint **`GET /api/customers/:customerId/history`** (owner and manager; needs internet). New push rejection codes: `CUSTOMER_OWES`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`. **Removed:** the BE4.5 check `PAYMENT_METHOD_NOT_ENABLED` (never sent to the app): a switched-off method is now saved and flagged, an unknown one rejected `PAYMENT_METHOD_UNKNOWN`.
- **BE8 (Sales):** sync operations **`sale.create`** (every role) and **`customer.upsert`** (create only for now; every role), pull row types **`sale`** (with its lines and payments inside; **associates receive only their own sales**; `unitCostMinor` and the `belowCost` flag owner only) and **`customer`** (everyone), **the sale rule** (line totals rounded to the nearest minor unit, halves up; set price from the version used) with shared test fixtures, sale flags (`belowZeroOnArrival`, `clockSkew`, `overCreditLimit`, `afterDayClose`, `belowCost`, `olderPrice`, `roundedLine`, `methodDisabled`), `saleId` in the owner's and managers' `stockMovement` rows. The first sale sets `localeLocked`. New push rejection codes: `SALE_TOTALS_MISMATCH`, `PRICE_VERSION_MISMATCH`, `UNKNOWN_PRICE_VERSION`, `RECEIPT_NUMBER_TAKEN`, `RECEIPT_NUMBER_INVALID`, `PAYMENT_METHOD_UNKNOWN`. New enums: `priceType`, sale flags.
- **BE7 (Stock):** sync operations **`stock.create`** (opening, restock, removal) and **`stockCount.create`** (owner and manager; associates `FORBIDDEN`), pull row types **`stockMovement`** and **`stockCount`** (everyone; associates get only the fields the stock rule needs), **the stock rule** (stock on hand, a count's difference, "check this count") with shared test fixtures, movement `flags` (`belowZeroOnArrival`, `clockSkew`), product fields `lowStockLevelUnits` and `lowStockWarnings`. New push rejection codes: `SIZE_HAS_STOCK` (removing a size that still has stock), `UNIT_LOCKED` (switching between yards and other units once there's stock). New enums: stock movement `type`, removal `reason`, count `reason`.
- **BE6 (Products, sizes and prices):** sync operations **`product.upsert`** and **`size.upsert`** (owner and manager; cost prices owner only), pull row types **`product`** and **`size`** (everyone; **`costMinor` only in the owner's rows**, absent for everyone else), push results with **`warnings`** (`WHOLESALE_ABOVE_RETAIL`, `BELOW_COST` for the owner only, `PRODUCT_NAME_DUPLICATE`, `SIZE_LABEL_DUPLICATE`: never errors), new endpoint **`GET /api/products/:productId/history`** (owner and manager), and **`sizeRanges`** in `GET /api/reference`. New push rejection codes: `NOT_FOUND`, `ID_TAKEN`, `SIZES_NOT_ALLOWED`. New enums: product `type`, `unit`.
- **BE5.5 (Sync torture test):** no change to any endpoint, operation or row type. The server's sync is now tested under repeats, lost answers, failures halfway through a batch, deadlocks, wrong phone clocks and five phones at once. What the app must do is unchanged: keep each operation's `opId` until it gets `saved`, `duplicate` or `rejected`; on a lost answer or a 5xx, send the same operations again as a **new signed request** (new nonce); on `CLOCK_OUT_OF_RANGE`, correct the clock from `X-Server-Time` and retry.
- **BE5 Part B (Sync):** `POST /api/sync/push` and `GET /api/sync/pull`, the first sync operation **`settings.update`**, the pull row types `settings`, `location`, `membership` and `device` (memberships and devices to the owner only). Per-operation results `saved`, `duplicate`, `rejected` (codes `INVALID_PAYLOAD`, `UNKNOWN_OPERATION`, `OP_ID_CONFLICT`, `FORBIDDEN`, `VALIDATION_FAILED`). Sync is limited to 120 requests per 15 minutes per person. Every synced row has a `serverSeq`; team, phone and settings changes made through other endpoints also appear in the pull.
- **BE5 Part A (Phones and signed requests):** **every business endpoint is now signed** with the phone's own key (four headers: `X-Device-Id`, `X-Signed-At`, `X-Nonce`, `X-Signature`; exact text in Conventions), except the two registration endpoints. Every response carries **`X-Server-Time`**. New endpoints: `POST /api/devices/challenge`, `POST /api/devices` (register this phone: password + signed challenge), `GET /api/devices`, `DELETE /api/devices/:deviceId` (owner). Removing a member now also revokes their phones for that business. New error codes: `DEVICE_NOT_REGISTERED`, `DEVICE_REVOKED`, `DEVICE_SIGNATURE_INVALID`, `CLOCK_OUT_OF_RANGE`, `NONCE_REUSED`, `CHALLENGE_INVALID`, `DEVICE_KEY_INVALID`, `DEVICE_ID_TAKEN`, `DEVICE_ALREADY_REVOKED`; `RATE_LIMITED` also when a phone is locked after failed signatures.
- **BE4.5 (International-ready, Ghana first):** money is described in **minor units** of the business's currency (field names end in `Minor`; GHS has 2 decimals, so `12000` = GH₵ 120.00): format it with the business's `currency` rules, not `Intl.NumberFormat`. Phone numbers are **E.164** (`+233…`). Business dates use the **business's time zone**. `language` is an open list of supported tags (launch `en`, `tw`) from the new **`GET /api/reference`** (countries, currencies, languages, payment methods with their names: mobile money is "MoMo" in Ghana). `me.businesses[]` gains `country`, `currency`, `timezone`, `defaultLanguage`, `paymentMethods`, `localeLocked`. Sign-up takes an optional `country` (default `GH`, the only one at launch); sign-in, forgot password and change phone take an optional `country` for reading local numbers. New endpoint `PATCH /api/business/locale` (owner) and error `409 CURRENCY_LOCKED`. The phone `VALIDATION_FAILED` message is now "Enter a valid mobile number, for example 024 123 4567."
- **BE4 (Isolation):** no change to any endpoint. Tests now prove that every business endpoint answers another business's IDs exactly like unknown ones (`404 NOT_FOUND`, same body), and the database refuses cross-business references.
- **BE3 (Team):** the **`X-Business` header** (required on every business endpoint), the team endpoints (`GET`/`POST /api/team`, `PATCH`/`DELETE /api/team/:membershipId`, `POST /api/team/:membershipId/reset-password`), **invitations** for people who already have an account (`me.invitations`, `POST /api/auth/invitations/:membershipId/accept` and `…/decline`). `PASSWORD_CHANGE_REQUIRED` now also applies to `confirm-email/send`, `me/phone`, `me/email`. New error codes: `BUSINESS_REQUIRED`, `ACCESS_REMOVED`, `BUSINESS_CLOSING`, `FORBIDDEN`, `PASSWORD_CHANGE_REQUIRED`, `ALREADY_MEMBER`, `ALREADY_INVITED`, `MEMBER_REMOVED`, `OWNER_CANNOT_CHANGE`, `RESET_NOT_ALLOWED`. New enum: member `status`.
- **BE2 (Accounts):** sign-up (business name, owner, first shop), sign-in by phone number or email, sign-out, the session cookie (idle 30 days, absolute 90 days), `GET`/`PATCH /api/auth/me`, change password, terms (`GET /api/legal/current`, accept-terms, `403 TERMS_REQUIRED`), confirm email and "Send the link again", forgot and reset password, change phone number and email. New error codes: `VALIDATION_FAILED`, `ORIGIN_REQUIRED`, `NOT_SIGNED_IN`, `WRONG_LOGIN`, `WRONG_PASSWORD`, `TERMS_REQUIRED`, `TERMS_VERSION_MISMATCH`, `PHONE_TAKEN`, `EMAIL_TAKEN`, `INVALID_TOKEN`, `NOTHING_TO_CONFIRM`, `EMAIL_NOT_SENT`, `TRY_AGAIN`. New enums: `language`, `role`, business `status`. Email links open the app at `/confirm-email?token=…` and `/reset-password?token=…`.
- **BE1 (Project setup):** first version. Conventions (base path, `X-Requested-With`, `Origin`, `X-Request-Id`, money, quantities, times, IDs, body limit), the error format and the first error codes (`NOT_FOUND`, `CSRF_HEADER_MISSING`, `ORIGIN_NOT_ALLOWED`, `INVALID_JSON`, `INVALID_REQUEST`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `INTERNAL_ERROR`), and `GET /api/health`. Not there yet: sign-in and the session cookie (BE2), `X-Business` (BE3), device signing headers and `X-Server-Time` (BE5).

---

## Conventions

### Base path

Every endpoint is under **`/api`** on the app's own address. In production the app on Vercel rewrites `/api/*` to the server; locally the Vite proxy forwards `/api` to the server. Always call relative paths (`/api/health`), never the server's own address.

### Request headers

| Header | When | Value |
|---|---|---|
| `X-Requested-With` | **Every** `POST`, `PUT`, `PATCH` and `DELETE` | Exactly `XMLHttpRequest`. Without it the server answers `403 CSRF_HEADER_MISSING`. Send it on every request from the shared API helper; it's harmless on `GET`. |
| `Content-Type` | Requests with a body | `application/json` |
| `X-Business` | **Every business endpoint** (marked "Business" below) | The ID of the business this request is for, from `me.businesses[].id` (the open business on the phone). Missing → `400 BUSINESS_REQUIRED`; a business the person isn't in → `404 NOT_FOUND`. The server only uses it to choose among the person's own memberships and re-reads their role every time. |
| `Origin` | Sent by the browser itself | Must be the app's own address. A request whose `Origin` is another website is refused with `403 ORIGIN_NOT_ALLOWED`. The app doesn't set this header. |

`fetch` options for every request: `credentials: "include"`, so the session cookie is sent.

### The session (sign-in)

- Signing up or signing in sets a cookie named `sb_session`: **HTTP-only** (the app's JavaScript can't read it and never needs to), `SameSite=Lax`, `Path=/api`, `Secure` in production. The app never stores a token itself.
- **Idle limit 30 days:** every successful signed-in request renews it for another 30 days (so daily syncing keeps people signed in).
- **Absolute limit 90 days** after signing in: then the person must sign in again, however active they are.
- Changing a password, phone number or email **ends every other sign-in** of that person at once; the phone that made the change gets a fresh cookie and stays signed in. A password **reset** (from an email link) ends **every** sign-in, including the phone that did it.
- When a session ends, signed-in endpoints answer `401 NOT_SIGNED_IN`. **Keep every local record and the outbox**, keep working offline, and ask the person to sign in again when there's data.
- Signing in on a phone doesn't sign out other phones (staff and owners may use more than one).

### Account endpoints and `Origin`

Sign-up, sign-in, forgot password and reset password must come from the app itself: the browser's `Origin` header must be present **and** be the app's address, otherwise `403 ORIGIN_REQUIRED` / `403 ORIGIN_NOT_ALLOWED`. The browser adds `Origin` to `POST` requests by itself; the app does nothing.

### Response headers

| Header | On | Meaning |
|---|---|---|
| `X-Request-Id` | Every response | A UUID for this request. Keep the one from the **last failed** request: the Help message ("Report a problem") includes it, and it's the same reference a 500 error shows. |
| `Cache-Control: no-store` | Every `/api` response except a photo download | Don't cache API answers (the service worker must never cache `/api`). A photo download (`GET /api/photos/:photoId`) instead says `private, max-age=31536000, immutable`: the bytes of a `photoId` never change. |
| `X-Server-Time` | Every response | The server's clock, integer milliseconds since 1970 (UTC). Keep `offset = X-Server-Time − Date.now()` (update it from every response) and sign with `Date.now() + offset`, so a phone set to the wrong time still signs correctly. |

### Phones and signed requests

Each phone registers **once per business** it works in (the real business and its practice shop are two registrations, with two device codes and two receipt counters), with its **own key pair**:

1. Make the key with Web Crypto: `crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])`. The private key is **not extractable**; keep the `CryptoKey` in that business's local database. Make a new device ID with `crypto.randomUUID()`.
2. `POST /api/devices/challenge` → `{ challenge }`.
3. Sign the challenge **text** (its UTF-8 bytes) with the private key, and `POST /api/devices` with the device ID, a name, the public key (`exportKey("jwk", publicKey)`: `kty`, `crv`, `x`, `y`), the challenge, its signature and the person's current password. Keep the returned `deviceCode` (it starts every receipt number, e.g. `K7M-0042`).

From then on **every business endpoint is signed** (each endpoint below says "Signed: yes"). Add these four headers to the request:

| Header | Value |
|---|---|
| `X-Device-Id` | This phone's device ID for this business (lowercase UUID). |
| `X-Signed-At` | Server-corrected time: `Date.now() + offset`, integer milliseconds. |
| `X-Nonce` | 16 random bytes (`crypto.getRandomValues`) in base64url (22 characters). A new one for **every** request, retries included. |
| `X-Signature` | The signature, base64url. |

**The exact text that is signed:** these seven items, each on its own line, joined with `\n` (no trailing newline), as UTF-8:

1. the method in capitals (`GET`, `POST`, `PATCH`, `DELETE`);
2. the path **and query string exactly as sent** (no decoding, no re-ordering), e.g. `/api/sync/pull?since=120&limit=500`;
3. the SHA-256 of the **exact body bytes sent**, lowercase hex (for no body, the hash of zero bytes: `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`). Turn the body into a string **once**, hash that string and send that same string;
4. the device ID (lowercase);
5. the business ID (lowercase, the same as `X-Business`);
6. the `X-Signed-At` value;
7. the `X-Nonce` value.

Sign it with `crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, bytes)` (that gives the 64-byte IEEE P1363 form the server expects) and send it base64url (no padding).

Example (made-up values) for `GET /api/devices`:

```text
GET
/api/devices
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c
8a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d
1794045600000
q9X2bY7mL0pQ4sTvW1zR3A
```

The server checks, after the sign-in and the business (`X-Business`): the device is this person's in this business and active, the time is within 5 minutes of its clock, the signature, and that the nonce is new. **What to do with each answer:** see `DEVICE_NOT_REGISTERED`, `DEVICE_REVOKED`, `DEVICE_SIGNATURE_INVALID`, `CLOCK_OUT_OF_RANGE` and `NONCE_REUSED` in Errors.

**Honest limits** (say so in Help, don't over-promise): the key can't be copied off the phone, so a stolen sign-in cookie is useless elsewhere. It does **not** stop malicious script inside the app from using the key; the app's strict Content-Security-Policy is what prevents that.

### Data formats

- **Money:** whole **minor units** of the business's currency, as integers. Field names end in `Minor` (`amountMinor`, `retailMinor`…). The business's `currency` (in `me.businesses[]`) says how to write it: for GHS `{ "symbol": "GH₵", "minorUnits": 2, "symbolPosition": "before", "symbolSpace": "\u00a0", "decimalSeparator": ".", "groupSeparator": "," }`, so `12000` → "GH₵ 120.00" and `120050` → "GH₵ 1,200.50" (non-breaking space after the symbol; a negative amount gets "-" in front: "-GH₵ 5.00"). **Format it with the app's own helper from these rules, not `Intl.NumberFormat`**, so every phone shows exactly the same. Never decimals or floating point; a typed "120.5" becomes `12050` by reading the digits.
- **Phone numbers:** always **E.164** in answers (`+233241234567`). Show them in the country's local form (`024 123 4567` in Ghana: the trunk prefix `0` + the national number, from `GET /api/reference`). WhatsApp links use E.164 without the `+` (`https://wa.me/233241234567`). When sending a phone number the person typed in local form, the business's country is used, or on the sign-in/sign-up screens the optional `country` field (default `GH`).
- **Languages:** tags from `GET /api/reference` (`en`, `tw` at launch). Any text not translated yet is shown in English.
- **Quantities:** whole **units** as integers, with the product's `unitScale` (1, or 2 for products sold by the yard: `5` units = "2.5 yards").
- **Times:** UTC ISO 8601 strings (`"2026-11-01T09:30:00.000Z"`). **Business dates** (a day in the shop) are `YYYY-MM-DD` in the **business's time zone** (`me.businesses[].timezone`, IANA, e.g. `Africa/Accra`).
- **IDs:** UUIDs (lower case), made on the phone with `crypto.randomUUID()` for records the phone creates.
- **JSON:** request and response bodies are JSON objects.

### Limits

- Request body: at most **1 MB** (larger: `413 PAYLOAD_TOO_LARGE`). A photo upload: at most **300 KB** (larger: `413 PHOTO_TOO_LARGE`).
- Rate limits: given per endpoint below; over the limit the answer is `429 RATE_LIMITED` with a `Retry-After` header (seconds).

---

## Errors

Every error has this shape (`fields` only when there are per-field messages for a form):

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Not found",
    "fields": { "name": "Enter a name." }
  }
}
```

Decide what to do from **`code`** (stable), never from `message` (wording may change; the app shows its own translated text for each code).

| Code | HTTP | Meaning | What the app should do |
|---|---|---|---|
| `NOT_FOUND` | 404, or (push result) | No such endpoint, or a record that doesn't exist **or belongs to another business** (the server never says which). As a push result: the operation names a product, size, customer, shop or record (to reverse) the server doesn't have in this business (for example an edit sent without its create). | Treat as a bug for endpoints; for a record, show "Not found". Don't retry. In a push: "Needs attention". |
| `CSRF_HEADER_MISSING` | 403 | A `POST`/`PUT`/`PATCH`/`DELETE` without `X-Requested-With: XMLHttpRequest`. | App bug: the shared API helper must always send it. Don't retry. Report via Help. |
| `ORIGIN_NOT_ALLOWED` | 403 | The browser said the request came from another website. | Shouldn't happen from the app; don't retry. Report via Help. |
| `INVALID_JSON` | 400 | The body isn't valid JSON. | App bug; don't retry. |
| `INVALID_REQUEST` | 400 | The body couldn't be read (unsupported encoding or character set). | App bug; don't retry. |
| `PAYLOAD_TOO_LARGE` | 413 | The body is over 1 MB. | Send smaller batches (sync pushes stay well under it at 200 operations). |
| `RATE_LIMITED` | 429 | Too many requests of this kind, or this phone is **locked for 15 minutes** after 20 failed signatures in 15 minutes (the owner sees it in the phone list). `Retry-After` says how many seconds to wait. | Wait and retry later; show a message only if it's a person's action (for example sign-in). |
| `VALIDATION_FAILED` | 400 | One or more fields are missing or wrong. `fields` maps each field name to a message (e.g. `{ "phone": "Enter a valid mobile number, for example 024 123 4567." }`). | Show each message under its field (translate by field and context); let the person correct it. Don't retry unchanged. |
| `ORIGIN_REQUIRED` | 403 | An account endpoint (sign-up, sign-in, forgot/reset password) was called without the browser's `Origin` header. | Shouldn't happen from the app (browsers send it). Report via Help. |
| `NOT_SIGNED_IN` | 401 | No sign-in, or it has ended (30 days unused, 90 days old, password/phone/email changed elsewhere, or signed out). | **Keep all local data and the outbox.** Show the sign-in screen when online; selling continues offline meanwhile. |
| `WRONG_LOGIN` | 401 | Sign-in failed. Always the same message, whatever was wrong: "Wrong phone number, email or password." | Show the message; let the person try again or use **Forgot password?**. |
| `WRONG_PASSWORD` | 400 | The **current** password given for a change (password, phone, email) is wrong. `fields.currentPassword` is set. | Show it under the current-password field. |
| `TERMS_REQUIRED` | 403 | The person hasn't accepted the current privacy notice and terms. | Show the terms screen (`GET /api/legal/current`), then `POST /api/auth/accept-terms`, then repeat the request. |
| `TERMS_VERSION_MISMATCH` | 409 | The terms version sent isn't the current one (they changed since the app loaded them). | Load `GET /api/legal/current` again, show them, and ask again. |
| `PHONE_TAKEN` | 409 | That phone number already belongs to an account. `fields.phone` (sign-up) or `fields.newPhone` (change phone). | Show under the field: "This phone number already has an account." Suggest signing in instead (sign-up). |
| `EMAIL_TAKEN` | 409 | That email already belongs to an account. `fields.email` (sign-up) or `fields.newEmail` (change email); no `fields` when confirming a change link. | Show the message; ask for another email. |
| `INVALID_TOKEN` | 400 | The link (confirm or reset) is unknown, already used, expired, or replaced by a newer one. | Show "This link has expired or has already been used." with a way to ask for a new one. |
| `NOTHING_TO_CONFIRM` | 409 | "Send the link again" when the email is already confirmed (or there's no email). | Refresh `GET /api/auth/me` and hide the notice. |
| `EMAIL_NOT_SENT` | 502 | "Send the link again" couldn't send the email (in the error format, unlike a hosting 502). | Show "Couldn't send the email. Try again later." Nothing was lost. |
| `TRY_AGAIN` | 503 | The database was busy (a lock conflict) even after retrying. In the error format, unlike a hosting 503. | **Temporary:** wait a moment and try again. Nothing was saved. |
| `BUSINESS_REQUIRED` | 400 | A business endpoint was called without `X-Business`. | App bug: the shared API helper must always send the open business's ID. |
| `ACCESS_REMOVED` | 403 | The person was removed from this business (or declined its invitation). | **Wipe that business's local database** (outbox included) and explain "You no longer have access to [business]". Other businesses on the phone are untouched; the person stays signed in. |
| `BUSINESS_CLOSING` | 403 | The owner has asked to close this business (BE15): every business endpoint answers this, except, **for the owner only**, `GET /api/export/:kind.csv` and `DELETE /api/business/close` (and `GET /api/auth/me`, which isn't a business endpoint). Also: closing a business that's already closing. | Stop syncing it; **keep the local data and the outbox** (the owner may cancel). Owner: show the "Closing on [closesOn]" screen with **Cancel closing** and **Download my records**; staff: "This business has been closed by the owner." |
| `NOT_CLOSING` | 409 | Cancel closing, but the business isn't closing (already cancelled, perhaps on another phone). | Refresh `GET /api/auth/me`. |
| `PRACTICE_RESET` | 409 | Practice shop only: it was reset, so this phone's practice records are from before. Nothing in the request was saved. | Clear the practice shop on this phone and start again (see "Practice shop", "After a reset"). Never touch another business's data. |
| `FORBIDDEN` | 403 | This person's role in this business can't do that, or it can't be done in the practice shop. | Show "Your role can't do this." Hide the action for that role. Don't retry. |
| `PASSWORD_CHANGE_REQUIRED` | 403 | The person still has a temporary password (first sign-in, or the owner reset it). | Show "Choose your own password" (`POST /api/auth/change-password`), then repeat. |
| `ALREADY_MEMBER` | 409 | The phone number belongs to someone already in this team. | Show "This person is already in your team." |
| `ALREADY_INVITED` | 409 | That person already has a pending invitation to this business. | Show "This person has already been invited." |
| `MEMBER_REMOVED` | 409 | The membership has ended (removed, declined or cancelled). | Refresh the team list. |
| `OWNER_CANNOT_CHANGE` | 409 | The owner's own membership can't be changed, removed or reset from the team screen. | Don't offer these actions on the owner's row. |
| `RESET_NOT_ALLOWED` | 403 | The owner tried to reset the password of someone who also belongs to another business. | Show "This person also uses Tabova with another business. They can reset their password by email, or ask for help." |
| `CURRENCY_LOCKED` | 409 | The business already has money records, so its country, currency and time zone can't change. | Show "These can't change once money has been recorded." Hide the edit once `localeLocked` is `true`. |
| `DEVICE_NOT_REGISTERED` | 403 | This phone isn't registered for this person in this business (no or unknown `X-Device-Id`, storage cleared, reinstalled). | Register this phone again (`POST /api/devices/challenge`, then `POST /api/devices`, asking for the password), then repeat the request. Keep the outbox. |
| `DEVICE_REVOKED` | 403 | The owner removed this phone (lost or stolen), or the person was removed from the business. | **Wipe that business's local database** (outbox included) and explain "This phone was removed from [business]". The person can sign in and register again on a new phone (a new device). |
| `DEVICE_SIGNATURE_INVALID` | 401 | The signature doesn't match (wrong key, or the request changed after signing). | App bug or a lost key: re-check how the text is built. If the key is gone (storage cleared), register again. Don't retry the same request unchanged. |
| `CLOCK_OUT_OF_RANGE` | 401 | `X-Signed-At` is more than 5 minutes from the server's clock. | Update the offset from this answer's `X-Server-Time` and retry **once** with a new nonce. |
| `NONCE_REUSED` | 401 | This nonce was already used (a replayed or duplicated request). | Retry with a new nonce (the operation itself is safe to retry: `opId` stops duplicates). |
| `CHALLENGE_INVALID` | 400 | Registering: the challenge is unknown, already used or older than 5 minutes. | Ask for a new challenge and register again. |
| `DEVICE_KEY_INVALID` | 400 | Registering: the public key isn't a valid P-256 key, or the challenge wasn't signed by it. | App bug: re-check the key export and the signature. |
| `DEVICE_ID_TAKEN` | 409 | Registering: this device ID is already registered (a phone never swaps its key). | Make a **new** device ID (and key) and register again. |
| `DEVICE_ALREADY_REVOKED` | 409 | The owner tried to revoke a phone that's already revoked. | Refresh the phone list. |
| `INVALID_PAYLOAD` | (push result) | An operation or its payload is malformed. `fields` says where. Nothing was stored for it. | "Needs attention": app bug. A corrected operation may reuse the same `opId`. |
| `UNKNOWN_OPERATION` | (push result) | The operation `type` doesn't exist (yet). | "Needs attention": app bug or an app newer than the server. |
| `ID_TAKEN` | (push result) | A **new** product or size was sent with an ID that's already used (in practice never, with `crypto.randomUUID()`). Nothing applied. | "Needs attention": app bug. Make a new ID for the record. |
| `SIZE_HAS_STOCK` | (push result) | A size that still has stock (above or below zero) can't be removed. `message` and `fields.isActive`: "This size still has 3 in stock." | Show the message; offer to remove the stock or count it first. |
| `UNIT_LOCKED` | (push result) | A product with stock records can't switch between yards and another unit (stored quantities would change meaning). | Show the message; the person can add a new product instead. |
| `SIZES_NOT_ALLOWED` | (push result) | A size for a fabric product, or a product with sizes changed to fabric. | "Needs attention" with "Fabric has no sizes." |
| `SALE_TOTALS_MISMATCH` | (push result) | A sale's line total, subtotal, paid or credit isn't what the sale rule gives (`fields` names it and the expected value). Nothing saved. | "Needs attention": app bug (the app must use the sale rule exactly). |
| `PRICE_VERSION_MISMATCH` | (push result) | A line's `setPriceMinor` isn't the set price of the version it names (`fields.items.N.setPriceMinor`). | "Needs attention": app bug. |
| `UNKNOWN_PRICE_VERSION` | (push result) | A line names a product or size version the server never issued, or an `editOpId` it never accepted for that product or size. | "Needs attention". If the edit it names was rejected, fix that first. |
| `RECEIPT_NUMBER_TAKEN` | (push result) | This receipt number is already used in the business (by a sale, correction or repayment). | "Needs attention": app bug in the receipt counter. Show "This receipt number was already used." |
| `RECEIPT_NUMBER_INVALID` | (push result) | The receipt number doesn't start with this phone's `deviceCode` for this business. | "Needs attention": app bug (each business on the phone has its own code and counter). |
| `PAYMENT_METHOD_UNKNOWN` | (push result) | A payment method code that doesn't exist at all. (A known method the business has switched off is **saved and flagged** `methodDisabled`, never rejected.) | "Needs attention": app bug. |
| `CORRECTION_TOTALS_MISMATCH` | (push result) | A correction's `valueInMinor` or `debtReducedMinor` isn't what the server works out, or money back, credit and no refund are more than the value (`fields` names it and the expected value). Nothing saved. | "Needs attention": app bug (the app must use the settlement rule exactly). |
| `CUSTOMER_OWES` | (push result) | A customer who owes (or is owed) money can't be hidden. `message` and `fields.isHidden`: "Ama still owes GH₵ 120.00." / "The shop still owes Ama GH₵ 20.00." | Show the message; offer the customer's page instead. |
| `ALREADY_REVERSED` | (push result) | This repayment, write-off or debt brought forward has already been reversed (once only). | Refresh the history; "This was already corrected." |
| `CANNOT_REVERSE_A_REVERSAL` | (push result) | The record named is itself a reversal. A mistaken reversal is fixed by recording the original again as a new record. | Don't offer "Correct" on a reversal. |
| `OP_ID_CONFLICT` | (push result) | This `opId` was already used for a different operation (other device, type or payload). Nothing applied. | "Needs attention" marked "App problem: tell the developer"; include it in the Help message. |
| `PHOTO_TYPE_NOT_ALLOWED` | 415 | The upload isn't a JPEG or WebP, judged from its **bytes** (not the `Content-Type` or the file name). PNG, HEIC, GIF, SVG, animated WebP and JSON are all refused. | App bug: the app must re-save every photo through a canvas as WebP (or JPEG). Don't retry the same bytes. |
| `PHOTO_TOO_LARGE` | 413 | Over **300 KB**, or over **1,600 px** on a side. | App bug: resize to about 600 px and re-encode (quality 0.8 gives 50–80 KB). Don't retry the same bytes. |
| `PHOTO_HAS_METADATA` | 415 | The photo still has **EXIF** or **XMP** data (camera details, GPS position). JFIF headers and colour profiles are fine. | App bug: the photo skipped the canvas re-save. Re-save it and upload again. |
| `PHOTO_ID_TAKEN` | 409 | This `photoId` already has **different** photo bytes. (The same bytes again are a normal repeat: 200.) | Make a **new** `photoId`, upload the photo with it, and send a `product.upsert` with the new ID. |
| `PHOTO_STORAGE_UNAVAILABLE` | 503 | The server couldn't store or read the photo file just now. | **Temporary:** keep the photo and retry later with back-off. |
| `INTERNAL_ERROR` | 500 | Something unexpected went wrong on the server. `message` is "Something went wrong. Reference: \<request id\>". | **Temporary:** keep any unsent records and retry later. Keep the reference (also in `X-Request-Id`) for the Help message. |

Other failures without the error format:

- **Network failure, timeout, or a 502/503/504 without the error format** (from the hosting) (for example while the free server wakes up, which can take up to a minute): **temporary**. Keep everything and retry later with back-off; show "Connecting…", not an error.

---

## Endpoints

Grouped by area as they arrive (accounts, devices, team, sync, reports, export, business, practice). Each endpoint heading is `### METHOD /path`. "Signed" means signed with the device key (see Conventions, "Phones and signed requests"): **every business endpoint** (those needing `X-Business`) is signed, except `POST /api/devices/challenge` and `POST /api/devices`.

**Every business endpoint** can also answer, before anything else and in this order: `401 NOT_SIGNED_IN`, `400 BUSINESS_REQUIRED`, `404 NOT_FOUND` (not a member of that business), `403 ACCESS_REMOVED`, `403 BUSINESS_CLOSING`, `403 PASSWORD_CHANGE_REQUIRED`, `403 TERMS_REQUIRED`; then, for signed endpoints, `403 DEVICE_NOT_REGISTERED`, `403 DEVICE_REVOKED`, `429 RATE_LIMITED` (phone locked after failed signatures), `401 CLOCK_OUT_OF_RANGE`, `401 DEVICE_SIGNATURE_INVALID`, `401 NONCE_REUSED`; then `403 FORBIDDEN` (role not allowed).

### GET /api/health

Is the server running, and can it reach its database? Call it in the background when the app opens, to start waking the free server. FE13's Help message includes `version`.

- **Who:** anyone (no sign-in).
- **Signed:** no.
- **Request:** no body, no special headers.
- **Response 200** (server and database working):

  ```json
  { "status": "ok", "database": "ok", "version": "0.1.0" }
  ```

- **Response 503** (the server is running but can't reach its database):

  ```json
  { "status": "down", "database": "down", "version": "0.1.0" }
  ```

| Field | Type | Values |
|---|---|---|
| `status` | string | `ok` or `down` |
| `database` | string | `ok` or `down` |
| `version` | string | The release version of the server (set when it's deployed, e.g. `0.2.0`; letters, digits, `.`, `-`, `+`, `_`, at most 64 characters). Show it in Help and put it in the "Report a problem" message, with the app's own version. Since BE17; before that, the server's built-in version. |

- **Errors:** none in the error format. A network error or timeout means the server is asleep or unreachable: treat as temporary.
- **Rate limit:** none.
- **Available since:** BE1.

---

### GET /api/reference

The supported countries, currencies, languages and payment methods, with the names to show and the rules to write money and phone numbers. Load it at sign-up (country and language pickers) and keep a copy for formatting.

- **Who:** anyone (no sign-in). **Signed:** no. **Business:** no.
- **Response 200:**

  ```json
  {
    "countries": [{
      "code": "GH", "name": "Ghana", "dialCode": "233", "trunkPrefix": "0", "nationalNumberLengths": [9],
      "currency": "GHS", "timezones": ["Africa/Accra"], "defaultLanguage": "en",
      "paymentMethods": [{ "code": "cash", "name": "Cash" }, { "code": "mobile_money", "name": "MoMo" }]
    }],
    "currencies": [{
      "code": "GHS", "name": "Ghana cedi", "symbol": "GH₵", "minorUnits": 2,
      "symbolPosition": "before", "symbolSpace": " ", "decimalSeparator": ".", "groupSeparator": ","
    }],
    "languages": [
      { "tag": "en", "name": "English", "nativeName": "English", "status": "complete" },
      { "tag": "tw", "name": "Twi", "nativeName": "Twi", "status": "draft" }
    ],
    "paymentMethods": [{ "code": "cash", "name": "Cash" }, { "code": "mobile_money", "name": "Mobile money" }],
    "sizeRanges": [
      { "code": "shoes_eu", "name": "Shoe sizes (30–46)", "forTypes": ["shoes"], "sizes": ["30", "31", "…", "46"] },
      { "code": "clothing_letters", "name": "Clothing sizes (XS–XXXL)", "forTypes": ["clothing"], "sizes": ["XS", "S", "M", "L", "XL", "XXL", "XXXL"] },
      { "code": "children_years", "name": "Children's ages (1Y–12Y)", "forTypes": ["clothing", "shoes"], "sizes": ["1Y", "2Y", "…", "12Y"] }
    ],
    "defaults": { "country": "GH", "language": "en" }
  }
  ```

- A country's `paymentMethods[].name` is what to show **in that country** (mobile money is "MoMo" in Ghana); the top-level list has the general names. A language with `status: "draft"` isn't fully translated: show English for missing texts. At launch there's one country (Ghana), so the country picker can be preselected and hidden.
- **`sizeRanges`** (since BE6): ready-made size ranges for adding a product, in their natural order. The person picks a range and its first and last size (for example shoes 30 to 40); the app makes **one `size.upsert` per size**, with `sortOrder` = its position in the range (0, 1, 2…). Custom sizes ("1Y, 2Y, 3Y") are typed and pushed the same way. `forTypes` says which product types to offer each range for. The server stores only individual sizes; ranges may be added later.
- **Errors:** none. **Rate limit:** none. **Available since:** BE4.5.

### PATCH /api/business/locale

The owner changes the business's country, currency or time zone. Only possible until the business has its first money record (`localeLocked`); after that, `409 CURRENCY_LOCKED`. At launch the only valid values are `GH`, `GHS` and `Africa/Accra`, so the app needn't offer this screen yet.

- **Who:** owner. **Business:** yes (`X-Business`). **Signed:** yes.
- **Request:** `{ "country": "GH", "currency": "GHS", "timezone": "Africa/Accra" }`: at least one. Changing `country` alone also resets the currency, time zone and payment methods to that country's.
- **Response 200:** `{ "country": "GH", "currency": { "code": "GHS", "…": "…" }, "timezone": "Africa/Accra", "localeLocked": false }`. Refresh `GET /api/auth/me` afterwards.
- **Errors:** `409 CURRENCY_LOCKED`, `400 VALIDATION_FAILED` (`fields.country`: not supported; `fields.currency`: not supported; `fields.timezone`: not one of the country's time zones; or nothing to change), plus the business-endpoint errors.
- **Rate limit:** none. **Available since:** BE4.5.

---

### POST /api/business/close

The owner closes the business (Epic 0 AC39, Decision F-23): **staff lose access at once**, and every record (photos included) is **permanently deleted 30 days later**. Until then the owner can download her records and **cancel**. Before this screen, offer **Download my records first**.

- **Who:** owner (others: `403 FORBIDDEN`). **Business:** yes. **Signed:** yes. Online only.
- **Request:** `{ "currentPassword": "…", "confirmName": "Ama Fabrics" }`. `confirmName` is the business name as the owner types it; capitals and extra spaces are ignored.
- **Response 200:** `{ "status": "closing", "closeRequestedAt": "2026-12-01T09:00:00.000Z", "closesOn": "2026-12-31", "emailSent": true }`. The owner is emailed "[Business] will be deleted on [closesOn]…" (`emailSent: false` if it couldn't be sent, `null` with no email; the closing happened either way). Refresh `GET /api/auth/me`.
- **What happens:** every member's next request for this business answers `403 BUSINESS_CLOSING` (their sign-in and their other businesses keep working). The owner's phone shows the closing screen. A practice shop can't be closed this way (`403 FORBIDDEN`).
- **Errors:** `400 WRONG_PASSWORD` (`fields.currentPassword`), `400 VALIDATION_FAILED` (`fields.confirmName`: "Type the business name exactly as it is: Ama Fabrics"), `403 BUSINESS_CLOSING` (already closing), `429 RATE_LIMITED`, plus the business-endpoint errors.
- **Rate limit:** the current-password limit (10 checks per 15 minutes per person, shared with changing password, phone and email). **Available since:** BE15.

#### After a business is deleted

Once the 30 days are over and the deletion has run, **nothing of the business is left** (memberships and phones included), so every business endpoint (push, pull, export…) answers a plain **`404 NOT_FOUND`**, to the owner and staff alike, exactly like a business that never existed. There's no separate "deleted" code. The business **disappears from `me.businesses[]`**; people keep their accounts and sign-ins.

**A `404` alone is never a reason to erase a phone's records.** Erase that business's local database only when **all** of these hold:

1. the phone's last known `closesOn` for it isn't `null`, and today (server-corrected, the business's time zone) is **on or after** it;
2. a **fresh `GET /api/auth/me` answered `200`** (never a cached answer, an error or a timeout) and no longer lists the business;
3. `me.user.id` is **the same person this local database belongs to** (someone else signing in on the phone doesn't list the business either, and must never cause an erase).

This is safe when the deletion runs **late** (it's run by hand: the business is still listed as `closing`, so keep the data) and when the owner **cancelled on another phone** (it's listed as `active` with `closesOn: null`: save that, and sync as usual). Save `closesOn` from every `GET /api/auth/me`.

### DELETE /api/business/close

The owner **cancels closing** within the 30 days: the business is active again and staff get their access back on their next request.

- **Who:** owner. **Business:** yes. **Signed:** yes. Works **while closing** (the one business route besides the export that does).
- **Request:** no body.
- **Response 200:** `{ "status": "active", "closesOn": null }`. Refresh `GET /api/auth/me`, then sync as usual.
- **Errors:** `409 NOT_CLOSING`, plus the business-endpoint errors (`403 BUSINESS_CLOSING` for anyone but the owner).
- **Rate limit:** none. **Available since:** BE15.

---

## Practice shop

A second, separate business where the same team can practise (Epic 0 AC40). It's in `me.businesses[]` with `isPractice: true`, has its own ID (send it as `X-Business`), its own local database, its own device registration and receipt counter, and syncs like any other business. Nothing recorded there reaches the real shop. Show the "PRACTICE" bar on every screen.

- **Never contact anyone from the practice shop.** The app **must not open WhatsApp or SMS** there, for receipts, balances, statements or reminders: show a **preview** of the message instead. Sample customers have no phone number, but someone practising may type a real one. The server never sends emails about a practice shop.
- **The team is a copy** of the real shop's: people added, removed or given a new role there change here at once. Team changes, closing the business and its country or currency are refused here (`403 FORBIDDEN`): hide those screens.
- **It closes with its business** (`403 BUSINESS_CLOSING` for both), comes back if the owner cancels, and is deleted with it.
- **The samples** (names in English): two shoes and a T-shirt with sizes, one fabric by the yard, three customers without phone numbers, and one debt that started 10 days ago, so it shows in "Remind today". The owner's phone list has one revoked phone called "Sample data": leave it out of the list.

**After a reset** (a `409 PRACTICE_RESET`, or your own `POST /api/practice/reset`):

1. In the **practice shop's** local database only, delete every record, the outbox (those records can never be sent) and the cursor. **Keep** the device ID, its key, the device code and the receipt counter.
2. Take the new `practiceNumber` from the reset's answer or a fresh `GET /api/auth/me`.
3. Pull from `since=0`.

### POST /api/practice/open

Opens the practice shop, making it with its samples the first time (More → Practice). Then register this phone there if it isn't yet (`POST /api/devices/challenge` and `POST /api/devices` with the practice shop's ID; needs the password) and sync it.

- **Who:** every member. **Business:** yes: `X-Business` is the **real** business. **Signed:** yes, with this phone's key for the real business. Online only.
- **Request:** no body.
- **Response 201** (made now) or **200** (it existed): `{ "practice": { "businessId": "9c2d…", "practiceNumber": 1 } }`.
- **Errors:** `403 FORBIDDEN` (called for the practice shop itself), plus the business-endpoint errors. **Rate limit:** none. **Available since:** BE16.

### POST /api/practice/reset

Deletes everything recorded in the practice shop (photos too) and loads the samples again, at once and for everyone. The team, phones and settings stay. Ask for confirmation first.

- **Who:** owner. **Business:** yes: `X-Business` is the **real** business. **Signed:** yes, with this phone's key for the real business. Online only.
- **Request:** no body.
- **Response 200:** `{ "practice": { "businessId": "9c2d…", "practiceNumber": 2 } }`: follow "After a reset" with this number.
- **Errors:** `404 NOT_FOUND` (never opened), `403 FORBIDDEN`, `429 RATE_LIMITED`, plus the business-endpoint errors.
- **Rate limit:** 10 per hour per owner. **Available since:** BE16.

---

## Phones (devices)

### POST /api/devices/challenge

Step 2 of registering this phone: a one-time challenge to sign with the phone's new private key.

- **Who:** signed in, a member of the business (own password chosen, terms accepted). **Business:** yes (`X-Business`). **Signed:** no (the phone has no registered key yet).
- **Request:** no body.
- **Response 200:** `{ "challenge": "kM3x…(43 characters)", "expiresAt": "2026-11-08T10:05:00.000Z" }`. Valid **5 minutes**, usable **once**.
- **Errors:** `429 RATE_LIMITED`, plus the business-endpoint errors before the signature.
- **Rate limit:** 20 per hour per person. **Available since:** BE5.

### POST /api/devices

Step 3: registers this phone for this business. The owner is emailed ("A new phone, [name], was added to [business] by [person]"). On a new phone, sign-in and registration happen together, so reuse the password just typed (don't ask twice and don't keep it); registering later (after storage was cleared) asks for it again.

- **Who:** signed in, a member of the business. **Business:** yes. **Signed:** no.
- **Request:**

  ```json
  {
    "deviceId": "3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c",
    "name": "Ama's Tecno",
    "publicKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
    "challenge": "kM3x…",
    "challengeSignature": "…(base64url)…",
    "currentPassword": "…"
  }
  ```

| Field | Rules |
|---|---|
| `deviceId` | A new UUID made on this phone (`crypto.randomUUID()`), one per business. |
| `name` | 1–60 characters, shown in the owner's phone list (e.g. the phone's model). |
| `publicKey` | The public key as JWK (`kty: "EC"`, `crv: "P-256"`, `x`, `y`). Never the private key. |
| `challenge` | From `POST /api/devices/challenge`. |
| `challengeSignature` | The challenge **text** (UTF-8) signed with the private key, base64url (64-byte P1363 form, what Web Crypto gives). |
| `currentPassword` | The person's password (proves a stolen cookie alone can't add a key). |

- **Response 201:** `{ "device": { "deviceId": "3f1c…", "deviceCode": "K7M", "name": "Ama's Tecno" } }`. Save `deviceCode` for receipt numbers (`K7M-0001`, `K7M-0002`…; one counter per business on this phone).
- **Errors:** `400 WRONG_PASSWORD`, `400 CHALLENGE_INVALID`, `400 DEVICE_KEY_INVALID`, `409 DEVICE_ID_TAKEN`, `400 VALIDATION_FAILED`, `429 RATE_LIMITED`, plus the business-endpoint errors before the signature.
- **Rate limit:** 5 per hour per person and per IP address; a wrong password also counts towards the sign-in limit. **Available since:** BE5.

### GET /api/devices

The owner's list of the business's phones (More → Phones), active and revoked.

- **Who:** owner. **Business:** yes. **Signed:** yes.
- **Response 200:**

  ```json
  {
    "devices": [{
      "deviceId": "3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c", "deviceCode": "K7M", "name": "Ama's Tecno",
      "person": { "userId": "8c7b…", "name": "Ama Mensah" },
      "isActive": true, "lastSeenAt": "2026-11-08T09:58:00.000Z", "lastSyncAt": null,
      "lockedUntil": null, "registeredAt": "2026-11-01T08:00:00.000Z", "revokedAt": null
    }]
  }
  ```

  `lastSeenAt` is updated at most every 5 minutes. `lockedUntil` (time or null): the phone is blocked until then after too many failed signatures; show "Blocked after failed checks". `lastSyncAt` is filled from BE5 Part B.
- **Errors:** the business-endpoint errors. **Rate limit:** none. **Available since:** BE5.

### DELETE /api/devices/:deviceId

Revokes a phone (lost or stolen). Its next request gets `403 DEVICE_REVOKED` and it wipes this business's data; a phone that stays offline can only be wiped when it next connects. The person can sign in on another phone and register it (a new device, new code). A revoked phone is never reactivated.

- **Who:** owner. **Business:** yes. **Signed:** yes.
- **Response 200:** `{ "device": device }` with `isActive: false`.
- **Errors:** `404 NOT_FOUND` (not a phone of this business), `409 DEVICE_ALREADY_REVOKED`, plus the business-endpoint errors.
- **Rate limit:** none. **Available since:** BE5.

---

## Accounts

### The `me` object

Sign-up, sign-in, `GET /api/auth/me` and most account changes answer with this object (some add one more field, noted below):

```json
{
  "user": {
    "id": "3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c",
    "name": "Ama Mensah",
    "phone": "+233241234567",
    "email": "ama@example.com",
    "emailConfirmed": false,
    "pendingEmail": null,
    "language": "en",
    "mustChangePassword": false
  },
  "terms": { "currentVersion": "1", "acceptedVersion": "1", "accepted": true },
  "businesses": [
    {
      "id": "8a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d", "name": "Ama Fabrics", "role": "owner", "isPractice": false, "status": "active",
      "country": "GH",
      "currency": { "code": "GHS", "symbol": "GH₵", "minorUnits": 2, "symbolPosition": "before", "symbolSpace": "\u00a0", "decimalSeparator": ".", "groupSeparator": "," },
      "timezone": "Africa/Accra",
      "defaultLanguage": "en",
      "paymentMethods": ["cash", "mobile_money"],
      "localeLocked": false,
      "practiceNumber": null,
      "closesOn": null
    }
  ],
  "invitations": [
    { "membershipId": "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f", "businessName": "Kofi Shoes", "role": "manager", "invitedAt": "2026-11-05T10:00:00.000Z" }
  ]
}
```

| Field | Type | Meaning |
|---|---|---|
| `user.id` | UUID | The person's ID. |
| `user.name` | string | 1–60 characters. |
| `user.phone` | string | E.164, e.g. `+233241234567`. Show it in local form, `024 123 4567`. |
| `user.email` | string or null | Lower case. The owner always has one; staff may not. |
| `user.emailConfirmed` | boolean | `false` → Settings shows "Email not confirmed. **Send the link again**" (`POST /api/auth/confirm-email/send`). Never blocks the app. |
| `user.pendingEmail` | string or null | A new email waiting for its link to be tapped; the old `email` stays in use until then. Show "Waiting for you to confirm [pendingEmail]". |
| `user.language` | language tag | The person's app language (a tag from `GET /api/reference`). |
| `user.mustChangePassword` | boolean | `true` → show "Choose your own password" (`POST /api/auth/change-password`) before anything else. (Staff with a temporary password, from BE3.) |
| `terms.currentVersion` | string | The version in force. |
| `terms.acceptedVersion` | string or null | The version this person accepted. |
| `terms.accepted` | boolean | `false` → show the terms and `POST /api/auth/accept-terms` (other endpoints answer `403 TERMS_REQUIRED` meanwhile). |
| `businesses` | array | The person's **active** memberships: real businesses first, then practice shops. Empty if they've been removed everywhere. |
| `businesses[].id` | UUID | The business ID (from BE3, sent as `X-Business`). |
| `businesses[].name` | string | The business name (from its settings). |
| `businesses[].role` | `owner`, `manager` or `associate` | For **display**; the server checks the role itself on every request. |
| `businesses[].isPractice` | boolean | `true` for a practice shop (BE16). |
| `businesses[].status` | `active` or `closing` | `closing`: the owner asked to close it (BE15). |
| `businesses[].country` | string | ISO 3166 code (`GH`). Decides how local phone numbers are read and which payment-method names to show. |
| `businesses[].currency` | object | `code` (ISO 4217), `symbol`, `minorUnits` (decimals: 0, 2 or 3), `symbolPosition` (`before`/`after`), `symbolSpace` (the non-breaking space), `decimalSeparator`, `groupSeparator`: everything needed to write this business's amounts (see Conventions, Money). |
| `businesses[].timezone` | string | IANA time zone (`Africa/Accra`): business dates, day closes and "today" use it. |
| `businesses[].defaultLanguage` | language tag | The business's default language for customers' messages. |
| `businesses[].paymentMethods` | array of codes | The payment methods this business uses (`["cash", "mobile_money"]` in Ghana); offer only these. Names from `GET /api/reference` (mobile money is "MoMo" in Ghana). |
| `businesses[].localeLocked` | boolean | `true` once the business has a money record: country, currency and time zone can no longer change. |
| `businesses[].practiceNumber` | integer or null | Practice shop only (BE16): send it with every push and pull of the practice shop. `null` for a real business. |
| `businesses[].closesOn` | business date or null | While `status` is `closing` (BE15): the day everything will be deleted (30 days after the owner asked, the business's time zone). `null` otherwise. |
| `invitations` | array | Businesses that invited this person (their phone number already had an account). Oldest first; empty when none. After sign-in, show each: "[businessName] invited you to join as [role]" with **Accept** / **Decline**. |
| `invitations[].membershipId` | UUID | Use it in the accept/decline endpoints. |
| `invitations[].businessName` | string | The inviting business's name. |
| `invitations[].role` | `manager` or `associate` | The role offered. |
| `invitations[].invitedAt` | time | When the invitation was sent. |

### GET /api/legal/current

The current privacy notice and terms, in English and Twi, as Markdown. Show them at sign-up (links next to the tick box) and whenever `terms.accepted` is `false`.

- **Who:** anyone. **Signed:** no. **Request:** nothing.
- **Response 200:**

  ```json
  {
    "version": "1",
    "documents": {
      "en": { "privacy": "# Tabova privacy notice\n…", "terms": "# Tabova terms of use\n…" },
      "tw": { "privacy": "…", "terms": "…" }
    }
  }
  ```

  Send `version` back when accepting (`termsVersion` at sign-up, `version` in accept-terms). The texts are first drafts and the Twi texts are not translated yet; their content may change without the version changing until they're final.
- **Errors:** none. **Rate limit:** none. **Available since:** BE2.

### POST /api/auth/signup

Creates a business with its owner and first shop, signs the owner in (sets the session cookie) and emails a confirm-email link. Everything is created together or not at all.

- **Who:** anyone. **Signed:** no. **Needs `Origin`:** yes (see Conventions).
- **Request:**

  ```json
  {
    "name": "Ama Mensah",
    "phone": "024 123 4567",
    "email": "ama@example.com",
    "password": "kente-cloth-2026",
    "businessName": "Ama Fabrics",
    "language": "en",
    "acceptTerms": true,
    "termsVersion": "1"
  }
  ```

| Field | Type | Rules |
|---|---|---|
| `name` | string, required | The owner's name, 1–60 characters after trimming. |
| `phone` | string, required | A **mobile** number of a supported country, in local form (`0241234567`, `024 123 4567`, read with `country`) or international form (`+233 24 123 4567`, `233241234567`); stored in E.164, `+233241234567`. |
| `email` | string, required | Trimmed and stored in lower case; at most 254 characters. |
| `password` | string, required | 8–128 characters, not a very common password. |
| `businessName` | string, required | 1–60 characters after trimming. Typed only here; later changed in Business settings (`settings.update`, BE5). The first shop gets the same name. |
| `language` | language tag, required | The owner's language and the business's default language for customers (`en` or `tw` at launch). |
| `country` | string, optional | The business's country (ISO 3166). Default `GH`, the only supported country at launch. Sets the currency (GHS), time zone (Africa/Accra), payment methods (cash, mobile money) and how local phone numbers are read. Unsupported → `fields.country`. |
| `acceptTerms` | `true`, required | The tick "I accept the privacy notice and terms". |
| `termsVersion` | string, required | `version` from `GET /api/legal/current`. |

- **Response 201:** the `me` object plus `emailSent`, and the session cookie.

  ```json
  { "user": { "…": "…" }, "terms": { "…": "…" }, "businesses": [ { "…": "…" } ], "emailSent": true }
  ```

  `emailSent: false` means the account **was** created but the confirm email couldn't be sent: show "We couldn't send the confirmation email. **Send the link again**" (Settings). Don't repeat the sign-up.
- **Errors:** `400 VALIDATION_FAILED` (with `fields`: `name`, `phone`, `email`, `password`, `businessName`, `language`, `country`, `acceptTerms`), `409 PHONE_TAKEN`, `409 EMAIL_TAKEN`, `409 TERMS_VERSION_MISMATCH`, `403 ORIGIN_REQUIRED`, `429 RATE_LIMITED`.
- **Password messages** (in `fields.password`): "Use at least 8 characters.", "Use at most 128 characters.", "This password is too common. Choose another one."
- **Rate limit:** 5 per hour per IP address.
- **Available since:** BE2.

### POST /api/auth/signin

Signs in with a phone number **or** an email, plus the password. Sets the session cookie.

- **Who:** anyone. **Signed:** no. **Needs `Origin`:** yes.
- **Request:** `{ "login": "024 123 4567", "password": "kente-cloth-2026", "country": "GH" }`. `login` is treated as an email if it contains `@`, otherwise as a phone number (local or international form). `country` (optional, default `GH`) says how to read a local number: the country chosen on the sign-in screen.
- **Response 200:** the `me` object, and the session cookie. Then check, in this order: `user.mustChangePassword`, `terms.accepted`, `businesses` (empty → "You're not part of any business any more").
- **Errors:** `401 WRONG_LOGIN` for **any** wrong login or password (never says which), `400 VALIDATION_FAILED` (empty fields), `403 ORIGIN_REQUIRED`, `429 RATE_LIMITED`.
- **Rate limit:** 10 attempts per 15 minutes per login (the same number typed differently counts together) and 10 per 15 minutes per IP address. Every attempt counts.
- **Available since:** BE2.

### POST /api/auth/signout

Removes the session cookie on **this** phone. Other phones stay signed in.

- **Who:** anyone (works even if already signed out). **Signed:** no.
- **Request:** no body (send `X-Requested-With` as always).
- **Response 204:** no body. Warn before signing out if there are unsent records (app plan).
- **Errors:** none of its own. **Rate limit:** none. **Available since:** BE2.

### GET /api/auth/me

Who's signed in, their businesses and roles, and whether they've accepted the current terms. Works even when the terms aren't accepted, so the app knows to ask.

- **Who:** signed in. **Signed:** no.
- **Response 200:** the `me` object (renews the session cookie).
- **Errors:** `401 NOT_SIGNED_IN`. **Rate limit:** none. **Available since:** BE2.

### PATCH /api/auth/me

Changes the person's own app language. (The language used for customers' messages is the customer's own; the business's default is a business setting.)

- **Who:** signed in (terms not needed). **Signed:** no.
- **Request:** `{ "language": "tw" }`: `en` or `tw`. Other fields are ignored.
- **Response 200:** the `me` object.
- **Errors:** `400 VALIDATION_FAILED` (`fields.language`), `401 NOT_SIGNED_IN`. **Rate limit:** none. **Available since:** BE2.

### POST /api/auth/change-password

Changes the password, and is how staff replace a temporary password at their first sign-in. Ends the person's **other** sign-ins; this phone stays signed in (new cookie).

- **Who:** signed in (terms not needed). **Signed:** no.
- **Request:** `{ "currentPassword": "temporary-or-old", "newPassword": "my-own-password-1" }`.
- **Rules for `newPassword`:** as at sign-up, and different from the current one.
- **Response 200:** the `me` object (`mustChangePassword` is now `false`).
- **Errors:** `400 WRONG_PASSWORD` (`fields.currentPassword`), `400 VALIDATION_FAILED` (`fields.newPassword`), `401 NOT_SIGNED_IN`, `429 RATE_LIMITED`.
- **Rate limit:** 10 current-password checks per 15 minutes per person (shared with changing phone and email).
- **Available since:** BE2.

### POST /api/auth/accept-terms

Records that the person accepted the current privacy notice and terms (and when).

- **Who:** signed in. **Signed:** no.
- **Request:** `{ "version": "1" }`: `version` from `GET /api/legal/current`.
- **Response 200:** the `me` object (`terms.accepted: true`).
- **Errors:** `409 TERMS_VERSION_MISMATCH`, `400 VALIDATION_FAILED`, `401 NOT_SIGNED_IN`. **Rate limit:** none. **Available since:** BE2.

### POST /api/auth/confirm-email/send

"Send the link again": emails a new confirm link (to the pending new email if there is one, otherwise to the unconfirmed email). Older links of the same kind stop working.

- **Who:** signed in, own password chosen, terms accepted. **Signed:** no.
- **Request:** no body.
- **Response 200:** `{ "emailSent": true }`. Show "We've sent a new link. Check your inbox and spam."
- **Errors:** `502 EMAIL_NOT_SENT`, `409 NOTHING_TO_CONFIRM`, `401 NOT_SIGNED_IN`, `403 PASSWORD_CHANGE_REQUIRED`, `403 TERMS_REQUIRED`, `429 RATE_LIMITED`.
- **Rate limit:** 3 per hour per person (shared with forgot password for the same account) and 10 per hour per IP address.
- **Available since:** BE2.

### POST /api/auth/confirm-email

Confirms an email from the link in the email. The link opens the app at **`/confirm-email?token=…`**: take the token from the address, **remove it from the address straight away** (`history.replaceState`), never store or log it, and send it here. Works without being signed in (the link may be opened on another device).

- **Who:** anyone with the link. **Signed:** no.
- **Request:** `{ "token": "…" }`.
- **Response 200:** `{ "emailConfirmed": true }`. Show "Email confirmed". If the person is signed in on this phone, refresh `GET /api/auth/me`.
- What it confirms: a sign-up email (sets `emailConfirmed`), or a **change** of email (the pending email becomes `email`).
- **Links work once and expire after 24 hours**; asking for a new link makes older ones stop working.
- **Errors:** `400 INVALID_TOKEN`, `409 EMAIL_TAKEN` (someone else took the new address meanwhile; nothing changed), `400 VALIDATION_FAILED`.
- **Rate limit:** none. **Available since:** BE2.

### POST /api/auth/forgot-password

Asks for a password-reset link. **Always** answers the same, whether or not the account exists or has a confirmed email, so nobody can find out who has an account.

- **Who:** anyone. **Signed:** no. **Needs `Origin`:** yes.
- **Request:** `{ "login": "ama@example.com", "country": "GH" }`: a phone number or an email; `country` optional (default `GH`), as in sign-in.
- **Response 200:** `{ "message": "If that account has a confirmed email, we've sent a link. Check your inbox and spam." }`. Show it (translated), plus: "No email? Ask your shop owner to reset your password."
- What happens: only if the account exists **and** its email is confirmed, a reset link goes to that email. Nothing is sent to an unconfirmed email.
- **Errors:** `400 VALIDATION_FAILED` (empty `login`), `403 ORIGIN_REQUIRED`, `429 RATE_LIMITED`.
- **Rate limit:** 3 per hour per login (as typed, normalised) and 10 per hour per IP address.
- **Available since:** BE2.

### POST /api/auth/reset-password

Sets a new password from a reset link. The link opens the app at **`/reset-password?token=…`**: take the token, remove it from the address straight away, never store or log it. Ask for the new password twice (the app checks they match), then send it here.

- **Who:** anyone with the link. **Signed:** no. **Needs `Origin`:** yes.
- **Request:** `{ "token": "…", "newPassword": "fresh-start-2026" }`. Rules as at sign-up.
- **Response 200:** `{ "passwordChanged": true }`, and the session cookie is removed. Show "Password changed. Sign in again." **Every** sign-in of this person has ended, on every phone.
- **The link works once and expires after 30 minutes.** A password refused by the rules doesn't use up the link.
- **Errors:** `400 INVALID_TOKEN`, `400 VALIDATION_FAILED` (`fields.newPassword`), `403 ORIGIN_REQUIRED`.
- **Rate limit:** none. **Available since:** BE2.

### PATCH /api/auth/me/phone

Changes the person's phone number (which they sign in with). Ends their **other** sign-ins; this phone stays signed in.

- **Who:** signed in, terms accepted. **Signed:** no.
- **Request:** `{ "currentPassword": "…", "newPhone": "020 777 0001", "country": "GH" }`; `country` optional (default `GH`), how to read a local number.
- **Response 200:** the `me` object with the new `user.phone`.
- **Errors:** `400 WRONG_PASSWORD`, `400 VALIDATION_FAILED` (`fields.newPhone`: not a valid mobile number, or the same as now), `409 PHONE_TAKEN` (`fields.newPhone`), `401 NOT_SIGNED_IN`, `403 PASSWORD_CHANGE_REQUIRED`, `403 TERMS_REQUIRED`, `429 RATE_LIMITED`.
- **Rate limit:** shared current-password limit (see change password). **Available since:** BE2.

### PATCH /api/auth/me/email

Changes (or, for staff, adds) the person's email. The new email is **pending** until its link is tapped; the old one keeps working until then, and a notice goes to the old address. Ends the person's **other** sign-ins; this phone stays signed in.

- **Who:** signed in, terms accepted. **Signed:** no.
- **Request:** `{ "currentPassword": "…", "newEmail": "new.address@example.com" }`.
- **Response 200:** the `me` object (with `user.pendingEmail` set) plus `emailSent`. `emailSent: false`: the change is saved but the link couldn't be sent; offer **Send the link again**.
- **Errors:** `400 WRONG_PASSWORD`, `400 VALIDATION_FAILED` (`fields.newEmail`: invalid, or the same as now), `409 EMAIL_TAKEN` (`fields.newEmail`), `401 NOT_SIGNED_IN`, `403 PASSWORD_CHANGE_REQUIRED`, `403 TERMS_REQUIRED`, `429 RATE_LIMITED`.
- **Rate limit:** shared current-password limit (see change password). **Available since:** BE2.

### POST /api/auth/invitations/:membershipId/accept

Accepts an invitation from `me.invitations`. The business then appears in `me.businesses` with that role, and the owner sees the person under their own name.

- **Who:** signed in, the invited person only; own password chosen and terms accepted. **Signed:** no. **Business:** no (no `X-Business`).
- **Request:** no body.
- **Response 200:** the `me` object (the invitation gone, the business added).
- **Errors:** `404 NOT_FOUND` (not this person's pending invitation: someone else's, already answered, or cancelled by the owner), `401 NOT_SIGNED_IN`, `403 PASSWORD_CHANGE_REQUIRED`, `403 TERMS_REQUIRED`.
- **Rate limit:** none. **Available since:** BE3.

### POST /api/auth/invitations/:membershipId/decline

Declines an invitation. The owner sees "Declined" and may invite again later.

- **Who / signed / business / request / errors:** as for accept.
- **Response 200:** the `me` object (the invitation gone).
- **Rate limit:** none. **Available since:** BE3.

---

## Team

All team endpoints are **owner only** business endpoints: signed in, `X-Business` required, and the person must be that business's owner (others get `403 FORBIDDEN`). **Signed:** yes.

### The `member` object

```json
{
  "membershipId": "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d",
  "name": "Kofi Boateng",
  "phone": "+233241112233",
  "email": "kofi@example.com",
  "role": "associate",
  "status": "active",
  "mustChangePassword": true,
  "invitedAt": null,
  "joinedAt": "2026-11-05T09:00:00.000Z",
  "removedAt": null
}
```

| Field | Type | Meaning |
|---|---|---|
| `membershipId` | UUID | Use it in the other team endpoints. |
| `name` | string | The person's name. For an **invitation** (status `invited` or `declined`, or an invitation cancelled before it was accepted) it's **the name the owner typed**, never the account's own name. |
| `phone` | string | E.164 (`+233…`); show in local form, `024 123 4567`. |
| `email` | string or null | The person's email. Always `null` for invitations (the account's own email is never shown). |
| `role` | `owner`, `manager` or `associate` | |
| `status` | `active`, `invited`, `declined`, `removed` | Words: (nothing), "Waiting for them to accept", "Declined", "Removed". |
| `mustChangePassword` | boolean or null | `true`: they haven't signed in and chosen their own password yet ("Hasn't signed in yet"). `null` for invitations. |
| `invitedAt` | time or null | When an invitation was sent. |
| `joinedAt` | time | When the membership was created. |
| `removedAt` | time or null | When it ended (removed, declined, cancelled). |

### GET /api/team

The business's team: the owner first, then active members, invitations, declined and removed.

- **Request:** no body.
- **Response 200:** `{ "members": [ member, … ] }`.
- **Errors:** the business-endpoint errors above. **Rate limit:** none. **Available since:** BE3.

### POST /api/team

Adds a staff member. **Two cases, one answer shape:**

- **The phone number has no Shop Book account:** a new account is made with a **temporary password**, shown in this answer **only**. Show it once with "Give this to them in person" (it's never shown again; if lost, use reset-password). They must replace it at their first sign-in, then accept the terms. If an email was given, it's saved unconfirmed and a confirm link is sent (`emailSent`).
- **The phone number already has an account:** an **invitation** is created instead. `temporaryPassword` is `null`, `member.status` is `invited`, and the member shows only the name and number typed here. The person accepts or declines at their next sign-in (`me.invitations`). The email typed here is ignored.

- **Request:**

  ```json
  { "name": "Kofi Boateng", "phone": "024 111 2233", "role": "associate", "email": "kofi@example.com" }
  ```

| Field | Type | Rules |
|---|---|---|
| `name` | string, required | 1–60 characters. |
| `phone` | string, required | A mobile number; a local number is read with the business's country. |
| `role` | `manager` or `associate`, required | Never `owner`. |
| `email` | string, optional | Empty or left out: no email (the person can add one later in Settings). |

- **Response 201:**

  ```json
  { "member": { "…": "…", "status": "active" }, "temporaryPassword": "k7m4p-q2xnr", "emailSent": true }
  ```

  ```json
  { "member": { "…": "…", "status": "invited", "email": null }, "temporaryPassword": null, "emailSent": null }
  ```

  `temporaryPassword` is 10 lower-case letters and digits in two groups (`k7m4p-q2xnr`), typed exactly as shown, hyphen included. The answer is never cached (`Cache-Control: no-store`); don't store it on the phone. `emailSent`: `null` when no email was sent, `false` if sending failed (the person can use **Send the link again** after signing in).
- **Errors:** `400 VALIDATION_FAILED` (`fields`: `name`, `phone`, `role`, `email`), `409 ALREADY_MEMBER`, `409 ALREADY_INVITED`, `409 EMAIL_TAKEN` (a new person's email already belongs to an account), `429 RATE_LIMITED`, plus the business-endpoint errors.
- **Someone removed or who declined earlier** is invited again (same `membershipId`, status `invited`).
- **Rate limit:** 20 per hour per owner and 30 per hour per IP address.
- **Available since:** BE3.

### PATCH /api/team/:membershipId

Changes a member's (or a pending invitation's) role between manager and sales associate. Recorded in the business's history.

- **Request:** `{ "role": "manager" }`.
- **Response 200:** `{ "member": member }`.
- **Errors:** `400 VALIDATION_FAILED`, `404 NOT_FOUND` (not a membership of this business), `409 OWNER_CANNOT_CHANGE`, `409 MEMBER_REMOVED`, plus the business-endpoint errors.
- **Takes effect** on the person's next request (the server re-reads the role every time); their phone learns it from `GET /api/auth/me`.
- **Rate limit:** none. **Available since:** BE3.

### POST /api/team/:membershipId/reset-password

For a staff member who forgot their password and has no confirmed email (AC34): gives them a new **temporary password**, shown once in this answer. **All their sign-ins end at once**, and they must choose their own password at their next sign-in.

- **Request:** no body.
- **Response 200:** `{ "member": member, "temporaryPassword": "k7m4p-q2xnr" }` (never cached). Show it once with "Give this to them in person".
- **Errors:** `403 RESET_NOT_ALLOWED` (the person also belongs to another business: they must use **Forgot password** by email, or ask for help), `404 NOT_FOUND`, `409 OWNER_CANNOT_CHANGE`, `409 MEMBER_REMOVED` (not an active member: removed, or an invitation), `429 RATE_LIMITED`, plus the business-endpoint errors.
- **Rate limit:** 10 per hour per owner and 20 per hour per IP address.
- **Available since:** BE3.

### DELETE /api/team/:membershipId

Removes a member from **this** business, or cancels a pending invitation. **Their access to this business ends at once:** their very next request for it answers `403 ACCESS_REMOVED`, and their phone then wipes this business's local data. They stay signed in for any other business they belong to. Nothing they recorded is changed or lost. **Removing someone also revokes their phones for this business** (in the same step; their device codes are never reused).

- **Request:** no body.
- **Response 200:** `{ "member": member }` (status `removed`).
- **Errors:** `404 NOT_FOUND`, `409 OWNER_CANNOT_CHANGE`, `409 MEMBER_REMOVED` (already ended), plus the business-endpoint errors.
- **Rate limit:** none. **Available since:** BE3.

---

## Products

Products and sizes are added and changed **through sync** (`product.upsert`, `size.upsert`) and arrive in the pull. This section has only what sync can't give.

### GET /api/products/:productId/history

Who changed a product and its sizes, and what changed (AC30): the product screen's "History".

- **Who:** owner and manager (associates: `403 FORBIDDEN`). **Business:** yes. **Signed:** yes.
- **Request:** no body.
- **Response 200:**

  ```json
  {
    "changes": [
      {
        "entity": "product", "entityId": "d521…",
        "changedBy": { "userId": "407f…", "name": "Ama Mensah" }, "changedAt": "2026-11-08T09:00:00.000Z",
        "before": null,
        "after": { "name": "Black sandal", "type": "shoes", "unit": "pair", "unitLabel": null, "retailMinor": 12000, "wholesaleMinor": 10000, "costMinor": 8000, "isHidden": false, "version": 1 },
        "conflict": false
      },
      {
        "entity": "size", "entityId": "6c2e…",
        "changedBy": { "userId": "8c7b…", "name": "Kofi Boateng" }, "changedAt": "2026-11-08T10:15:00.000Z",
        "before": { "retailMinor": null, "productId": "d521…", "version": 1 },
        "after": { "retailMinor": 14000, "productId": "d521…", "version": 2 },
        "conflict": false
      }
    ]
  }
  ```

| Field | Meaning |
|---|---|
| `changes` | Oldest first, in the order the server saved them: the product's changes and its sizes'. |
| `entity` | `product` or `size`. |
| `entityId` | The product's or size's ID. |
| `changedBy` | Who made the change (`name` as it is now), or `null` for a system change. |
| `before` / `after` | The fields that changed, with the version before and after. `before` is `null` when the record was created. Money in minor units. |
| `conflict` | `true` when the change was made from an older version than the one saved (someone else had changed it first). Show "Changed at the same time as another phone": the later one received won. |

- **Cost:** for a **manager**, `costMinor` is removed from every `before`/`after`, and a change that was only about cost isn't listed at all.
- **Errors:** `404 NOT_FOUND` (no such product in this business), plus the business-endpoint errors.
- **Rate limit:** none. **Available since:** BE6.

---

## Product photos

A product can have **one photo**, so sellers recognise it quickly. Photos are **not permanent records**: a photo can be replaced, and photos no product uses are cleaned up after 30 days. **Photos never block selling:** a product with a missing photo shows a placeholder, and a photo problem must never stop a product or a sale from syncing.

**What the app does (Epic 1, AC35–AC40):**

1. **Take or choose the photo** (owner and manager only).
2. **Resize and re-save it through a canvas:** about **600 px** on the longest side, encoded with `canvas.toBlob(…, 'image/webp', 0.8)`, or `'image/jpeg'` where WebP isn't supported (check the blob's `type`). Aim for 50–80 KB; the server refuses over 300 KB or 1,600 px. Re-saving through a canvas **drops EXIF/XMP** (GPS position, phone model); the server refuses a photo that still has them (`PHOTO_HAS_METADATA`).
3. **Give it a `photoId`** (`crypto.randomUUID()`) and keep the bytes in the phone's own database, keyed by `photoId`.
4. **Save the product at once** with `product.upsert` `fields.photoId` (it goes through the outbox like any change, even offline).
5. **Upload the photo separately**, in the background (not in a sync push): `PUT /api/photos/:photoId` with the bytes, retried with back-off until it answers 200. Temporary failures (network, 5xx, `PHOTO_STORAGE_UNAVAILABLE`, `RATE_LIMITED`) are retried; `PHOTO_ID_TAKEN` means make a new `photoId` (step 3) and send a new `product.upsert`; the other `PHOTO_…` codes are app bugs (log them for Help; don't retry the same bytes).
6. **Show a photo:** from the phone's own copy if it has one; otherwise `GET /api/photos/:photoId` and keep the result (it never changes for that `photoId`). Until it's there, show the placeholder.
7. **If the phone has a photo locally and the server answers `404` for it, upload it again** (`PUT`, same `photoId` and bytes). This heals a photo whose upload never finished, or one cleaned up while a phone was offline.

**Clean-up rule (approved):** after each upload, the server deletes at most 20 of **that business's** photos that **no product uses** and that have been **unused for 30 days** (since a product last let go of them, or since upload if none ever used them). A product that uses a photo again keeps it.

### PUT /api/photos/:photoId

Uploads a product photo's bytes.

- **Who:** owner and manager (associates: `403 FORBIDDEN`). **Business:** yes. **Signed:** yes, and the signature's body hash is the SHA-256 of **the exact image bytes** sent.
- **Request:** `Content-Type: image/webp` (or `image/jpeg`); the body is the image itself (not JSON, not form data). The server decides the type from the bytes, never from this header.

  ```
  PUT /api/photos/0b6f9a52-3e1d-4c47-9a8e-5d2c7b1f4e60
  Content-Type: image/webp
  X-Business: …   X-Device-Id: …   X-Signed-At: …   X-Nonce: …   X-Signature: …
  <the image bytes>
  ```

- **Response 200** (also for a repeat of the same bytes, for example after a lost answer):

  ```json
  {
    "photo": {
      "photoId": "0b6f9a52-3e1d-4c47-9a8e-5d2c7b1f4e60", "contentType": "image/webp",
      "byteSize": 61342, "width": 600, "height": 450, "uploadedAt": "2026-11-11T10:00:00.000Z"
    }
  }
  ```

| Field | Meaning |
|---|---|
| `photoId` | The photo's ID (lower case). |
| `contentType` | `image/webp` or `image/jpeg`, from the bytes. |
| `byteSize`, `width`, `height` | Size in bytes and pixels. |
| `uploadedAt` | When the server first stored it. |

- **Rules:** JPEG or WebP only (from the bytes); at most 300 KB and 1,600 px a side; no EXIF or XMP (JFIF and colour profiles are fine). A photo is **never overwritten**: different bytes for a `photoId` that's already used answer `409 PHOTO_ID_TAKEN`.
- **Errors:** `415 PHOTO_TYPE_NOT_ALLOWED`, `413 PHOTO_TOO_LARGE`, `415 PHOTO_HAS_METADATA`, `409 PHOTO_ID_TAKEN`, `503 PHOTO_STORAGE_UNAVAILABLE`, `404 NOT_FOUND` (the address isn't a UUID), plus the business-endpoint and signing errors.
- **Rate limit:** 60 uploads per hour per person (`429 RATE_LIMITED` with `Retry-After`). **Available since:** BE6.5.

### GET /api/photos/:photoId

Downloads a photo of this business.

- **Who:** every member. **Business:** yes. **Signed:** yes (no body: the hash of zero bytes).
- **Response 200:** the image bytes, with `Content-Type: image/webp` or `image/jpeg` and `Cache-Control: private, max-age=31536000, immutable`. Show it from a blob (`URL.createObjectURL`); keep it in the phone's database by `photoId`.
- **Errors:** `404 NOT_FOUND` when this business has no such photo **yet** (still uploading from another phone, or cleaned up), an unknown ID, or another business's photo (the server never says which): show the placeholder, and if **this** phone has the photo, upload it again (step 7 above). `503 PHOTO_STORAGE_UNAVAILABLE`: temporary, try later. Plus the business-endpoint and signing errors.
- **Rate limit:** none. **Available since:** BE6.5.

---

## Reports

### GET /api/reports/day

A business day's summary (Epic 6), worked out **on the server** with **the day rule** (below) and the server's complete records: the figures, profit (owner), the day's closes, records that arrived after closing, price changes, things to check and stock losses. **Today on the phone is built with the same rule offline**; use this endpoint for **past days** the phone doesn't hold (AC12) and as a check.

- **Who:** owner and manager (associates: `403 FORBIDDEN`; their Today is built on the phone from their own records, AC13). **Business:** yes. **Signed:** yes.
- **Request:** `GET /api/reports/day?date=2026-12-01` (a business date, `YYYY-MM-DD`; default today in the business's time zone). Any past day; a future day: `400 VALIDATION_FAILED` (`fields.date`). Sign the path with its query string exactly as sent.
- **Response 200** (an owner's; a manager's has **no `profit`**, no cost and no `belowCost` flag anywhere):

  ```json
  {
    "date": "2026-12-01", "timezone": "Africa/Accra", "today": true,
    "salesCount": 3, "salesMinor": 39000, "creditGivenMinor": 10000, "collectedMinor": 5000, "refundsMinor": 10000,
    "expensesMinor": 1500, "broughtForwardMinor": 0,
    "methods": [
      { "method": "cash", "startingCashMinor": 2000, "salesMinor": 20000, "collectedMinor": 5000, "extraPaidMinor": 0, "refundsMinor": 10000, "expensesMinor": 1500, "expectedMinor": 15500 },
      { "method": "mobile_money", "startingCashMinor": 0, "salesMinor": 9000, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": 9000 }
    ],
    "byPerson": [
      { "userId": "8c7b…", "salesCount": 1, "salesMinor": 9000, "creditGivenMinor": 0, "collectedMinor": 5000, "refundsMinor": 0, "expensesMinor": 0,
        "methods": [{ "method": "cash", "inMinor": 5000, "outMinor": 0 }, { "method": "mobile_money", "inMinor": 9000, "outMinor": 0 }] }
    ],
    "profit": { "salesProfitMinor": 15000, "correctionsMinor": -4000, "expensesMinor": 1500, "profitMinor": 9500, "incomplete": false, "writtenOffMinor": 0 },
    "closes": [
      { "id": "e1f2…", "locationId": "c5ba…", "deviceId": "3f1c…", "businessDate": "2026-12-01", "closeNumber": 1, "inEffect": true,
        "replacesDayCloseId": null, "replaceReason": null, "startingCashMinor": 2000, "notes": null,
        "flags": { "closedTwice": false, "clockSkew": false }, "closedBy": "5d6e…", "recordedAt": "…", "receivedAt": "…",
        "lines": [
          { "method": "cash", "expectedMinor": 15500, "countedMinor": 15000, "differenceMinor": -500, "differenceReason": "wrong_change", "differenceNote": null,
            "expectedNowMinor": 18500, "differenceNowMinor": -3500 },
          { "method": "mobile_money", "expectedMinor": 9000, "countedMinor": 9000, "differenceMinor": 0, "differenceReason": null, "differenceNote": null,
            "expectedNowMinor": 9000, "differenceNowMinor": 0 }
        ] }
    ],
    "arrivedAfterClose": {
      "count": 1,
      "methods": [{ "method": "cash", "lateMinor": 3000, "closeDifferenceMinor": -500 }, { "method": "mobile_money", "lateMinor": 0, "closeDifferenceMinor": 0 }],
      "records": [{ "type": "sale", "id": "2f6a…", "receiptNumber": "K7M-0049", "amountMinor": 3000, "recordedBy": "8c7b…", "recordedAt": "…", "receivedAt": "…" }]
    },
    "priceChanges": [
      { "saleId": "2f6a…", "receiptNumber": "K7M-0042", "itemId": "91b0…", "productId": "d521…", "sizeId": null, "productName": "Black sandal", "sizeLabel": null,
        "quantityUnits": 1, "unitScale": 1, "setPriceMinor": 10000, "agreedPriceMinor": 9000, "priceNote": "Bargained", "recordedBy": "8c7b…", "recordedAt": "…" }
    ],
    "toCheck": [
      { "type": "sale", "id": "2f6a…", "receiptNumber": "K7M-0049", "flags": ["afterDayClose", "belowCost"], "recordedBy": "8c7b…", "recordedAt": "…" },
      { "type": "correction", "id": "3d9c…", "receiptNumber": "K7M-0051", "flags": ["refundCheck"], "recordedBy": "407f…", "recordedAt": "…",
        "saleId": "2f6a…", "refundMinor": 20000, "refundMethod": "cash", "refundExcessMinor": 10000 },
      { "type": "stockCount", "id": "9a1e…", "receiptNumber": null, "flags": ["countCheck"], "recordedBy": "407f…", "recordedAt": "…" }
    ],
    "stock": {
      "removals": [{ "id": "4b0d…", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…", "quantityUnits": -2, "reason": "damaged", "note": "Torn strap",
        "correctionId": null, "flags": { "belowZeroOnArrival": false, "clockSkew": false }, "recordedBy": "407f…", "recordedAt": "…" }],
      "counts": [{ "id": "9a1e…", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…", "countedUnits": 8, "expectedUnits": 10, "differenceUnits": -2,
        "needsCheck": true, "reason": "lost_or_stolen", "note": null, "recordedBy": "407f…", "recordedAt": "…" }]
    }
  }
  ```

| Field | Meaning |
|---|---|
| `today` | Whether `date` is today in the business's time zone. |
| `salesCount` … `methods`, `byPerson` | Exactly **the day rule's** output (see "The day rule"), for the whole business (stage 1: one shop). `methods[].expectedMinor` uses the `startingCashMinor` of the **close in effect** (0 when the day isn't closed). |
| `profit` | **Owner only** (absent for a manager). The day rule's profit, plus `writtenOffMinor` (debts written off that day, reversals subtracted). Show write-offs and the stock losses below on separate lines labelled **"Not taken off profit above"**. `incomplete: true`: "Incomplete: cost price missing". Profit includes credit sales not yet paid. |
| `closes` | Every close of that day, **latest first**; the one with `inEffect: true` (highest `closeNumber`) is the one that counts; show the earlier ones beneath it. As in the `dayClose` pull row, plus per line `expectedNowMinor` (what the server expects **now**, with that close's own `startingCashMinor`) and `differenceNowMinor` (= counted − expected now). Empty when the day isn't closed. |
| `arrivedAfterClose` | `null` when the day isn't closed. Otherwise the day's sales, corrections, repayments and expenses that **reached the server after the close in effect** (by `receivedAt`): `count`, `records` (oldest arrival first; `amountMinor` is a sale's total, a correction's value in, a repayment's or expense's amount), and per method `lateMinor` (what they add to the expected amount: in − out) next to `closeDifferenceMinor` (that close's counted − expected). When they're equal the late records **explain** the difference: "N records arrived after closing: GH₵ 30.00 cash. That explains the difference." |
| `priceChanges` | Sale lines of the day whose agreed price differs from the set price (AC5), with the note and who sold it. |
| `toCheck` | The day's records with a flag **this person may see** (AC6), oldest first: `type` (see Enums, "things to check `type`"), the record's `id`, `receiptNumber` (or `null`), the raised `flags` (names, see each record's flag table; `countCheck` for a count to check), `recordedBy`, `recordedAt`. A **correction** entry also has `saleId`, `refundMinor`, `refundMethod` and **`refundExcessMinor`** (see the `correction` row). Show each with its words, e.g. "Refund to check: GH₵ 100.00 more cash was given back than was paid for sale K7M-0042". |
| `stock.removals` | The day's removals (reason, note; `correctionId` set for a damaged return's removal). Quantities are negative units. |
| `stock.counts` | The day's counts with `expectedUnits`, `differenceUnits` and `needsCheck` by the stock rule, as the server knows them now. A count that came up short is a stock loss. |

- **Errors:** `400 VALIDATION_FAILED` (`fields.date`: not a real `YYYY-MM-DD` date, or in the future), plus the business-endpoint errors. **Rate limit:** none. **Available since:** BE12.

### GET /api/reports/reminders

"Remind today" worked out **on the server**, with the reminder rule above and the server's complete records. **The app builds the same list itself, offline**, from pulled rows; use this endpoint as a check (for example in tests, or to compare after a sync), never as the only source.

- **Who:** owner and manager (associates: `403 FORBIDDEN`, Decision F-17). **Business:** yes. **Signed:** yes.
- **Request:** no body, no query.
- **Response 200:**

  ```json
  {
    "today": "2026-11-18", "timezone": "Africa/Accra",
    "customers": [
      { "customerId": "7c1d…", "name": "Esi Mensah", "phone": "+233245551234", "language": "tw", "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-09T00:00:00.000Z", "daysOwed": 40, "lastRemindedAt": null },
      { "customerId": "9e2f…", "name": "Yaw Boateng", "phone": null, "language": "en", "balanceMinor": 12000,
        "oldestUnpaidAt": "2026-11-04T09:15:00.000Z", "daysOwed": 14, "lastRemindedAt": "2026-11-04T16:00:00.000Z" }
    ]
  }
  ```

| Field | Meaning |
|---|---|
| `today` | The business date the list is for (the business's time zone). |
| `customers` | Every customer due today, **oldest debt first** (then by name). Empty when nobody is due. |
| `phone` | E.164, or `null`: show "No number" with a way to add one (AC6). |
| `language` | The customer's language: write the reminder in it (English if a text isn't translated yet). |
| `daysOwed` | Days from the business date of `oldestUnpaidAt` to `today`. |
| `lastRemindedAt` | The latest reminder's `recordedAt`, or `null` if never reminded. |

- **Errors:** the business-endpoint errors. **Rate limit:** none. **Available since:** BE13.

---

## Download my records

### GET /api/export/:kind.csv

The owner downloads her records as **CSV files** that open in Excel or Google Sheets (Epic 0 AC38, Decision F-22): More → **Download my records**, one button per file. Needs internet. Works **while the business is closing**, so she can take her records before they're deleted.

- **Who:** owner (others: `403 FORBIDDEN`: the files hold cost prices). **Business:** yes. **Signed:** yes (no body: the hash of zero bytes; sign the path **with** its query string).
- **`kind`:** `products`, `customers`, `sales`, `repayments`, `expenses`. Anything else: `404 NOT_FOUND`.
- **Query** (`sales`, `repayments`, `expenses` only, **both required**): `from` and `to`, business dates (`YYYY-MM-DD`), inclusive, at most **366 days**. Example: `/api/export/sales.csv?from=2026-11-01&to=2026-11-30`. Sales and repayments by the day they were recorded; expenses by the day they count on (`businessDate`).
- **Response 200:** the file, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="sales-2026-11-01-to-2026-11-30.csv"` (or `products.csv`…). Save it with that name (a blob download). The file is **streamed**: a large one takes a few seconds; if the connection drops halfway the download fails (try again).
- **The files** (UTF-8 with a byte-order mark, so "₵" shows correctly; lines end with CR LF; the first line is the column headings, in English):
  - **Amounts are plain numbers** in the business's currency, with the currency in the heading: `Amount (GH₵)` = `120.00`, so Excel can add them up. A **reversal** is its own line with a **negative** amount (`-50.00`), so a column adds up to what really happened.
  - **Quantities** in the product's unit: half yards as `2.5`.
  - Dates and times in the business's time zone (`2026-12-01`, `09:30`).
  - **Formula injection guard:** anything a person typed (names, notes, descriptions, categories, phone numbers) that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a `'` in front (`'=SUM(A1)`, `'=HYPERLINK("…")`, `'+1 porter`, `'+233245551234`), so Excel or Google Sheets shows it as text and never runs it as a formula. **Numbers the server worked out are never prefixed** (amounts and quantities, including a reversal's `-50.00`), so they stay numbers you can add up.

| File | One line per | Columns |
|---|---|---|
| `products` | size (or product without sizes) | Product, Type, Unit, Size, Retail price, Wholesale price, Cost price (the price that size really sells at: its own, else the product's), Stock (all shops), Low-stock level, Hidden, Size removed |
| `customers` | customer | Name, Phone, Language, Balance (below zero = in credit), Credit limit, Owed since, Hidden |
| `sales` | sale **item** | Date, Time, Receipt, Recorded by, Customer, Price type, Product, Size, Quantity, Unit, Set price, Agreed price, Line total, Cost per unit, Price note, then **on the sale's first item only**: Sale total, Paid by [each of the business's methods], Paid other ways, On credit |
| `repayments` | repayment or reversal | Date, Time, Receipt, Customer, Amount, Method, Note, Recorded by, Reverses receipt, Reason |
| `expenses` | expense or reversal | Day, Recorded, Category, Description, Amount, Method, Recorded by, Reversal of (day), Reason |

- **Errors:** `400 VALIDATION_FAILED` (`fields.from` / `fields.to`: missing, not a real date, `to` before `from`, more than 366 days), `404 NOT_FOUND` (unknown kind), `429 RATE_LIMITED`, plus the business-endpoint errors (but not `BUSINESS_CLOSING` for the owner).
- **Rate limit:** 30 files per hour per owner. **Available since:** BE15.

---

## Customers

Customers are added and changed **through sync** (`customer.upsert`). This section has only what sync can't give.

### GET /api/customers/:customerId/history

A customer's history (AC20): every sale to them, repayment, write-off and debt brought forward, and each reversal, **newest first**, with the customer's **balance after each one**, worked out by the server. **Needs internet** (the phone can't work these balances out itself): offline, show "History needs internet" and the balance the phone has.

- **Who:** owner and manager (associates: `403 FORBIDDEN`; on their phone, a customer's history shows only what they recorded, AC21). **Business:** yes. **Signed:** yes.
- **Response 200:**

  ```json
  {
    "customerId": "7c1d…", "balanceMinor": 28000, "oldestUnpaidAt": "2026-11-20T08:00:00.000Z",
    "entries": [
      { "type": "repayment", "id": "…", "receiptNumber": "K7M-0045", "method": "cash", "amountMinor": 2000, "balanceChangeMinor": -2000, "balanceAfterMinor": 28000,
        "effectiveAt": "…", "recordedAt": "…", "recordedBy": { "userId": "…", "name": "Kofi Boateng" }, "reversesId": null, "reversesReceiptNumber": null, "reason": null, "note": null },
      { "type": "repayment_reversal", "id": "…", "receiptNumber": "K7M-0044", "amountMinor": 5000, "balanceChangeMinor": 5000, "balanceAfterMinor": 30000,
        "reversesId": "…", "reversesReceiptNumber": "K7M-0043", "reason": "Typed 500 instead of 50", "…": "…" },
      { "type": "sale", "id": "…", "receiptNumber": "K7M-0042", "amountMinor": 30000, "balanceChangeMinor": 30000, "balanceAfterMinor": 30000, "…": "…" }
    ]
  }
  ```

| Field | Meaning |
|---|---|
| `entries[].type` | `sale`, `repayment`, `repayment_reversal`, `write_off`, `write_off_reversal`, `opening_debt`, `opening_debt_reversal`, and (since BE10) `return` and `exchange` (see Enums). A `return` or `exchange` entry also has `saleId`, `saleReceiptNumber`, `refundMinor` and `refundMethod`; its `amountMinor` is the value that came back and `balanceChangeMinor` is its exchange credit minus its debt part and what it kept as credit. |
| `amountMinor` | The record's amount (for a sale: its total). |
| `balanceChangeMinor` | What it did to the balance: + owed (a sale's credit part, a debt brought forward, a reversed payment), − paid. A cash sale changes nothing. |
| `balanceAfterMinor` | The balance right after it. The newest entry's equals `balanceMinor`. |
| `effectiveAt` | When it counts (a debt brought forward: the start of its `owedSince` day; everything else: when recorded). |
| `reversesId`, `reversesReceiptNumber`, `reason` | For a reversal: what it cancels and why. Show the original with "Corrected"/"Reversed" and the reason beneath it. |
| `owedSince` | Debts brought forward only. |
| `method`, `receiptNumber`, `note` | When the record has them. |

- **Errors:** `404 NOT_FOUND` (no such customer in this business), plus the business-endpoint errors. **Rate limit:** none. **Available since:** BE9.

---

## Sync

Push first, then pull, every time the app syncs (on opening, every few minutes, after a save, when the network comes back). Both are business endpoints for **every role**, signed.

### POST /api/sync/push

Sends the outbox: at most **200** operations, **oldest first**. Each is processed **in order**, in its own transaction, and gets its own result; one rejected operation doesn't stop the others.

- **Who:** any member. **Business:** yes. **Signed:** yes.
- **Request:**

  ```json
  {
    "deviceId": "3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c",
    "operations": [
      {
        "opId": "6d0f8a1e-2b3c-4d5e-8f9a-0b1c2d3e4f5a",
        "type": "settings.update",
        "recordedOnline": true,
        "payload": { "baseVersion": 1, "changes": { "receiptNote": "Goods sold are returnable within 7 days" } }
      }
    ]
  }
  ```

| Field | Rules |
|---|---|
| `deviceId` | This phone's device ID for this business: the same as `X-Device-Id` (otherwise `400 VALIDATION_FAILED`, `fields.deviceId`). |
| `operations` | 0–200 operations, oldest first (more: `400 VALIDATION_FAILED`). |
| `practiceNumber` | **Practice shop only, required there** (BE16): the number this phone's practice records belong to. Missing: `400 VALIDATION_FAILED`; old: `409 PRACTICE_RESET`. Leave it out for a real business. |
| `operations[].opId` | A UUID made on the phone **when the record was saved**, kept with the outbox entry and **never changed**, even across retries. It's what makes retries safe. |
| `operations[].type` | One of the types in "Sync operations" below. |
| `operations[].recordedOnline` | Whether the phone had a connection when the record was made (a hint, used for the clock-skew flag from BE8). Default `false`. |
| `operations[].payload` | The operation's fields (see each type). |

- **Response 200:**

  ```json
  {
    "results": [
      { "opId": "6d0f…", "status": "saved", "result": { "version": 2 } },
      { "opId": "7e1a…", "status": "duplicate", "result": { "version": 2 } },
      { "opId": "8f2b…", "status": "rejected", "error": { "code": "FORBIDDEN", "message": "Your role can't do this." } }
    ],
    "serverTime": "2026-11-09T10:00:00.000Z"
  }
  ```

**What to do with each result** (one per operation, in the same order):

| `status` | Meaning | What the app does |
|---|---|---|
| `saved` | Applied now. `result` holds what the type returns (e.g. the new `version`, and for products and sizes `warnings`). | Store the result on the local record; remove the operation from the outbox (in one local transaction). Show any `warnings` (they never undo the save). |
| `duplicate` | Already applied earlier (a retry whose first answer was lost). `result` is the same as the first time. | Exactly as for `saved`. Nothing was applied twice. |
| `rejected` | Refused, **permanently**: sending it again will always give the same answer. `error.code` says why (and `error.fields` for a payload problem). | Move it to **"Needs attention"** with the message; never drop it silently. `OP_ID_CONFLICT`: mark "App problem: tell the developer" (it means this phone sent two different things with one ID, a bug). |

Rejection codes in results: `INVALID_PAYLOAD` (the operation or its payload is malformed; `fields` says where, as a path inside the payload, e.g. `fields.name`; nothing was stored, so a **corrected** operation may reuse the `opId`), `UNKNOWN_OPERATION` (no such type), `OP_ID_CONFLICT`, `FORBIDDEN` (this person's role can't do it), `VALIDATION_FAILED` (a business rule, with `fields`), `NOT_FOUND`, `ID_TAKEN`, `SIZES_NOT_ALLOWED`, `SIZE_HAS_STOCK`, `UNIT_LOCKED`, `SALE_TOTALS_MISMATCH`, `PRICE_VERSION_MISMATCH`, `UNKNOWN_PRICE_VERSION`, `RECEIPT_NUMBER_TAKEN`, `RECEIPT_NUMBER_INVALID`, `PAYMENT_METHOD_UNKNOWN`, `CUSTOMER_OWES`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`, `CORRECTION_TOTALS_MISMATCH`. Each type lists its own.

- **Errors (the whole request):** `400 VALIDATION_FAILED` (`deviceId`, too many operations), `429 RATE_LIMITED`, plus the business-endpoint errors. **Any 5xx, a timeout or a network error is temporary**: keep every operation in the outbox and push again later (operations already saved come back as `duplicate`). A 5xx is never a rejection.
- **Rate limit:** 120 sync requests (push and pull together) per 15 minutes per person. **Available since:** BE5.

### GET /api/sync/pull

Everything that changed after the phone's cursor, page by page.

- **Who:** any member. **Business:** yes. **Signed:** yes.
- **Request:** `GET /api/sync/pull?since=<cursor>&limit=<1..500>` (`since` default 0, `limit` default and maximum 500). **Practice shop only, required there:** `&practiceNumber=<number>` (BE16). Sign the path **with** its query string exactly as sent.
- **Response 200:**

  ```json
  {
    "rows": [
      { "type": "settings", "serverSeq": 41, "data": { "businessName": "Ama Fabrics", "version": 3, "…": "…" } },
      { "type": "location", "serverSeq": 42, "data": { "id": "…", "name": "Ama Fabrics", "type": "shop" } }
    ],
    "nextCursor": 45,
    "hasMore": false,
    "watermark": 45
  }
  ```

| Field | Meaning |
|---|---|
| `rows` | The changed rows **this person may see**, in `serverSeq` order. A row with an ID the phone already has **replaces** its local copy (match by **type and ID**: two rows of different types can share a `serverSeq`, the owner's `membership` and `teamMember` rows for one person). Row types: see "Pull rows". |
| `nextCursor` | The last sequence number the server **scanned** (not the last row returned). Save it as the new cursor **in the same local transaction** as the rows. A page can have **no rows** and still move the cursor (rows this person may not see); that's normal. |
| `hasMore` | `true`: ask again with `since=nextCursor` straight away. |
| `watermark` | The business's last sequence number when this pull started. Changes made during the pull come in the next one; nothing is skipped. |

- A new phone starts with `since=0` and pages through everything.
- **Errors:** `400 VALIDATION_FAILED` (bad `since`/`limit`), `429 RATE_LIMITED`, plus the business-endpoint errors (`ACCESS_REMOVED` and `DEVICE_REVOKED` mean: wipe this business's local data).
- **Rate limit:** shared with push (above). **Available since:** BE5.

---

## Sync operations

Every operation type a phone may push, with its payload, who may send it, and its results. More types arrive with each feature (products in BE6, stock in BE7, sales in BE8…).

#### `settings.update`

The owner changes the business's settings (More → Business settings). Editable records follow **"last change received wins, with history"**: send the `version` the phone had when the person started editing (`baseVersion`). The change is applied even if someone changed the settings in between (the server records that as a conflict in its history), and the new `version` comes back.

- **Who:** owner only (others: `rejected` `FORBIDDEN`). **Since:** BE5.
- **Payload:**

  ```json
  { "baseVersion": 2, "changes": { "businessName": "Ama Fabrics & Shoes", "paymentMethods": ["cash", "mobile_money"] } }
  ```

| Field | Rules |
|---|---|
| `baseVersion` | The settings `version` the phone had (integer ≥ 1). |
| `changes` | At least one of the fields below; any other field is refused (`INVALID_PAYLOAD`). |
| `changes.businessName` | 1–60 characters. Shown in the header, receipts, statements. |
| `changes.receiptPhone` | 1–20 characters, or `null` (none). The shop's number printed on receipts. |
| `changes.receiptNote` | Up to 120 characters, or `null`. Printed at the bottom of receipts. |
| `changes.defaultLanguage` | A language tag (`en`, `tw`): the default for new customers' messages. |
| `changes.lowStockThreshold` | Integer 0–100000. A size is "Low" at or below it (unless the product has its own level). |
| `changes.returnPeriodDays` | Integer 0–365. Returns after this get a warning (BE10). |
| `changes.defaultCreditLimitMinor` | Integer ≥ 0 in minor units, or `null` (no default limit). Copied to new customers (BE9). |
| `changes.paymentMethods` | Non-empty list of payment-method codes **offered in the business's country** (`GET /api/reference`: `cash`, `mobile_money` in Ghana). |

- **Result (`saved`):** `{ "version": 3 }`, the new version. Update the local settings row; the full row also comes in the next pull.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD` (`fields`), `VALIDATION_FAILED` (`fields.paymentMethods`: a method not offered in this country).

#### `product.upsert`

Adds a product, or edits one (name, type, unit, prices, photo, hide/show). One operation per product; its sizes are separate `size.upsert` operations **after** it in the outbox.

- **Who:** owner and manager (associates: `rejected` `FORBIDDEN`). **Only the owner may send `costMinor`**: from a manager the operation is rejected `FORBIDDEN` (`fields.costMinor`); never put a cost field in a manager's form. **Since:** BE6.
- **Add** (`baseVersion: null`, a new `productId` made with `crypto.randomUUID()` when the person saves):

  ```json
  {
    "productId": "d52137d3-810d-4235-a7b7-c66b25412e04",
    "baseVersion": null,
    "fields": { "name": "Black sandal", "type": "shoes", "unit": "pair", "retailMinor": 12000, "wholesaleMinor": 10000, "costMinor": 8000 }
  }
  ```

- **Edit** (`baseVersion`: the product's `version` on the phone when the person started editing; only the fields that changed):

  ```json
  { "productId": "d52137d3-810d-4235-a7b7-c66b25412e04", "baseVersion": 1, "fields": { "retailMinor": 13000, "isHidden": false } }
  ```

| Field | Rules |
|---|---|
| `productId` | UUID made on the phone. |
| `baseVersion` | `null` to add; the version edited, to edit. Editing an unknown product: `NOT_FOUND`; adding with an ID the business already has: `VALIDATION_FAILED` (`fields.baseVersion`). |
| `fields` | At least one field; any other field is refused (`INVALID_PAYLOAD`). |
| `fields.name` | 1–80 characters (spaces at the ends and doubled spaces are removed). **Required to add.** Messages: "Enter a product name.", "Use a shorter name (up to 80 characters)." |
| `fields.type` | `clothing`, `shoes`, `fabric` or `other`. **Required to add.** |
| `fields.unit` | `piece`, `pair`, `set`, `dozen`, `yard` or `custom` (the shop's own word, in `unitLabel`). Fabric: `piece` or `yard` only (`VALIDATION_FAILED`, `fields.unit`: "Fabric is sold by the piece or by the yard."). **Required to add.** |
| `fields.unitLabel` | 1–20 characters, required when `unit` is `custom` ("Enter the unit's name."); ignored (stored as `null`) for other units. |
| `fields.retailMinor` | Integer, minor units, from 1 up to 1,000,000 in the business's currency (GH₵ 1,000,000.00 = `100000000`). **Required to add.** Above the limit: `VALIDATION_FAILED` (`fields.retailMinor`). |
| `fields.wholesaleMinor` | Same range, or `null` (none: wholesale sales use the retail price). |
| `fields.costMinor` | Same range, or `null`. **Owner only.** **Required when the owner adds** a product (`VALIDATION_FAILED`, `fields.costMinor`: "Enter the cost price."); a manager's product is saved without it and shows in the owner's **"Cost price needed"** list (products whose pulled `costMinor` is `null`). A manager's edit keeps the existing cost. |
| `fields.lowStockLevelUnits` | Integer ≥ 0 **in units** (half yards for yard products), or `null` to use the business's `lowStockThreshold` (Decision 2-2). Since BE7. |
| `fields.lowStockWarnings` | `false` turns low-stock warnings off for this product (default `true`). Since BE7. |
| `fields.isHidden` | `true` hides the product from the selling list (past sales and reports keep it); `false` shows it again. Products are never deleted. |
| `fields.photoId` | The product's photo: a UUID, or `null` for no photo. **The photo may not be uploaded yet** (it's uploaded separately, see Product photos): any well-formed UUID is accepted. A photo change is an ordinary edit (new `version`, prices unchanged). Since BE6.5. |

The server sets `unitScale` itself (2 for `yard`, so 2.5 yards is 5 units; 1 for everything else).

- **Result (`saved`):** `{ "productId": "d521…", "version": 2, "warnings": [] }`. Keep `version` on the local product (it's the next `baseVersion`, and what a sale names as `productVersion` from BE8). The full row also comes in the next pull.
- **Warnings** (in `result.warnings`; the product **is saved**, show them so the person can change it):

| `code` | When | Words |
|---|---|---|
| `WHOLESALE_ABOVE_RETAIL` | The wholesale price is higher than the retail price. | "The wholesale price is higher than the retail price." |
| `BELOW_COST` | A selling price is below the cost price. **Owner only** (never sent to a manager). | "This price is below your cost price." |
| `PRODUCT_NAME_DUPLICATE` | Another product of the business (hidden ones too) has the same name, ignoring capitals and spaces. `productId`: that product. | "You already have a product with this name." with **Open it** and **Change the name**. |

  Duplicate names are **never rejected**: two phones may add the same product offline and each sell it before syncing. Only the one the server receives second gets the warning (the first had no twin yet); the first phone sees the other product in its next pull, so the app should also check names locally.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD` (`fields`), `VALIDATION_FAILED` (`fields`), `NOT_FOUND`, `ID_TAKEN`, `SIZES_NOT_ALLOWED` (changing a product with sizes to fabric: "Fabric has no sizes."), `UNIT_LOCKED` (since BE7: switching between `yard` and another unit once the product has any stock movement or count).

#### `size.upsert`

Adds a size to a product, or edits one (label, position, its own prices, remove/restore). Fabric has no sizes; a product with no sizes simply has none.

- **Who:** owner and manager; **`costMinor` owner only** (as for products). **Since:** BE6.
- **Add:**

  ```json
  { "sizeId": "6c2e…", "productId": "d521…", "baseVersion": null, "fields": { "label": "42", "sortOrder": 12, "retailMinor": 14000 } }
  ```

- **Edit:** `{ "sizeId": "6c2e…", "productId": "d521…", "baseVersion": 1, "fields": { "isActive": false } }`

| Field | Rules |
|---|---|
| `sizeId` | UUID made on the phone. |
| `productId` | The size's product (it must be in the business, otherwise `NOT_FOUND`; a size can't move to another product: `VALIDATION_FAILED`, `fields.productId`). |
| `baseVersion` | `null` to add; the size's `version` edited, to edit. |
| `fields.label` | 1–20 characters, e.g. `42`, `XL`, `3Y`. **Required to add.** |
| `fields.sortOrder` | Integer, its position (sizes always show by `sortOrder`, never alphabetically). **Required to add.** |
| `fields.retailMinor`, `fields.wholesaleMinor` | This size's own price, or `null` to use the product's (AC19: for example sizes 42–46 cost more). Same range as product prices. |
| `fields.costMinor` | This size's own cost, or `null` to use the product's. **Owner only.** |
| `fields.isActive` | `false` removes the size from sale (it's kept for history); `true` brings it back. A size whose stock isn't 0 (above or below) can't be removed: `SIZE_HAS_STOCK`, "This size still has 3 in stock." (since BE7). |

A product has at most **60 sizes** (`VALIDATION_FAILED`, `fields.label`).

- **Result (`saved`):** `{ "sizeId": "6c2e…", "version": 1, "warnings": [] }`. Keep `version` (the next `baseVersion`, and a sale's `sizeVersion` from BE8).
- **Warnings:** `WHOLESALE_ABOVE_RETAIL` and `BELOW_COST` (owner only), using the prices this size really sells at (its own, else the product's); **`SIZE_LABEL_DUPLICATE`** with `sizeId`, when another active size of the product has the same label ("This product already has this size.").
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED`, `NOT_FOUND`, `ID_TAKEN`, `SIZES_NOT_ALLOWED`, `SIZE_HAS_STOCK`.

**A product with sizes, added offline:** push the `product.upsert` first, then one `size.upsert` per size, in one or more pushes (200 operations per push at most). If the product is rejected, its sizes come back `NOT_FOUND`: show them under the product in "Needs attention".

#### `stock.create`

Goods in or out of one size (or one product without sizes) at one shop: **opening** stock (the starting stock when a product is added: push it right after the product's `product.upsert` and `size.upsert`), a **restock** (a delivery: one operation per size with a quantity; empty boxes send nothing), or a **removal** (with a reason). A **permanent record**: never changed; a mistake is balanced by another movement.

- **Who:** owner and manager (associates: `FORBIDDEN`, Decision F-17). Sales, returns and exchanges make their own movements (BE8, BE10). **Since:** BE7.
- **Payload:**

  ```json
  {
    "movementId": "4b0d…", "type": "removal", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…",
    "quantityUnits": 2, "reason": "damaged", "note": "Torn strap", "recordedAt": "2026-11-10T10:15:00.000Z"
  }
  ```

| Field | Rules |
|---|---|
| `movementId` | UUID made on the phone when the person saves. |
| `type` | `opening`, `restock` or `removal`. |
| `locationId` | The shop (from the `location` pull row; one shop at launch). Unknown: `NOT_FOUND`. |
| `productId`, `sizeId` | The product, and its size; `sizeId` is **required when the product has active sizes** (`fields.sizeId`: "Choose a size.") and `null` when it has none. A size of another product: `VALIDATION_FAILED`. No `opening` or `restock` into a removed size ("This size has been removed."); a removal is allowed. |
| `quantityUnits` | **Positive** integer **in units** (the server stores removals as negative): from 1 to 100,000 in the product's unit, so for yard products 1 to 200,000 half yards (**2.5 yards = 5**). Fractions other than half yards: refuse on the phone with "Use whole or half yards (for example, 2.5)." |
| `reason` | **Removals only, required:** `damaged`, `lost`, `supplier_return`, `used`, `other` (see Enums). Other types must not send it. |
| `note` | 1–200 characters, optional; **required when the reason is `other`** ("Write what happened."). A restock's note can hold the supplier's name. |
| `recordedAt` | When the person saved it, from the phone's clock, UTC ISO 8601 (`toISOString()`). |

- **Never blocked for short stock** (Decision 2-3, F-8, changed 17 Nov 2026): when a removal is more than the phone shows, the app **warns and asks** ("This phone shows only 3 in stock. Take out 5 anyway?") and saves when the person confirms (Epic 2, AC7). Another phone may have added stock offline, and a real removal (such as damaged goods) must always be recordable. The server **always accepts** it and flags `belowZeroOnArrival` if stock went below zero.
- **Result (`saved`):** `{ "movementId": "4b0d…", "stockOnHandUnits": 3, "flags": { "belowZeroOnArrival": false, "clockSkew": false } }`.
- **`flags`** (set once when saved, never changed; also in the pull row):
  - `belowZeroOnArrival`: the size's stock was below zero right after this record arrived. **Current stock always comes from the stock rule**, never from this flag (later records may fix it).
  - `clockSkew`: `recordedAt` is more than 10 minutes in the future, or the record says it was made online (`recordedOnline`) and arrived more than 10 minutes from `recordedAt`.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields`: `sizeId`, `quantityUnits`, `reason`, `note`), `NOT_FOUND`, `ID_TAKEN`.

#### `stockCount.create`

A physical count of one size at one shop (AC10–AC12, Decision 2-5): the number **on the shelf**, plus what the phone showed when counting. The difference is **worked out, never sent**. A permanent record.

- **Who:** owner and manager (associates: `FORBIDDEN`). **Since:** BE7.
- **Payload:**

  ```json
  {
    "countId": "9a1e…", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…",
    "countedUnits": 8, "baselineUnits": 10, "baselineCursor": 120,
    "reason": "lost_or_stolen", "note": null, "recordedAt": "2026-11-10T10:00:00.000Z"
  }
  ```

| Field | Rules |
|---|---|
| `countId` | UUID made on the phone. |
| `locationId`, `productId`, `sizeId` | As in `stock.create` (a removed size can be counted). |
| `countedUnits` | What is on the shelf, **in units** (half yards for yard products), 0 or more, at most 100,000 in the product's unit. |
| `baselineUnits` | What the phone showed for this size when the count was made (may be below zero). |
| `baselineCursor` | The phone's pull cursor at that moment. |
| `reason` | **Only when `countedUnits` ≠ `baselineUnits`, and then required:** `damaged`, `lost_or_stolen`, `miscounted_before`, `other` (see Enums). When they match, send no reason (the count is "Checked, correct"); a reason then is refused. |
| `note` | 1–200 characters, optional; **required when the reason is `other`**. |
| `recordedAt` | When the count was made (phone clock, UTC ISO 8601). |

- **Result (`saved`):** `{ "countId": "9a1e…", "expectedUnits": 10, "differenceUnits": -2, "stockOnHandUnits": 8 }`: the difference **as the server knows it now**. Records that arrive later can change it (that's the point); always show the difference worked out with the stock rule from the pulled rows.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields`: `sizeId`, `countedUnits`, `reason`, `note`), `NOT_FOUND`, `ID_TAKEN`.

#### `customer.upsert`

Adds a customer (anyone, AC1; also in the middle of a sale, AC15), or edits one (owner and manager, AC5–AC9).

- **Who:** adding: every role. Editing (`baseVersion` a number): owner and manager (associates: `FORBIDDEN`). **`creditLimitMinor`: owner only** (from anyone else the operation is rejected `FORBIDDEN`, `fields.creditLimitMinor`). **Since:** BE8 (adding), BE9 (editing).
- **Add:**

  ```json
  { "customerId": "7c1d…", "baseVersion": null, "fields": { "name": "Ama Owusu", "phone": "024 555 1234", "language": "tw" } }
  ```

- **Edit** (`baseVersion`: the customer's `version` when the person started editing; only the fields that changed):

  ```json
  { "customerId": "7c1d…", "baseVersion": 1, "fields": { "phone": "020 111 2222", "creditLimitMinor": 50000 } }
  ```

| Field | Rules |
|---|---|
| `customerId` | UUID made on the phone. A sale can name it straight after, in the same push. |
| `baseVersion` | `null` to add; the version edited, to edit ("last change received wins, with history", like products). |
| `fields.name` | 1–**80** characters (trimmed, double spaces removed). **Required to add.** |
| `fields.phone` | A mobile number read with the business's country, stored E.164, or `null` (none) (`VALIDATION_FAILED`, `fields.phone`: "Enter a valid mobile number, for example 024 123 4567."). |
| `fields.language` | Language tag for the customer's receipts and messages; default the business's `defaultLanguage`. |
| `fields.creditLimitMinor` | Integer ≥ 0 in minor units, or `null` (no limit). **Owner only.** When adding without it, the business's `defaultCreditLimitMinor` is copied in. |
| `fields.isHidden` | `true` hides the customer from lists; **refused while their balance isn't 0** (`CUSTOMER_OWES`). `false` shows them again. Customers are never deleted. |
| `fields.remindersPausedUntil` | A business date (`YYYY-MM-DD`) or `null`. **Owner and manager only** (from an associate, also when adding: `FORBIDDEN`). Pauses reminders until that date for an agreed payment plan (Epic 5 AC8): the customer isn't due before it and is due again **on** it; `null` ends the pause early. A past date simply means "not paused". Never changes the balance. Since BE13. |

The balance and `oldestUnpaidAt` are never sent by the phone.

- **Result (`saved`):** `{ "customerId": "7c1d…", "version": 2, "warnings": [] }`.
- **Warning** (the customer **is saved**): **`CUSTOMER_PHONE_DUPLICATE`** with `customerId`, when another customer already has this phone number (AC3: "Ama Mensah already has this number" with **Open her** / **Save anyway**; family members share phones).
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED`, `NOT_FOUND` (editing a customer that isn't in this business), `ID_TAKEN`, `CUSTOMER_OWES`.

#### `sale.create`

One confirmed sale (AC18–AC19): its lines, payments and the customer if any. Saved **in one piece** with its stock movements (one per line) and the receipt number. A **permanent record**: nobody can ever change or delete it; mistakes are fixed by corrections (BE10).

- **Who:** every role (an associate's sales come back to them only). **Since:** BE8.
- **Payload:**

  ```json
  {
    "saleId": "2f6a…", "receiptNumber": "K7M-0042", "locationId": "c5ba…", "customerId": "7c1d…", "priceType": "retail",
    "items": [
      { "itemId": "91b0…", "productId": "d521…", "sizeId": "6c2e…", "quantityUnits": 2, "productVersion": 3, "sizeVersion": 1,
        "setPriceMinor": 12000, "agreedPriceMinor": 11000, "lineTotalMinor": 22000, "priceNote": "Bargained" },
      { "itemId": "a3c4…", "productId": "e7f8…", "sizeId": null, "quantityUnits": 5, "productEditOpId": "0e5f…",
        "setPriceMinor": 1505, "agreedPriceMinor": 1505, "lineTotalMinor": 3763 }
    ],
    "payments": [ { "paymentId": "b6d2…", "method": "cash", "amountMinor": 20000 }, { "paymentId": "c8e9…", "method": "mobile_money", "amountMinor": 5000 } ],
    "subtotalMinor": 25763, "paidMinor": 25000, "creditMinor": 763,
    "recordedAt": "2026-11-12T09:15:00.000Z"
  }
  ```

| Field | Rules |
|---|---|
| `saleId` | UUID made on the phone when the sale is confirmed. |
| `receiptNumber` | `<this phone's deviceCode>-<counter>`, e.g. `K7M-0042`: made on the phone, one counter per business on the phone, never reused. Another phone's code: `RECEIPT_NUMBER_INVALID`; a number already used: `RECEIPT_NUMBER_TAKEN`. |
| `locationId` | The shop. |
| `customerId` | A customer of the business, or `null`. **Required when any part is on credit** (`fields.customerId`: "Choose a customer for the part on credit."). |
| `priceType` | `retail` or `wholesale`, for the whole sale (Decision 3-5). |
| `items` | 1–100 lines. |
| `items[].itemId` | UUID made on the phone. It is also the **ID of the sale's stock movement** for this line, so the phone's own copy of that movement matches the one it pulls. Returns (BE10) point at it. |
| `items[].productId`, `sizeId` | The product and its size (`null` without sizes). A hidden product or removed size is **still saved** (the goods have gone): the phone stops new sales of them (AC5). |
| `items[].quantityUnits` | Integer **units**, 1 to 100,000 in the product's unit (yard products: half yards, so 2.5 yards = 5). |
| `items[].productVersion` **or** `productEditOpId` | Exactly one: the product's `version` the phone was showing, or, when the phone edited the product itself and hasn't had the answer yet, that edit's `opId` (the edit must come earlier in the outbox). |
| `items[].sizeVersion` **or** `sizeEditOpId` | The same for the size; neither when `sizeId` is `null`. |
| `items[].setPriceMinor` | The set price of that version, by the **sale rule** (below). Anything else: `PRICE_VERSION_MISMATCH`. |
| `items[].agreedPriceMinor` | The price the customer agreed, per unit of the product's unit (per yard for yards), 0 or more (any price, Decision 3-1). |
| `items[].lineTotalMinor` | By the **sale rule**: `quantityUnits × agreedPriceMinor ÷ unitScale`, **rounded to the nearest minor unit, halves up**. |
| `items[].priceNote` | 1–200 characters; **required when the agreed price differs from the set price** (AC9: a quick note such as "Bargained", or typed). |
| `payments` | 0–10, **one per method** (cash and MoMo split = two). `method`: a payment-method code; the business's `paymentMethods` are the ones to offer. `amountMinor` ≥ 1. A code that doesn't exist: `PAYMENT_METHOD_UNKNOWN`; a real method the business has since switched off: saved and flagged `methodDisabled`. |
| `subtotalMinor` | The sum of the line totals. |
| `paidMinor` | The sum of the payments; never more than the subtotal. |
| `creditMinor` | `subtotalMinor − paidMinor` (0 or more). |
| `recordedAt` | When the sale was confirmed (phone clock, UTC ISO 8601). |

- **The server recalculates everything** from the versions and the sale rule; the phone's figures must match exactly, otherwise `SALE_TOTALS_MISMATCH` (`fields` names the field and the expected value). The **cost** is set by the server from the same version; never send one.
- **Never refused for what happened in the shop:** stock below zero, over the customer's credit limit (even an associate's sale: the **phone** stops associates, AC16), below cost, an older price, a rounded half yard, a switched-off payment method. The sale is **saved and flagged** (see Enums, "sale flag").
- **What the sale changes:** stock (one `sale` movement per line, ID = `itemId`), the customer's `balanceMinor` (+ the credit part) and `oldestUnpaidAt`, and on the business's first money record `localeLocked` becomes `true`.
- **Result (`saved`):** `{ "saleId": "2f6a…", "receiptNumber": "K7M-0042", "subtotalMinor": 25763, "paidMinor": 25000, "creditMinor": 763, "flags": { … } }`; `flags` only those this person may see.
- **Rejected:** `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields`: `items.N.priceNote`, `items.N.quantityUnits`, `customerId`, `payments.N.method`), `NOT_FOUND` (product, size, customer or shop not in this business), `SALE_TOTALS_MISMATCH`, `PRICE_VERSION_MISMATCH`, `UNKNOWN_PRICE_VERSION`, `RECEIPT_NUMBER_TAKEN`, `RECEIPT_NUMBER_INVALID`, `PAYMENT_METHOD_UNKNOWN`, `ID_TAKEN`. Each is permanent: "Needs attention".

#### `repayment.create`

A customer pays off some or all of what they owe (AC11–AC14), or a **reversal** of a wrong repayment (AC16). Both have a receipt number from the phone's counter. A permanent record.

- **Who:** every role records repayments (F-17). **Reversals: owner and manager** (associates: `FORBIDDEN`). **Since:** BE9.
- **A repayment:**

  ```json
  { "repaymentId": "5a1b…", "receiptNumber": "K7M-0043", "customerId": "7c1d…", "amountMinor": 5000, "method": "mobile_money", "note": "MoMo ref 8812", "recordedAt": "2026-11-20T09:30:00.000Z" }
  ```

- **A reversal** (cancels the original **in full**; the server copies its amount, customer and method; then record the right amount as a new repayment):

  ```json
  { "repaymentId": "6c2d…", "receiptNumber": "K7M-0044", "customerId": "7c1d…", "correctsRepaymentId": "5a1b…", "correctionReason": "Typed 500 instead of 50", "recordedAt": "2026-11-20T10:00:00.000Z" }
  ```

| Field | Rules |
|---|---|
| `repaymentId` | UUID made on the phone. |
| `receiptNumber` | From this phone's counter, as for sales (`RECEIPT_NUMBER_INVALID`, `RECEIPT_NUMBER_TAKEN`). A reversal gets its own number; its receipt says **"Reversal of K7M-0043"** (the original's `receiptNumber`, also in the result as `reversesReceiptNumber`). |
| `customerId` | The customer. For a reversal: the original's customer (otherwise `NOT_FOUND`). |
| `amountMinor` | Repayment only: integer ≥ 1. **Never blocked:** when it's more than the phone shows owed, the app warns and asks ("This phone shows Ama owes GH₵ 120.00. Record GH₵ 150.00 anyway? The extra GH₵ 30.00 becomes credit.") and saves when the person confirms (Epic 4 AC13). The server always accepts it: the extra becomes credit, and the repayment is flagged `overpaid`. |
| `method` | Repayment only: a payment-method code (`cash`, `mobile_money`). Unknown code: `PAYMENT_METHOD_UNKNOWN`; a real method the business has switched off: saved and flagged `methodDisabled`. |
| `note` | Repayment only, optional, 1–200 characters (for example a MoMo reference). |
| `correctsRepaymentId`, `correctionReason` | Reversal only: the repayment to cancel, and why (1–200 characters). Once only (`ALREADY_REVERSED`); a reversal can't be reversed (`CANNOT_REVERSE_A_REVERSAL`). |
| `recordedAt` | When it was confirmed (phone clock, UTC ISO 8601). |

- **Never refused for being more than owed** (Decision 4-5, AC24): two phones may each take money offline. The extra becomes **credit** (the balance goes below zero: "Shop owes Ama GH₵ 20.00"), the next credit sale uses it first (AC25), and the repayment is flagged `overpaid` for the owner and manager.
- **Result (`saved`):** `{ "repaymentId": "5a1b…", "receiptNumber": "K7M-0043", "balanceMinor": 7000, "flags": { … } }` (`balanceMinor`: the customer's balance after it, as the server knows it now; a reversal also has `reversesReceiptNumber`). `flags`: only those this person may see.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `NOT_FOUND`, `RECEIPT_NUMBER_INVALID`, `RECEIPT_NUMBER_TAKEN`, `PAYMENT_METHOD_UNKNOWN`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`, `ID_TAKEN`.

#### `debtWriteOff.create`

The owner writes off a debt that will never be paid (all or part, AC22), or reverses a wrong write-off in full (AC23b). No receipt. A permanent record; it counts as a loss in the owner's figures.

- **Who:** **owner only**, for both (others: `FORBIDDEN`, AC23). **Since:** BE9.
- **Payload:** `{ "writeOffId": "…", "customerId": "7c1d…", "amountMinor": 5000, "reason": "moved", "note": null, "recordedAt": "…" }`, or a reversal `{ "writeOffId": "…", "customerId": "7c1d…", "correctsDebtWriteOffId": "…", "correctionReason": "Wrong amount", "recordedAt": "…" }`.

| Field | Rules |
|---|---|
| `amountMinor` | Integer ≥ 1. The phone offers at most the balance. |
| `reason` | `moved`, `died`, `disputed`, `other` (see Enums); **`other` needs a `note`** ("Write what happened."). |
| `note` | Optional, 1–200 characters. |
| `correctsDebtWriteOffId`, `correctionReason` | Reversal only, as for repayments (once only; never of a reversal). Example: GH₵ 500.00 written off instead of GH₵ 50.00: reverse it (she owes the GH₵ 500.00 again), then write off GH₵ 50.00. |

- **Result (`saved`):** `{ "writeOffId": "…", "balanceMinor": 55000 }`.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields.note`), `NOT_FOUND`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`, `ID_TAKEN`.

#### `openingDebt.create`

A **debt brought forward** from the notebook (AC27–AC30, Decision 4-8): what a customer already owed before the shop used the app, with the date it started. Counted in the balance, Who owes, the debt's age and reminders; **never** in a day's sales or profit. Or a reversal of a wrong one (AC29).

- **Who:** owner and manager (associates: `FORBIDDEN`, AC30). **Since:** BE9.
- **Payload:** `{ "openingDebtId": "…", "customerId": "7c1d…", "amountMinor": 30000, "owedSince": "2026-10-11", "note": "From the notebook", "recordedAt": "…" }`, or a reversal `{ "openingDebtId": "…", "customerId": "7c1d…", "correctsOpeningDebtId": "…", "correctionReason": "Typed twice", "recordedAt": "…" }`.

| Field | Rules |
|---|---|
| `amountMinor` | Integer ≥ 1. |
| `owedSince` | The business date the debt started (`YYYY-MM-DD`, the business's time zone); may be in the past, **not in the future** (`fields.owedSince`: "The date can't be in the future."). The debt counts from the **start of that day** in the business's time zone. |
| `note` | Optional, 1–200 characters. |
| `correctsOpeningDebtId`, `correctionReason` | Reversal only, as for repayments. |

- **Result (`saved`):** `{ "openingDebtId": "…", "balanceMinor": 30000 }`.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields.owedSince`), `NOT_FOUND`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`, `ID_TAKEN`.

#### `correction.create`

A **return** (`type: "return"`) or an **exchange** (`type: "exchange"`, since BE10 Part B) of items from one sale (Epic 3B, AC26–AC37). A **permanent record** with its own receipt number from the phone's counter; the original sale never changes (show it as "Partly returned" or "Returned" with its corrections beneath it, worked out from the `correction` rows). There is **no reversal** of a correction (see below).

- **Who:** every role, but a **sales associate only on their own sales** (Decision 3-4: anyone else's is `FORBIDDEN`; show "Ask the manager"). Owner and manager: any sale. **Since:** BE10.
- **Payload:**

  ```json
  {
    "correctionId": "3d9c…", "type": "return", "receiptNumber": "K7M-0051", "locationId": "c5ba…",
    "saleId": "2f6a…", "customerId": "7c1d…", "reason": "wrong_size", "note": null,
    "items": [
      { "itemId": "8e41…", "saleItemId": "91b0…", "quantityUnits": 1, "priceMinor": 11000, "condition": "restock" },
      { "itemId": "8e42…", "saleItemId": "a3c4…", "quantityUnits": 2, "priceMinor": 1505, "priceNote": null, "condition": "damaged", "removalId": "b7f0…" }
    ],
    "valueInMinor": 12505, "debtReducedMinor": 763, "refundMinor": 11742, "refundMethod": "cash",
    "keptAsCreditMinor": 0, "noRefundMinor": 0, "recordedAt": "2026-11-21T10:15:00.000Z"
  }
  ```

| Field | Rules |
|---|---|
| `correctionId` | UUID made on the phone. |
| `type` | `return` or `exchange`. An exchange also has `outItems`, `valueOutMinor`, `extraPaidMinor`, `extraPaidMethod` and `extraCreditMinor` (below); a return must not. |
| `receiptNumber` | From this phone's counter, like sales and repayments (`RECEIPT_NUMBER_INVALID`, `RECEIPT_NUMBER_TAKEN`). |
| `locationId` | The shop. |
| `saleId` | The original sale (`NOT_FOUND` if not in this business). |
| `customerId` | **The sale's own customer** when it has one (anything else: `VALIDATION_FAILED`, `fields.customerId`). A sale **without** a customer (paid in full) may name a customer **only** to keep the value as credit for them; otherwise `null`. The phone names it so the server can lock the customer first. |
| `reason` | `wrong_size`, `wrong_item`, `faulty`, `changed_mind`, `seller_mistake`, `other` (see Enums); **`other` needs a `note`** ("Write what happened."). |
| `note` | 1–200 characters; required for reason `other` and whenever `noRefundMinor` > 0 ("Write why there is no refund."). |
| `items` | 1–100, **each sale line at most once** per correction. |
| `items[].itemId` | UUID made on the phone; also the ID of its `return_in` stock movement. |
| `items[].saleItemId` | The exact line of that sale (another sale's line: `NOT_FOUND`). |
| `items[].exchangeItemId` | **Instead of `saleItemId`** (exactly one of the two, else `INVALID_PAYLOAD`): an item that **went out in an earlier exchange of the same sale** (the correction row's item with `direction: "out"`), when the customer returns goods she got in an exchange. Same rules as a sale line: capped by how many went out (more: saved, `overReturn`), valued at the price it went out at (`priceMinor` of that item; lower with a note, never higher), and the return period counted from the **exchange's** date. Not an item of an exchange of this sale: `NOT_FOUND`. Since 25 Nov 2026. |
| `items[].quantityUnits` | Integer units (half yards for yard products), at least 1. **The phone stops more than it can see is left** (sold minus everything already returned that it knows); see `overReturn`. |
| `items[].priceMinor` | Value given back **per unit** (per yard for yards): the line's `agreedPriceMinor`, or **lower with `priceNote`** (0 allowed, with a note); **never higher** (`VALIDATION_FAILED`). |
| `items[].condition` | `restock` (back in stock) or `damaged` (returned, then removed as damaged in the same correction, Decision 3-9). |
| `items[].removalId` | **Only for `damaged`, required then:** a UUID for the damaged removal's stock movement. |
| `valueInMinor` | Σ each item's value by **the sale rule**: `quantityUnits × priceMinor ÷ unitScale`, rounded to the nearest minor unit, halves up. |
| `refundMinor`, `refundMethod` | Money given back, and how: a payment-method code (`cash`, `mobile_money`); a method the business has switched off is saved and flagged `methodDisabled`; unknown: `PAYMENT_METHOD_UNKNOWN`. Method only when `refundMinor` > 0. |
| `keptAsCreditMinor` | Kept as credit for the customer's next purchase (needs `customerId`). |
| `noRefundMinor` | Value the customer doesn't get back (with a `note`). |
| `debtReducedMinor` | **Worked out, not chosen:** `valueInMinor − refundMinor − keptAsCreditMinor − noRefundMinor` (≥ 0). It comes off **that same sale's** debts: its credit part and the credit part (`extraCreditMinor`) of any exchange of it, oldest first. A sale with no debt for this customer must have 0 here. |
| `recordedAt` | When it was confirmed (phone clock, UTC ISO 8601). |

**Exchanges only:**

| Field | Rules |
|---|---|
| `outItems` | 1–100 items going out: any product or size, **priced exactly like a sale line** (see `sale.create`): `itemId` (UUID; also its `exchange_out` movement's ID), `productId`, `sizeId`, `quantityUnits`, `productVersion` or `productEditOpId`, `sizeVersion` or `sizeEditOpId`, `setPriceMinor` (the set price of that version **for the original sale's `priceType`**), `agreedPriceMinor` (a different price needs `priceNote`), `lineTotalMinor` (the sale rule). Errors as for sales: `PRICE_VERSION_MISMATCH`, `UNKNOWN_PRICE_VERSION`, `NOT_FOUND`; a wrong line total is `CORRECTION_TOTALS_MISMATCH` (`fields.outItems.N.lineTotalMinor`). |
| `valueOutMinor` | Σ `outItems[].lineTotalMinor`. |
| `extraPaidMinor`, `extraPaidMethod` | When what goes out is worth **more** than what comes back: what the customer pays **now**, and how (a payment-method code; `methodDisabled` if switched off). |
| `extraCreditMinor` | The rest of that difference **on credit** (needs `customerId`): a new debt for the customer, counted from this exchange's `recordedAt`. |

**The two directions of an exchange.** `extraPaidMinor + extraCreditMinor` must equal `max(valueOutMinor − valueInMinor, 0)`; `debtReducedMinor + refundMinor + keptAsCreditMinor + noRefundMinor` must equal `max(valueInMinor − valueOutMinor, 0)` (so for a dearer swap they're all 0, and for a cheaper one the extra fields are 0). The cheaper side is settled **exactly like a return**: off that sale's debt first, then money back, credit or no refund. An even swap (size 40 for 41 at the same price) has everything 0.

**How the app settles a return (Decision 3-10, AC30):** with what the phone knows, (1) take the value **off what's still owed on that same sale first** (automatic, not a choice; the phone knows a sale's credit part and the repayments and returns it has for it), (2) then **money back** (cash or MoMo) up to what was paid for that sale (its payments, repayments of its debts, and money paid in its exchanges, less refunds already given), (3) then **kept as credit** or **no refund** (with a note). Show the split before confirming: "GH₵ 40.00 off what Ama owes for this sale, GH₵ 60.00 back in cash." The parts must add up exactly.

**What the server does:** recalculates the values and the debt part (`CORRECTION_TOTALS_MISMATCH` if they differ), saves the correction with its items, a `return_in` stock movement per item (and a `removal` with reason `damaged` for a damaged one), registers the receipt number, and updates the customer's balance (the debt part reduces **only that sale's** debt; if that debt is already paid, the rest becomes credit: "Shop owes Ama…"). **Never refused for what happened at the stall** (the money or goods have already changed hands); instead flagged:

| Flag | When | Who sees it |
|---|---|---|
| `overReturn` | More of a line came back (counting every earlier return the **server** has) than was sold: two phones returned the same item offline (Decision 3-11). The second to arrive is flagged; stock follows both until a count. | Owner, manager |
| `refundCheck` | Money back more than was paid for that sale (less earlier refunds, flagged ones included), or money back while debt on that sale was still owed. The amount over is kept as `refundExcessMinor` in the correction row. | Owner, manager |
| `afterReturnPeriod` | The sale is older than the business's `returnPeriodDays` (business days, sale date to correction date; Decision 3-2). The phone warns "This sale is 12 days old" and asks to confirm. | Owner, manager |
| `methodDisabled` | Money back in a method the business has switched off. | Owner, manager |
| `afterDayClose` | It arrived after its day was closed for that shop (since BE12). | Owner, manager |
| `belowZeroOnArrival` | Exchanges: an item going out took its stock below zero (never refused; as for sales). | Everyone who sees the correction |
| `belowCost` | Exchanges: an item went out below its cost. | **Owner only** |
| `olderPrice` | Exchanges: an item went out at an older version's price. | Owner, manager |
| `roundedLine` | Exchanges: an item's half-yard total was rounded. | Owner, manager |
| `clockSkew` | As for sales. | Everyone who sees the correction |

- **No reversal of a correction.** A mistaken return is fixed with a **new record**: goods that came back by mistake go out again as a **new sale** (at the right price, with a note); goods still unreturned can be returned later. Explain it in Help.
- **Result (`saved`):** `{ "correctionId": "3d9c…", "receiptNumber": "K7M-0051", "valueInMinor": 12505, "valueOutMinor": 0, "debtReducedMinor": 763, "extraPaidMinor": 0, "extraCreditMinor": 0, "flags": { … } }` (`flags`: only those this person may see).
- **Stock:** an exchange's items coming back are `exchange_in` movements (a return's are `return_in`), damaged ones then removed; items going out are `exchange_out` (`quantityUnits` negative). Never refused for short stock.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields`: `customerId`, `items.N.priceMinor`, `items.N.priceNote`, `items.N.removalId`, `items.N.saleItemId`, `outItems.N.priceNote`, `outItems.N.quantityUnits`, `debtReducedMinor`, `note`, `refundMethod`, `extraPaidMethod`), `NOT_FOUND`, `CORRECTION_TOTALS_MISMATCH`, `PRICE_VERSION_MISMATCH`, `UNKNOWN_PRICE_VERSION`, `RECEIPT_NUMBER_TAKEN`, `RECEIPT_NUMBER_INVALID`, `PAYMENT_METHOD_UNKNOWN`, `ID_TAKEN`. Each is permanent: "Needs attention".

#### `expenseCategory.upsert`

Adds a category of expenses (Market levy, Transport, Porters…), or edits one (Epic 6b AC2, AC3). An editable record, like products: "last change received wins, with history".

- **Who:** **adding**: every role (the app creates a starter category the first time it's used). **Editing** (rename, hide): owner and manager (associates: `FORBIDDEN`). **Since:** BE11.
- **Add:** `{ "categoryId": "1e2f…", "baseVersion": null, "fields": { "name": "Porters" } }`. **Edit:** `{ "categoryId": "1e2f…", "baseVersion": 1, "fields": { "isActive": false } }`.

| Field | Rules |
|---|---|
| `categoryId` | UUID made on the phone. |
| `baseVersion` | `null` to add; the version edited, to edit. Editing an unknown category: `NOT_FOUND`. |
| `fields.name` | 1–60 characters (trimmed, double spaces removed). **Required to add.** |
| `fields.isActive` | `false` hides it (no longer offered; past expenses keep its name); `true` shows it again. Never deleted. |

- **Starter categories (owner's decision, Option A):** the app offers a ready-made list **in the person's language** (Market levy, Transport, Porters, Food…). When one is used for the first time, the app first looks **locally** for an existing category with that name (ignoring capitals and spaces) and uses it; only if there's none does it create one with `expenseCategory.upsert`, **before** the `expense.create` in the outbox.
- **Result (`saved`):** `{ "categoryId": "1e2f…", "version": 1, "warnings": [] }`.
- **Warning** (saved anyway): **`EXPENSE_CATEGORY_DUPLICATE`** with `categoryId`, when another category of the business has the same name (two phones created it offline). Show "You already have a category with this name"; both stay usable.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED`, `NOT_FOUND`, `ID_TAKEN`.

#### `expense.create`

Money paid out of the shop's cash or MoMo (Epic 6b), or a **reversal** of a wrong one. A **permanent record**: never changed or deleted. No receipt.

- **Who:** **every role** records expenses (an associate paying porters or the levy from their cash, owner's decision 30 Nov 2026). **Reversals: owner and manager** (associates: `FORBIDDEN`; show "Ask the manager"). **Since:** BE11.
- **An expense:**

  ```json
  { "expenseId": "4c5d…", "locationId": "c5ba…", "categoryId": "1e2f…", "description": "Two porters", "amountMinor": 2000, "method": "cash", "spentOn": null, "recordedAt": "2026-11-30T09:30:00.000Z" }
  ```

- **A reversal** (cancels the original **in full**; the server copies its amount, method, category and description; then record the right amount as a new expense):

  ```json
  { "expenseId": "5d6e…", "locationId": "c5ba…", "correctsExpenseId": "4c5d…", "correctionReason": "Typed 200 instead of 20", "recordedAt": "2026-11-30T10:00:00.000Z" }
  ```

| Field | Rules |
|---|---|
| `expenseId` | UUID made on the phone. |
| `locationId` | The shop. |
| `categoryId` | A category of the business, or `null`. A **hidden** one is still accepted (it may have been hidden while the phone was offline). Unknown: `NOT_FOUND`. |
| `description` | 1–200 characters, or `null`. **A category or a description is required** (`VALIDATION_FAILED`, `fields.description`). |
| `amountMinor` | Integer ≥ 1, at most 1,000,000 in the business's currency (`VALIDATION_FAILED`, `fields.amountMinor`). |
| `method` | A payment-method code (`cash`, `mobile_money`). Unknown: `PAYMENT_METHOD_UNKNOWN`; a real method the business has switched off: saved and flagged `methodDisabled`. |
| `spentOn` | Optional business date (`YYYY-MM-DD`): the day it was really paid (AC9), from **7 days before the day the phone recorded it up to that day**, and never after the server's today (`VALIDATION_FAILED`, `fields.spentOn`: "Choose today or a day up to 7 days back, never in the future."). Offer today, yesterday… up to 7 days back. |
| `correctsExpenseId`, `correctionReason` | Reversal only: the expense to cancel and why (1–200 characters). A reversal sends **nothing else** (no amount, method, category, description or `spentOn`: `VALIDATION_FAILED`). Once only (`ALREADY_REVERSED`); a reversal can't be reversed (`CANNOT_REVERSE_A_REVERSAL`). |
| `recordedAt` | When it was confirmed (phone clock, UTC ISO 8601). |

- **The business day it counts on** (`businessDate` in the result and the pull row): `spentOn` when given, else the day of `recordedAt` in the business's time zone. A **reversal counts on its own day** (the money was corrected that day). The daily summary (BE12) uses it: an expense lowers that day's expected cash or MoMo, and the owner's profit; a reversal adds it back on its day.
- **Result (`saved`):** `{ "expenseId": "4c5d…", "businessDate": "2026-11-30", "flags": { … } }` (`flags`: only those this person may see).
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `VALIDATION_FAILED` (`fields`: `description`, `amountMinor`, `method`, `spentOn`, `correctionReason`), `NOT_FOUND`, `PAYMENT_METHOD_UNKNOWN`, `ALREADY_REVERSED`, `CANNOT_REVERSE_A_REVERSAL`, `ID_TAKEN`.

#### `dayClose.create`

The owner or a manager **closes the day** for a shop (Epic 6 AC7–AC10): what they **counted** for each payment method, next to what the **phone expected** at that moment (worked out with **the day rule** from the rows it holds), and the optional **"Change I started with"** (cash only). Works offline. A **permanent record**: never changed. A wrong close is fixed by **closing the same day again**.

- **Who:** owner and manager (associates: `FORBIDDEN`). **Since:** BE12.
- **Payload:**

  ```json
  {
    "dayCloseId": "e1f2…", "locationId": "c5ba…", "businessDate": "2026-12-01", "startingCashMinor": 2000,
    "lines": [
      { "method": "cash", "expectedMinor": 15500, "countedMinor": 15000, "differenceReason": "wrong_change", "differenceNote": null },
      { "method": "mobile_money", "expectedMinor": 9000, "countedMinor": 9000 }
    ],
    "notes": null, "replacesDayCloseId": null, "replaceReason": null, "recordedAt": "2026-12-01T18:05:00.000Z"
  }
  ```

| Field | Rules |
|---|---|
| `dayCloseId` | UUID made on the phone. |
| `locationId` | The shop (`NOT_FOUND` if not in this business). |
| `businessDate` | The day closed (`YYYY-MM-DD`, business time zone): **today or up to 7 days before** the day of `recordedAt`, and never after the server's today (`VALIDATION_FAILED`, `fields.businessDate`: "Close today or a day up to 7 days back, never a day in the future."). |
| `startingCashMinor` | "Change I started with": integer ≥ 0, or `null`/left out (none). **Cash only**: it needs a `cash` line (`fields.startingCashMinor`). Fill it in from the **last close's** `startingCashMinor`; the person can change it. It's added to the expected cash. |
| `lines` | 1–10, **one per payment method counted**, each method once (offer every method in the business's `paymentMethods`). Unknown method: `PAYMENT_METHOD_UNKNOWN`. |
| `lines[].expectedMinor` | What the phone expected for that method when the person closed: the day rule's `expectedMinor` **with** this close's `startingCashMinor` (may be below zero). |
| `lines[].countedMinor` | What was counted (integer ≥ 0). |
| `lines[].differenceReason` | **Required when counted ≠ expected**, refused when they match: `wrong_change`, `expense_not_recorded`, `counted_wrong`, `unknown`, `other` (see Enums). |
| `lines[].differenceNote` | 1–200 characters; **required for `other`** ("Write what happened."); only with a reason. |
| `notes` | Optional, 1–200 characters. |
| `replacesDayCloseId`, `replaceReason` | **Close again** (AC9): the close **in effect** the phone shows for this shop and day, and why (1–200 characters). Both or neither. Unknown close: `NOT_FOUND`; a close of another shop or day: `VALIDATION_FAILED`. |
| `recordedAt` | When it was confirmed (phone clock, UTC ISO 8601). |

- **What the server does:** under a lock on the shop, gives the close the next **`closeNumber`** for that shop and day (1, 2, 3…), and stores in `replacesDayCloseId` the close it really replaced (the one in effect when it arrived). **Two closes at once** (AC10): if the phone named no close (or an older one) but another close is already in effect, the close is **still saved** as the next one and flagged **`closedTwice`** ("Closed twice: check which count is right"). No count is ever lost.
- **Result (`saved`):** `{ "dayCloseId": "e1f2…", "businessDate": "2026-12-01", "closeNumber": 1, "replacesDayCloseId": null, "flags": { "closedTwice": false, "clockSkew": false } }`.
- **Records that arrive later** for a closed day still count on their own day and are flagged `afterDayClose`; the close never changes (see `GET /api/reports/day`, `arrivedAfterClose`).
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD` (e.g. a counted amount below zero), `VALIDATION_FAILED` (`fields`: `businessDate`, `lines.N.method`, `lines.N.differenceReason`, `lines.N.differenceNote`, `startingCashMinor`, `replaceReason`, `replacesDayCloseId`), `NOT_FOUND`, `PAYMENT_METHOD_UNKNOWN`, `ID_TAKEN`.

#### `reminder.record`

The owner or a manager **tapped Send** on a reminder in "Remind today" (Epic 5 AC4). It means exactly that: the app opened WhatsApp or SMS with the message and the person tapped Send; **the app can't confirm delivery**. Show it as "Reminder sent today" / "Reminder sent N days ago". A sales associate's **"Send balance" is not a reminder and is never recorded**. Not money: it never changes a balance. Insert only, never changed.

- **Who:** owner and manager (associates: `FORBIDDEN`). **Since:** BE13.
- **Payload:**

  ```json
  { "reminderId": "5c7e…", "customerId": "7c1d…", "channel": "whatsapp", "recordedAt": "2026-11-18T09:30:00.000Z" }
  ```

| Field | Rules |
|---|---|
| `reminderId` | UUID made on the phone when Send is tapped. |
| `customerId` | A customer of this business (otherwise `NOT_FOUND`). Accepted whatever the customer owes now. |
| `channel` | `whatsapp` or `sms`. |
| `recordedAt` | When Send was tapped (phone clock, UTC ISO 8601). It's the time the reminder rule uses. |

- Save it in the outbox **and** use it in the phone's own "Remind today" straight away (the customer leaves the list at once, offline too).
- **Result (`saved`):** `{ "reminderId": "5c7e…", "customerId": "7c1d…", "flags": { "clockSkew": false } }`.
- **Rejected:** `FORBIDDEN`, `INVALID_PAYLOAD`, `NOT_FOUND`, `ID_TAKEN`.

---

## The reminder rule (server and phone)

"Remind today" (Epic 5, owner and manager) is **built on the phone from pulled rows**, so it works offline from the last sync; the server uses **this exact rule** for `GET /api/reports/reminders` (a check). Days are **business dates in the business's time zone** (`me.businesses[].timezone`), never UTC and never 24-hour periods: a "day" is a date (`YYYY-MM-DD`), and the number of days between two dates is how many midnights lie between them.

`today` = the business date now (server-corrected time). A customer is **due** when **all four** hold:

1. **They owe:** `balanceMinor > 0` (the `customer` row). Paid in full (0) or in credit (below 0): never due.
2. **The oldest unpaid debt is at least 7 days old:** `daysOwed ≥ 7`, where `daysOwed` = days from the business date of `oldestUnpaidAt` (the `customer` row; a debt brought forward starts at the start of its `owedSince` day) to `today`.
3. **No reminder in the last 7 days:** the customer has no reminder, or the days from the business date of the **latest** reminder's `recordedAt` to `today` are **≥ 7**. "Latest" means the largest `recordedAt` among the `reminder` rows **plus this phone's own unsent `reminder.record` operations**, in any order.
4. **Not paused:** `remindersPausedUntil` is `null`, or `today ≥ remindersPausedUntil` (paused "until 5 Dec" means due again **on** 5 Dec).

Show the due customers **oldest debt first** (`daysOwed` largest first; then by name), each with what they owe, "Owed for N days" and, if any, "Reminder sent N days ago". A customer's unsent sales and repayments on this phone change their balance only after the server has them (see "How a customer's balance is worked out"), so the list uses the server's `balanceMinor`, like everywhere else.

**Shared test fixtures.** The server tests its rule against exactly these cases (`tests/fixtures/reminder-rule.json`); the app must test its copy against them too. For each case: `due`, `daysOwed` (`null` when nothing is owed) and `lastRemindedAt`, from `customer`, `reminders` (the `recordedAt` values), `now` and `timeZone`. The answers must not depend on the order of the reminders.

<!-- reminder-rule-fixtures:start -->
```json
{
  "about": "Shared fixtures for the reminder rule (server src/services/reminderRule.js and the phone app). docs/api.md shows this exact JSON; a test keeps them identical.",
  "cases": [
    {
      "name": "6 days owed: not yet",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-11-12T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": 6,
        "lastRemindedAt": null
      }
    },
    {
      "name": "7 days owed, never reminded: due",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-11-11T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T08:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 7,
        "lastRemindedAt": null
      }
    },
    {
      "name": "days are business dates, not 24-hour periods: 23:50 on the 11th to 00:10 on the 18th is 7 days",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-11-11T23:50:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T00:10:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 7,
        "lastRemindedAt": null
      }
    },
    {
      "name": "the business's time zone, not UTC: in Lagos (UTC+1) the debt started on the 11th and it's still the 17th",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-11-10T23:30:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-17T22:30:00.000Z",
      "timeZone": "Africa/Lagos",
      "expect": {
        "due": false,
        "daysOwed": 6,
        "lastRemindedAt": null
      }
    },
    {
      "name": "paid in full: never due",
      "customer": {
        "balanceMinor": 0,
        "oldestUnpaidAt": null,
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": null,
        "lastRemindedAt": null
      }
    },
    {
      "name": "in credit (balance below zero): never due",
      "customer": {
        "balanceMinor": -2000,
        "oldestUnpaidAt": null,
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": null,
        "lastRemindedAt": null
      }
    },
    {
      "name": "a debt brought forward from 40 days ago, never reminded: due",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-09T00:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 40,
        "lastRemindedAt": null
      }
    },
    {
      "name": "reminded 3 days ago: not again yet",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-29T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [
        "2026-11-15T16:00:00.000Z"
      ],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": 20,
        "lastRemindedAt": "2026-11-15T16:00:00.000Z"
      }
    },
    {
      "name": "reminded 7 days ago: due again",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-29T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [
        "2026-11-11T18:00:00.000Z"
      ],
      "now": "2026-11-18T07:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 20,
        "lastRemindedAt": "2026-11-11T18:00:00.000Z"
      }
    },
    {
      "name": "several reminders in any order: only the latest counts",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-01T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [
        "2026-11-14T09:00:00.000Z",
        "2026-10-20T09:00:00.000Z",
        "2026-11-04T09:00:00.000Z"
      ],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": 48,
        "lastRemindedAt": "2026-11-14T09:00:00.000Z"
      }
    },
    {
      "name": "a missed week isn't lost: last reminded 16 days ago, still due",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-01T09:00:00.000Z",
        "remindersPausedUntil": null
      },
      "reminders": [
        "2026-11-02T09:00:00.000Z"
      ],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 48,
        "lastRemindedAt": "2026-11-02T09:00:00.000Z"
      }
    },
    {
      "name": "paused until a later date: not due",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-01T09:00:00.000Z",
        "remindersPausedUntil": "2026-12-05"
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": false,
        "daysOwed": 48,
        "lastRemindedAt": null
      }
    },
    {
      "name": "paused until today: due again today",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-01T09:00:00.000Z",
        "remindersPausedUntil": "2026-11-18"
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 48,
        "lastRemindedAt": null
      }
    },
    {
      "name": "paused until a past date: the pause is over",
      "customer": {
        "balanceMinor": 30000,
        "oldestUnpaidAt": "2026-10-01T09:00:00.000Z",
        "remindersPausedUntil": "2026-11-01"
      },
      "reminders": [],
      "now": "2026-11-18T10:00:00.000Z",
      "timeZone": "Africa/Accra",
      "expect": {
        "due": true,
        "daysOwed": 48,
        "lastRemindedAt": null
      }
    }
  ]
}
```
<!-- reminder-rule-fixtures:end -->

---

## The day rule (server and phone)

Today, Close the day and `GET /api/reports/day` all use **this exact rule** for a business day's money (Epic 6). The phone runs it **offline** on the rows it holds (owner and manager: everything pulled; an associate: **only their own records**, AC13), plus its own **unsent** records marked "Updating…" (AC14). The figures include only what has reached that phone; other phones' unsent records count once they sync. All integers; days are **business dates** in the business's time zone.

**Input:** `date`, `timeZone`, `paymentMethods` (the business's, in order), `startingCashMinor` (the "Change I started with" of the close in effect, or of the close being made; `null` for none), and the rows, with these fields from their pull rows: `sales` (`recordedBy`, `recordedAt`, `subtotalMinor`, `creditMinor`, `payments[].method`/`amountMinor`, `items[].quantityUnits`/`unitScale`/`lineTotalMinor`/`unitCostMinor`), `corrections` (`type`, `recordedBy`, `recordedAt`, `valueInMinor`, `valueOutMinor`, `refundMinor`, `refundMethod`, `noRefundMinor`, `extraPaidMinor`, `extraPaidMethod`, `extraCreditMinor`, `items[].direction`/`condition`/`quantityUnits`/`unitScale`/`unitCostMinor`), `repayments` (`recordedBy`, `recordedAt`, `amountMinor`, `method`, `correctsRepaymentId`), `expenses` (`recordedBy`, `businessDate`, `amountMinor`, `method`, `correctsExpenseId`), `openingDebts` (`recordedAt`, `amountMinor`, `correctsOpeningDebtId`), `debtWriteOffs` (`recordedAt`, `amountMinor`, `correctsDebtWriteOffId`). Rows of other days may be passed: they're ignored. **Cost (owner only):** for an item **coming back** in a correction, `unitCostMinor` is the cost of the line it came from (the sale row's item named by `originalSaleItemId`, or the exchange item named by `originalCorrectionItemId`); for other roles leave costs out (profit isn't shown).

1. **Which day:** sales, corrections, repayments, debts brought forward and write-offs count on the business date of `recordedAt`; expenses on their `businessDate`. A **reversal counts on its own day**, with its amount **subtracted** (it cancels the original there).
2. **Figures:** `salesCount`, `salesMinor` (Σ sale `subtotalMinor`), `creditGivenMinor` (Σ sale `creditMinor` + Σ exchange `extraCreditMinor`), `collectedMinor` (repayments − repayment reversals), `refundsMinor` (Σ `refundMinor`), `expensesMinor` (expenses − reversals), `broughtForwardMinor` (debts brought forward − reversals: **never** sales), `writtenOffMinor` (write-offs − reversals).
3. **Per payment method** (`methods`, the business's methods first in its order, then any other that appears, such as one switched off since, alphabetically): `salesMinor` (sale payments), `collectedMinor`, `extraPaidMinor` (exchanges), `refundsMinor`, `expensesMinor`, `startingCashMinor` (`cash` only) and **`expectedMinor` = startingCash + sales + collected + extraPaid − refunds − expenses**.
4. **By person** (`byPerson`, by `userId`, from `recordedBy`): `salesCount`, `salesMinor`, `creditGivenMinor`, `collectedMinor`, `refundsMinor`, `expensesMinor`, and per method `inMinor` (sale payments + collected + extra paid) and `outMinor` (refunds + expenses).
5. **Profit (owner only)**, including credit sales not yet paid. A line's cost = `quantityUnits × unitCostMinor ÷ unitScale`, **rounded like a line total** (the sale rule). `salesProfitMinor` = Σ (line total − line cost). `correctionsMinor` = Σ per correction (`valueOutMinor` − `valueInMinor` + `noRefundMinor` + cost of items coming back **to stock** (`condition: "restock"`) − cost of items going out); a **damaged** item's cost doesn't come back (a loss at its price). `expensesMinor` as above. **`profitMinor` = salesProfit + corrections − expenses.** Any missing cost sets `incomplete: true` (that line adds nothing). Write-offs and stock losses are **not** taken off profit.

**Shared test fixtures.** The server tests its rule against exactly these cases (`tests/fixtures/day-rule.json`; every figure was worked out by hand); the app must test its copy against them too. The answers must not depend on the order of the rows.

<!-- day-rule-fixtures:start -->
```json
{
  "about": "Shared fixtures for the day rule (server src/services/dayRule.js and the phone app). docs/api.md shows this exact JSON; a test keeps them identical. Every expected figure was worked out by hand.",
  "cases": [
    {
      "name": "a simple day: cash and MoMo sales, a part-credit sale, a repayment, an expense, change in the drawer; records of other days ignored",
      "input": {
        "date": "2026-12-01", "timeZone": "Africa/Accra", "paymentMethods": ["cash", "mobile_money"], "startingCashMinor": 5000,
        "sales": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-01T09:00:00.000Z", "subtotalMinor": 12000, "creditMinor": 0,
            "payments": [{ "method": "cash", "amountMinor": 12000 }],
            "items": [{ "quantityUnits": 1, "unitScale": 1, "lineTotalMinor": 12000, "unitCostMinor": 8000 }] },
          { "recordedBy": "22222222-2222-4222-8222-222222222222", "recordedAt": "2026-12-01T10:00:00.000Z", "subtotalMinor": 25000, "creditMinor": 5000,
            "payments": [{ "method": "mobile_money", "amountMinor": 20000 }],
            "items": [
              { "quantityUnits": 2, "unitScale": 1, "lineTotalMinor": 22000, "unitCostMinor": 7000 },
              { "quantityUnits": 5, "unitScale": 2, "lineTotalMinor": 3000, "unitCostMinor": 900 }
            ] },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-11-30T20:00:00.000Z", "subtotalMinor": 9999, "creditMinor": 0,
            "payments": [{ "method": "cash", "amountMinor": 9999 }],
            "items": [{ "quantityUnits": 1, "unitScale": 1, "lineTotalMinor": 9999, "unitCostMinor": null }] }
        ],
        "corrections": [],
        "repayments": [
          { "recordedBy": "22222222-2222-4222-8222-222222222222", "recordedAt": "2026-12-01T11:00:00.000Z", "amountMinor": 3000, "method": "cash", "correctsRepaymentId": null }
        ],
        "expenses": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-12-01", "amountMinor": 2000, "method": "cash", "correctsExpenseId": null },
          { "recordedBy": "22222222-2222-4222-8222-222222222222", "businessDate": "2026-11-30", "amountMinor": 500, "method": "cash", "correctsExpenseId": null }
        ],
        "openingDebts": [], "debtWriteOffs": []
      },
      "expect": {
        "date": "2026-12-01", "salesCount": 2, "salesMinor": 37000, "creditGivenMinor": 5000, "collectedMinor": 3000, "refundsMinor": 0,
        "expensesMinor": 2000, "broughtForwardMinor": 0, "writtenOffMinor": 0,
        "methods": [
          { "method": "cash", "startingCashMinor": 5000, "salesMinor": 12000, "collectedMinor": 3000, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 2000, "expectedMinor": 18000 },
          { "method": "mobile_money", "startingCashMinor": 0, "salesMinor": 20000, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": 20000 }
        ],
        "byPerson": [
          { "userId": "11111111-1111-4111-8111-111111111111", "salesCount": 1, "salesMinor": 12000, "creditGivenMinor": 0, "collectedMinor": 0, "refundsMinor": 0, "expensesMinor": 2000,
            "methods": [{ "method": "cash", "inMinor": 12000, "outMinor": 2000 }] },
          { "userId": "22222222-2222-4222-8222-222222222222", "salesCount": 1, "salesMinor": 25000, "creditGivenMinor": 5000, "collectedMinor": 3000, "refundsMinor": 0, "expensesMinor": 0,
            "methods": [{ "method": "cash", "inMinor": 3000, "outMinor": 0 }, { "method": "mobile_money", "inMinor": 20000, "outMinor": 0 }] }
        ],
        "profit": { "salesProfitMinor": 12750, "correctionsMinor": 0, "expensesMinor": 2000, "profitMinor": 10750, "incomplete": false }
      }
    },
    {
      "name": "reversals count on their own day; debts brought forward and write-offs are their own lines, not sales or profit",
      "input": {
        "date": "2026-12-02", "timeZone": "Africa/Accra", "paymentMethods": ["cash", "mobile_money"], "startingCashMinor": null,
        "sales": [], "corrections": [],
        "repayments": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-01T10:00:00.000Z", "amountMinor": 5000, "method": "mobile_money", "correctsRepaymentId": null },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-02T09:00:00.000Z", "amountMinor": 5000, "method": "mobile_money", "correctsRepaymentId": "r0000000-0000-4000-8000-000000000001" },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-02T09:30:00.000Z", "amountMinor": 500, "method": "mobile_money", "correctsRepaymentId": null }
        ],
        "expenses": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-12-01", "amountMinor": 2000, "method": "cash", "correctsExpenseId": null },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-12-02", "amountMinor": 2000, "method": "cash", "correctsExpenseId": "e0000000-0000-4000-8000-000000000001" },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "businessDate": "2026-12-02", "amountMinor": 200, "method": "cash", "correctsExpenseId": null }
        ],
        "openingDebts": [
          { "recordedAt": "2026-12-02T08:00:00.000Z", "amountMinor": 30000, "correctsOpeningDebtId": null },
          { "recordedAt": "2026-12-02T08:30:00.000Z", "amountMinor": 10000, "correctsOpeningDebtId": "o0000000-0000-4000-8000-000000000001" }
        ],
        "debtWriteOffs": [
          { "recordedAt": "2026-12-02T12:00:00.000Z", "amountMinor": 4000, "correctsDebtWriteOffId": null }
        ]
      },
      "expect": {
        "date": "2026-12-02", "salesCount": 0, "salesMinor": 0, "creditGivenMinor": 0, "collectedMinor": -4500, "refundsMinor": 0,
        "expensesMinor": -1800, "broughtForwardMinor": 20000, "writtenOffMinor": 4000,
        "methods": [
          { "method": "cash", "startingCashMinor": 0, "salesMinor": 0, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": -1800, "expectedMinor": 1800 },
          { "method": "mobile_money", "startingCashMinor": 0, "salesMinor": 0, "collectedMinor": -4500, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": -4500 }
        ],
        "byPerson": [
          { "userId": "11111111-1111-4111-8111-111111111111", "salesCount": 0, "salesMinor": 0, "creditGivenMinor": 0, "collectedMinor": -4500, "refundsMinor": 0, "expensesMinor": -1800,
            "methods": [{ "method": "cash", "inMinor": 0, "outMinor": -1800 }, { "method": "mobile_money", "inMinor": -4500, "outMinor": 0 }] }
        ],
        "profit": { "salesProfitMinor": 0, "correctionsMinor": 0, "expensesMinor": -1800, "profitMinor": 1800, "incomplete": false }
      }
    },
    {
      "name": "returns and exchanges: a refund, a damaged return with no refund, a dearer exchange paid partly by MoMo and partly on credit",
      "input": {
        "date": "2026-12-03", "timeZone": "Africa/Accra", "paymentMethods": ["cash", "mobile_money"], "startingCashMinor": 0,
        "sales": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-03T08:00:00.000Z", "subtotalMinor": 30000, "creditMinor": 0,
            "payments": [{ "method": "cash", "amountMinor": 30000 }],
            "items": [
              { "quantityUnits": 2, "unitScale": 1, "lineTotalMinor": 20000, "unitCostMinor": 6000 },
              { "quantityUnits": 1, "unitScale": 1, "lineTotalMinor": 10000, "unitCostMinor": 7000 }
            ] }
        ],
        "corrections": [
          { "type": "return", "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-03T09:00:00.000Z",
            "valueInMinor": 10000, "valueOutMinor": 0, "refundMinor": 10000, "refundMethod": "cash", "noRefundMinor": 0,
            "extraPaidMinor": 0, "extraPaidMethod": null, "extraCreditMinor": 0,
            "items": [{ "direction": "in", "condition": "restock", "quantityUnits": 1, "unitScale": 1, "unitCostMinor": 6000 }] },
          { "type": "return", "recordedBy": "22222222-2222-4222-8222-222222222222", "recordedAt": "2026-12-03T10:00:00.000Z",
            "valueInMinor": 10000, "valueOutMinor": 0, "refundMinor": 0, "refundMethod": null, "noRefundMinor": 10000,
            "extraPaidMinor": 0, "extraPaidMethod": null, "extraCreditMinor": 0,
            "items": [{ "direction": "in", "condition": "damaged", "quantityUnits": 1, "unitScale": 1, "unitCostMinor": 7000 }] },
          { "type": "exchange", "recordedBy": "22222222-2222-4222-8222-222222222222", "recordedAt": "2026-12-03T11:00:00.000Z",
            "valueInMinor": 10000, "valueOutMinor": 15000, "refundMinor": 0, "refundMethod": null, "noRefundMinor": 0,
            "extraPaidMinor": 3000, "extraPaidMethod": "mobile_money", "extraCreditMinor": 2000,
            "items": [
              { "direction": "in", "condition": "restock", "quantityUnits": 1, "unitScale": 1, "unitCostMinor": 6000 },
              { "direction": "out", "condition": null, "quantityUnits": 1, "unitScale": 1, "unitCostMinor": 9000 }
            ] }
        ],
        "repayments": [], "expenses": [], "openingDebts": [], "debtWriteOffs": []
      },
      "expect": {
        "date": "2026-12-03", "salesCount": 1, "salesMinor": 30000, "creditGivenMinor": 2000, "collectedMinor": 0, "refundsMinor": 10000,
        "expensesMinor": 0, "broughtForwardMinor": 0, "writtenOffMinor": 0,
        "methods": [
          { "method": "cash", "startingCashMinor": 0, "salesMinor": 30000, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 10000, "expensesMinor": 0, "expectedMinor": 20000 },
          { "method": "mobile_money", "startingCashMinor": 0, "salesMinor": 0, "collectedMinor": 0, "extraPaidMinor": 3000, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": 3000 }
        ],
        "byPerson": [
          { "userId": "11111111-1111-4111-8111-111111111111", "salesCount": 1, "salesMinor": 30000, "creditGivenMinor": 0, "collectedMinor": 0, "refundsMinor": 10000, "expensesMinor": 0,
            "methods": [{ "method": "cash", "inMinor": 30000, "outMinor": 10000 }] },
          { "userId": "22222222-2222-4222-8222-222222222222", "salesCount": 0, "salesMinor": 0, "creditGivenMinor": 2000, "collectedMinor": 0, "refundsMinor": 0, "expensesMinor": 0,
            "methods": [{ "method": "mobile_money", "inMinor": 3000, "outMinor": 0 }] }
        ],
        "profit": { "salesProfitMinor": 11000, "correctionsMinor": -2000, "expensesMinor": 0, "profitMinor": 9000, "incomplete": false }
      }
    },
    {
      "name": "the business's time zone (Lagos, UTC+1): 23:30 UTC is already the next day; a missing cost makes profit incomplete; a switched-off method gets its own line",
      "input": {
        "date": "2026-12-04", "timeZone": "Africa/Lagos", "paymentMethods": ["cash"], "startingCashMinor": 1000,
        "sales": [
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-03T23:30:00.000Z", "subtotalMinor": 5000, "creditMinor": 0,
            "payments": [{ "method": "mobile_money", "amountMinor": 5000 }],
            "items": [{ "quantityUnits": 1, "unitScale": 1, "lineTotalMinor": 5000, "unitCostMinor": null }] },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-04T23:30:00.000Z", "subtotalMinor": 7000, "creditMinor": 0,
            "payments": [{ "method": "cash", "amountMinor": 7000 }],
            "items": [{ "quantityUnits": 1, "unitScale": 1, "lineTotalMinor": 7000, "unitCostMinor": 1000 }] },
          { "recordedBy": "11111111-1111-4111-8111-111111111111", "recordedAt": "2026-12-04T10:00:00.000Z", "subtotalMinor": 4000, "creditMinor": 0,
            "payments": [{ "method": "cash", "amountMinor": 4000 }],
            "items": [{ "quantityUnits": 1, "unitScale": 2, "lineTotalMinor": 4000, "unitCostMinor": 5001 }] }
        ],
        "corrections": [], "repayments": [], "expenses": [], "openingDebts": [], "debtWriteOffs": []
      },
      "expect": {
        "date": "2026-12-04", "salesCount": 2, "salesMinor": 9000, "creditGivenMinor": 0, "collectedMinor": 0, "refundsMinor": 0,
        "expensesMinor": 0, "broughtForwardMinor": 0, "writtenOffMinor": 0,
        "methods": [
          { "method": "cash", "startingCashMinor": 1000, "salesMinor": 4000, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": 5000 },
          { "method": "mobile_money", "startingCashMinor": 0, "salesMinor": 5000, "collectedMinor": 0, "extraPaidMinor": 0, "refundsMinor": 0, "expensesMinor": 0, "expectedMinor": 5000 }
        ],
        "byPerson": [
          { "userId": "11111111-1111-4111-8111-111111111111", "salesCount": 2, "salesMinor": 9000, "creditGivenMinor": 0, "collectedMinor": 0, "refundsMinor": 0, "expensesMinor": 0,
            "methods": [{ "method": "cash", "inMinor": 4000, "outMinor": 0 }, { "method": "mobile_money", "inMinor": 5000, "outMinor": 0 }] }
        ],
        "profit": { "salesProfitMinor": 1499, "correctionsMinor": 0, "expensesMinor": 0, "profitMinor": 1499, "incomplete": true }
      }
    }
  ]
}
```
<!-- day-rule-fixtures:end -->

---

## The sale rule (server and phone)

The phone works out every number on the confirmation screen with **this exact rule**, and the server checks it the same way. All integers.

1. **Set price** of a line, from the prices of the **versions it names** (the `product` and `size` rows the phone had):
   - retail: the size's own `retailMinor`, else the product's;
   - wholesale: the size's own `wholesaleMinor`, else the product's `wholesaleMinor`, else the retail price from the line above.
2. **Line total** = `quantityUnits × agreedPriceMinor ÷ unitScale`, **rounded to the nearest minor unit, halves up**. In integers: `floor((2 × quantityUnits × agreedPriceMinor + unitScale) / (2 × unitScale))`. Show the rounded total **before** confirming (half a yard at GH₵ 15.05 shows "GH₵ 7.53"). A rounded line is saved with the `roundedLine` flag (decided 9 Nov 2026), never rejected.
3. **Subtotal** = Σ line totals; **paid** = Σ payments; **credit** = subtotal − paid (never below 0).
4. A line's agreed price **≠** its set price needs a `priceNote`.

**Shared test fixtures.** The server tests its rule against exactly these cases (`tests/fixtures/sale-rule.json`); the app must test its copy against them too.

<!-- sale-rule-fixtures:start -->
```json
{
  "about": "Shared fixtures for the sale rule (server src/services/saleRule.js and the phone app). docs/api.md shows this exact JSON; a test keeps them identical.",
  "lineTotal": [
    { "name": "whole units: 3 × GH₵ 10.00", "quantityUnits": 3, "agreedPriceMinor": 1000, "unitScale": 1, "expect": { "lineTotalMinor": 3000, "rounded": false } },
    { "name": "2.5 yards at GH₵ 12.00 a yard (5 half yards)", "quantityUnits": 5, "agreedPriceMinor": 1200, "unitScale": 2, "expect": { "lineTotalMinor": 3000, "rounded": false } },
    { "name": "half a yard at GH₵ 15.05: 752.5 rounds up to 753", "quantityUnits": 1, "agreedPriceMinor": 1505, "unitScale": 2, "expect": { "lineTotalMinor": 753, "rounded": true } },
    { "name": "1.5 yards at GH₵ 15.01: 2251.5 rounds up to 2252", "quantityUnits": 3, "agreedPriceMinor": 1501, "unitScale": 2, "expect": { "lineTotalMinor": 2252, "rounded": true } },
    { "name": "half a yard at GH₵ 15.04: exactly 752, no rounding", "quantityUnits": 1, "agreedPriceMinor": 1504, "unitScale": 2, "expect": { "lineTotalMinor": 752, "rounded": false } },
    { "name": "half a yard at 1 pesewa: 0.5 rounds up to 1", "quantityUnits": 1, "agreedPriceMinor": 1, "unitScale": 2, "expect": { "lineTotalMinor": 1, "rounded": true } },
    { "name": "a free item (agreed price 0)", "quantityUnits": 2, "agreedPriceMinor": 0, "unitScale": 1, "expect": { "lineTotalMinor": 0, "rounded": false } },
    { "name": "the largest line: 100,000 yards at GH₵ 1,000,000.00", "quantityUnits": 200000, "agreedPriceMinor": 100000000, "unitScale": 2, "expect": { "lineTotalMinor": 10000000000000, "rounded": false } }
  ],
  "setPrice": [
    { "name": "retail, no size", "priceType": "retail", "product": { "retailMinor": 12000, "wholesaleMinor": 10000 }, "size": null, "expect": 12000 },
    { "name": "retail, the size's own price", "priceType": "retail", "product": { "retailMinor": 12000, "wholesaleMinor": 10000 }, "size": { "retailMinor": 14000, "wholesaleMinor": null }, "expect": 14000 },
    { "name": "wholesale, the size has none: the product's wholesale", "priceType": "wholesale", "product": { "retailMinor": 12000, "wholesaleMinor": 10000 }, "size": { "retailMinor": 14000, "wholesaleMinor": null }, "expect": 10000 },
    { "name": "wholesale, the size's own wholesale", "priceType": "wholesale", "product": { "retailMinor": 12000, "wholesaleMinor": 10000 }, "size": { "retailMinor": 14000, "wholesaleMinor": 11500 }, "expect": 11500 },
    { "name": "wholesale with no wholesale price anywhere: the retail price (the size's own)", "priceType": "wholesale", "product": { "retailMinor": 12000, "wholesaleMinor": null }, "size": { "retailMinor": 14000, "wholesaleMinor": null }, "expect": 14000 },
    { "name": "wholesale with no wholesale price, no size: the product's retail", "priceType": "wholesale", "product": { "retailMinor": 12000, "wholesaleMinor": null }, "size": null, "expect": 12000 }
  ]
}
```
<!-- sale-rule-fixtures:end -->

---

## How a customer's balance is worked out

The **server** works out every balance; the phone never sends one. In short: everything the customer owes (debts brought forward, the credit part of sales) minus everything paid off (repayments, write-offs; from BE10 returns). The oldest debt is paid first, so `oldestUnpaidAt` is the start of the oldest debt not yet fully paid (Decision 4-7: "owed since"). Money paid beyond what's owed is **credit** (the balance below zero), used first by the next credit sale. A reversed record and its reversal both drop out. The same records give the same balance **whatever order they reach the server in**.

On the phone (AC7, AC19): show the **server's** `balanceMinor` from the `customer` row, plus this phone's own **unsent** sales and repayments on top, labelled "Updating…" until they're sent. Never work out a balance from pulled records: associates don't receive everyone's records, and the server's rules (oldest first, credit) decide the exact figure.

---

## The stock rule (server and phone)

Stock is **never stored as a number** anywhere: the server and the phone both work it out from the `stockMovement` and `stockCount` rows, with **this exact rule**, for one size (or a product without sizes) at one shop. The phone keeps a `stockLevels` table updated with it (Epic 2, Story 2.4), rebuilt after each pull.

1. **Order:** every row has a **stock key** `(recordedAt, id)`: earlier `recordedAt` first; at the same instant, the smaller `id`, comparing the lower-case UUIDs as plain strings, character by character. Never use `serverSeq` or arrival order.
2. **Stock on hand:** with no count, the **sum of all movements' `quantityUnits`**. With counts, the **latest count's `countedUnits` plus the movements after it** (by stock key). Movements before the latest count are already in what was on the shelf, so a sale recorded at 09:55 that arrives after a 10:00 count changes nothing, and one at 10:05 is subtracted.
3. **A count's difference:** `expectedUnits` = stock on hand worked out from **only the rows before the count** (rule 2 applied to them); `differenceUnits = countedUnits − expectedUnits` (+ found more, − fewer). Show it as "Counted 8, expected 7: +1". It changes when a record from before the count arrives late: that's correct.
4. **Check this count** (`countCheck`, worked out, never stored): `true` when **any movement** recorded within **10 minutes** of the count (before or after) has a **`receivedAt` later than the count's `receivedAt`**: a late record near the count time, which a wrong phone clock could have put on the wrong side. Show "Check this count: a sale near the count time arrived late".
5. Stock can be **below zero** (Decision F-8): show "Below zero: check the shelf". **Low** (AC19): above 0 and at or below the product's `lowStockLevelUnits` (or, when `null`, the business's `lowStockThreshold` in **whole units of the product's unit**: for yard products, compare in yards); **Out of stock** at 0. Hidden products and products with `lowStockWarnings: false` never show as low.
6. Quantities shown to people: `quantityUnits / unitScale` with the unit ("12 pairs", "2.5 yards").

**Shared test fixtures.** The server tests its rule against exactly these cases (`tests/fixtures/stock-rule.json`); the app must test its copy against them too. For each case: `stockOnHand` for all its rows, and for each listed count `expectedUnits`, `differenceUnits` and `needsCheck`. The answers must not depend on the order of the rows.

<!-- stock-rule-fixtures:start -->
```json
{
  "about": "Shared fixtures for the stock rule (server src/services/stockRule.js and the phone app). docs/api.md shows this exact JSON; a test keeps them identical.",
  "cases": [
    {
      "name": "no count: stock is the sum of the movements",
      "movements": [
        { "id": "a0000000-0000-4000-8000-000000000001", "quantityUnits": 10, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "a0000000-0000-4000-8000-000000000002", "quantityUnits": -3, "recordedAt": "2026-11-10T09:00:00.000Z", "receivedAt": "2026-11-10T09:00:05.000Z" }
      ],
      "counts": [],
      "expect": { "stockOnHand": 7, "counts": [] }
    },
    {
      "name": "the worked example: A shows 10, B sells 3 at 09:58 offline, A counts 8 at 10:00, B's sale arrives later",
      "movements": [
        { "id": "b0000000-0000-4000-8000-000000000001", "quantityUnits": 10, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "b0000000-0000-4000-8000-000000000002", "quantityUnits": -3, "recordedAt": "2026-11-10T09:58:00.000Z", "receivedAt": "2026-11-10T11:30:00.000Z" }
      ],
      "counts": [
        { "id": "b0000000-0000-4000-8000-0000000000c1", "countedUnits": 8, "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:10.000Z" }
      ],
      "expect": {
        "stockOnHand": 8,
        "counts": [{ "id": "b0000000-0000-4000-8000-0000000000c1", "expectedUnits": 7, "differenceUnits": 1, "needsCheck": true }]
      }
    },
    {
      "name": "a movement recorded after the count is added to it; one long before it is absorbed and doesn't trigger a check",
      "movements": [
        { "id": "c0000000-0000-4000-8000-000000000001", "quantityUnits": 20, "recordedAt": "2026-11-10T07:00:00.000Z", "receivedAt": "2026-11-10T12:00:00.000Z" },
        { "id": "c0000000-0000-4000-8000-000000000002", "quantityUnits": -2, "recordedAt": "2026-11-10T10:30:00.000Z", "receivedAt": "2026-11-10T10:30:05.000Z" }
      ],
      "counts": [
        { "id": "c0000000-0000-4000-8000-0000000000c1", "countedUnits": 15, "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:10.000Z" }
      ],
      "expect": {
        "stockOnHand": 13,
        "counts": [{ "id": "c0000000-0000-4000-8000-0000000000c1", "expectedUnits": 20, "differenceUnits": -5, "needsCheck": false }]
      }
    },
    {
      "name": "two counts: only the latest is the starting point; each difference uses only the rows before it",
      "movements": [
        { "id": "d0000000-0000-4000-8000-000000000001", "quantityUnits": 10, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "d0000000-0000-4000-8000-000000000002", "quantityUnits": -1, "recordedAt": "2026-11-10T12:00:00.000Z", "receivedAt": "2026-11-10T12:00:05.000Z" },
        { "id": "d0000000-0000-4000-8000-000000000003", "quantityUnits": 4, "recordedAt": "2026-11-10T16:00:00.000Z", "receivedAt": "2026-11-10T16:00:05.000Z" }
      ],
      "counts": [
        { "id": "d0000000-0000-4000-8000-0000000000c1", "countedUnits": 9, "recordedAt": "2026-11-10T09:00:00.000Z", "receivedAt": "2026-11-10T09:00:10.000Z" },
        { "id": "d0000000-0000-4000-8000-0000000000c2", "countedUnits": 6, "recordedAt": "2026-11-10T14:00:00.000Z", "receivedAt": "2026-11-10T14:00:10.000Z" }
      ],
      "expect": {
        "stockOnHand": 10,
        "counts": [
          { "id": "d0000000-0000-4000-8000-0000000000c1", "expectedUnits": 10, "differenceUnits": -1, "needsCheck": false },
          { "id": "d0000000-0000-4000-8000-0000000000c2", "expectedUnits": 8, "differenceUnits": -2, "needsCheck": false }
        ]
      }
    },
    {
      "name": "same instant: the smaller id comes first (a movement with a larger id than the count counts after it)",
      "movements": [
        { "id": "e0000000-0000-4000-8000-000000000001", "quantityUnits": 5, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "e0000000-0000-4000-8000-0000000000f0", "quantityUnits": -1, "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:01.000Z" },
        { "id": "e0000000-0000-4000-8000-000000000002", "quantityUnits": -2, "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:01.000Z" }
      ],
      "counts": [
        { "id": "e0000000-0000-4000-8000-0000000000c1", "countedUnits": 3, "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:01.000Z" }
      ],
      "expect": {
        "stockOnHand": 2,
        "counts": [{ "id": "e0000000-0000-4000-8000-0000000000c1", "expectedUnits": 3, "differenceUnits": 0, "needsCheck": false }]
      }
    },
    {
      "name": "half yards: 2.5 yards is 5 units; selling 1.5 yards is -3",
      "movements": [
        { "id": "f0000000-0000-4000-8000-000000000001", "quantityUnits": 5, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "f0000000-0000-4000-8000-000000000002", "quantityUnits": -3, "recordedAt": "2026-11-10T09:00:00.000Z", "receivedAt": "2026-11-10T09:00:05.000Z" }
      ],
      "counts": [],
      "expect": { "stockOnHand": 2, "counts": [] }
    },
    {
      "name": "below zero is allowed (two phones sold the last item)",
      "movements": [
        { "id": "a1000000-0000-4000-8000-000000000001", "quantityUnits": 1, "recordedAt": "2026-11-10T08:00:00.000Z", "receivedAt": "2026-11-10T08:00:05.000Z" },
        { "id": "a1000000-0000-4000-8000-000000000002", "quantityUnits": -1, "recordedAt": "2026-11-10T09:00:00.000Z", "receivedAt": "2026-11-10T09:30:00.000Z" },
        { "id": "a1000000-0000-4000-8000-000000000003", "quantityUnits": -1, "recordedAt": "2026-11-10T09:05:00.000Z", "receivedAt": "2026-11-10T09:31:00.000Z" }
      ],
      "counts": [],
      "expect": { "stockOnHand": -1, "counts": [] }
    }
  ]
}
```
<!-- stock-rule-fixtures:end -->

---

## Pull rows

Every row type a pull can return. `data` holds only the fields listed; the server removes what a role may not see.

| `type` | Owner | Manager | Sales associate |
|---|---|---|---|
| `settings` | ✅ | ✅ | ✅ |
| `location` | ✅ | ✅ | ✅ |
| `membership` | ✅ | ✗ | ✗ |
| `teamMember` | ✅ | ✅ | ✗ |
| `device` | ✅ | ✗ | ✗ |
| `product` | ✅ with `costMinor` | ✅ **no `costMinor`** | ✅ **no `costMinor`** |
| `size` | ✅ with `costMinor` | ✅ **no `costMinor`** | ✅ **no `costMinor`** |
| `stockMovement` | ✅ all fields | ✅ all fields | ✅ **only** `id`, `locationId`, `productId`, `sizeId`, `quantityUnits`, `recordedAt`, `receivedAt` |
| `stockCount` | ✅ all fields | ✅ all fields | ✅ **only** `id`, `locationId`, `productId`, `sizeId`, `countedUnits`, `recordedAt`, `receivedAt` |
| `customer` | ✅ | ✅ | ✅ (balance and limit, to sell and collect) |
| `correction` | ✅ all, every flag | ✅ all, no cost, no `belowCost` | ✅ **those they recorded or that correct their own sales**, no cost, only `clockSkew` and `belowZeroOnArrival` |
| `sale` | ✅ all, with `unitCostMinor` and every flag | ✅ all, **no cost**, no `belowCost` | ✅ **their own sales only**, no cost, only `belowZeroOnArrival` and `clockSkew` |
| `repayment` | ✅ all, with reversals | ✅ all, with reversals | ✅ **their own only, no reversals**; flags: only `clockSkew` |
| `debtWriteOff` | ✅ | ✅ | ✗ (sees the balance only) |
| `openingDebt` | ✅ | ✅ | ✗ (sees the balance only) |
| `reminder` | ✅ | ✅ | ✗ (no "Remind today") |
| `dayClose` | ✅ | ✅ | ✗ (no "Close the day") |
| `expenseCategory` | ✅ | ✅ | ✅ (names, to pick one) |
| `expense` | ✅ all, with reversals | ✅ all, with reversals | ✅ **their own only, never a reversal**; flags: only `clockSkew` |

Managers and associates learn their own role and business from `GET /api/auth/me`; the phone's copy of a role is for display only (the server checks it on every request).

**`settings`** (one row per business):

```json
{
  "businessId": "8a0b…", "businessName": "Ama Fabrics", "receiptPhone": null, "receiptNote": null,
  "paymentMethods": ["cash", "mobile_money"], "defaultLanguage": "en", "lowStockThreshold": 3,
  "returnPeriodDays": 7, "defaultCreditLimitMinor": null, "version": 1, "updatedBy": "c4d5…", "updatedAt": "2026-11-09T09:00:00.000Z"
}
```

`version` is the `baseVersion` to send with the next `settings.update`. `updatedBy` is a user ID, or `null` for a system change.

**`location`** (a shop or warehouse; stage 1: one shop): `{ "id": "…", "name": "Ama Fabrics", "type": "shop" }`. `type`: `shop` or `warehouse`.

**`membership`** (owner only; the team list, as in `GET /api/team`):

```json
{
  "id": "1b2c…", "userId": "8c7b…", "name": "Kofi Boateng", "phone": "+233241112233", "role": "associate",
  "status": "active", "invitedAt": null, "joinedAt": "2026-11-05T09:00:00.000Z", "removedAt": null
}
```

`id` is the `membershipId`. For an invitation (`status` `invited`, or `declined`/`removed` before it was accepted) `name` is **the name the owner typed** and `userId` is `null`: never the account's own details.

**`teamMember`** (owner and managers; since 17 Nov 2026): the **names** of the business's people, so the app can show who recorded a sale, a stock change or a repayment (the `recordedBy`, `updatedBy` and `changedBy` user IDs in other rows).

```json
{ "userId": "8c7b…", "name": "Kofi Boateng", "role": "associate", "active": true }
```

Keyed by `userId` (a newer row for the same `userId` replaces the old one). `active: false` once the person was removed: keep showing their name on what they recorded. Only people who **joined** (accepted, or added with a temporary password) are sent: a pending, declined or cancelled invitation never is, and the row **never** has a phone number or email. An associate gets no `teamMember` rows: on their phone, show "You" for their own records. Not in a manager's `GET /api/team` sense: managers still can't see or change the team list.

**`device`** (owner only; the phone list, as in `GET /api/devices`):

```json
{
  "id": "3f1c…", "deviceCode": "K7M", "name": "Ama's Tecno", "userId": "8c7b…", "isActive": true,
  "lastSeenAt": "…", "lastSyncAt": "…", "lockedUntil": null, "registeredAt": "…", "revokedAt": null
}
```

`lastSeenAt` and `lastSyncAt` are updated at most every 5 minutes and **don't** by themselves put the row in a pull (call `GET /api/devices` for fresh values).

**`product`** (everyone; hidden products too, so past sales still show their names):

```json
{
  "id": "d521…", "name": "Black sandal", "type": "shoes", "unit": "pair", "unitLabel": null, "unitScale": 1,
  "retailMinor": 12000, "wholesaleMinor": 10000, "costMinor": 8000,
  "lowStockLevelUnits": null, "lowStockWarnings": true,
  "isHidden": false, "photoId": "0b6f9a52-3e1d-4c47-9a8e-5d2c7b1f4e60",
  "version": 2, "updatedBy": "407f…", "updatedAt": "2026-11-08T09:00:00.000Z"
}
```

`costMinor` is **only in the owner's rows** (`null` when no cost was entered yet: the "Cost price needed" list). For managers and associates the field is **not there at all**, so cost prices never reach their phones (AC20). `version` is the next `baseVersion`. Search uses the name on the phone (lower case, single spaces).

**`size`** (everyone):

```json
{
  "id": "6c2e…", "productId": "d521…", "label": "42", "sortOrder": 12,
  "retailMinor": 14000, "wholesaleMinor": null, "costMinor": null,
  "isActive": true, "version": 1, "updatedBy": "407f…", "updatedAt": "2026-11-08T10:15:00.000Z"
}
```

`null` prices mean "use the product's". `costMinor` as for products (owner only). Show only active sizes for selling, ordered by `sortOrder`. The price a size sells at: its own `retailMinor`/`wholesaleMinor`, else the product's (and for wholesale without any wholesale price, the retail price).

Prices are kept per version on the server (`PriceVersion`); that history is **never pulled**.

The `product` row also has (since BE7) `lowStockLevelUnits` (units, or `null` = the business's level) and `lowStockWarnings` (boolean), and (since BE6.5) `photoId` (UUID or `null`: the product's photo, see Product photos; it may not be downloadable yet).

**`stockMovement`** (everyone; associates get only the stock-rule fields, see the table):

```json
{
  "id": "4b0d…", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…", "quantityUnits": -2,
  "recordedAt": "2026-11-10T10:15:00.000Z", "receivedAt": "2026-11-10T10:15:04.000Z",
  "type": "removal", "reason": "damaged", "note": "Torn strap",
  "flags": { "belowZeroOnArrival": false, "clockSkew": false }, "recordedBy": "407f…"
}
```

`quantityUnits` is **signed** here (+ in, − out). `type`, `reason`, `note`, `flags` and `recordedBy` are for the owner and managers (stock history, AC25; removals in the day summary, AC9). A movement is never changed or deleted, so a row with a known `id` never comes twice except when re-pulled from 0.

**`stockCount`** (everyone; associates get only the stock-rule fields):

```json
{
  "id": "9a1e…", "locationId": "c5ba…", "productId": "d521…", "sizeId": "6c2e…", "countedUnits": 8,
  "recordedAt": "2026-11-10T10:00:00.000Z", "receivedAt": "2026-11-10T10:00:10.000Z",
  "baselineUnits": 10, "reason": "lost_or_stolen", "note": null, "recordedBy": "407f…"
}
```

Work out its difference and "check this count" with the stock rule; they are not in the row.

The owner's and managers' `stockMovement` rows also have `saleId` (since BE8): the sale a `sale` movement belongs to, `null` otherwise. A sale's movement has the sale line's `itemId` as its `id`. Since BE10 they also have `correctionId`: the correction a `return_in` (and a damaged return's `removal`) belongs to; a return's movement has the correction item's `itemId` as its `id`, and a damaged item's removal has its `removalId`.

**`customer`** (everyone):

```json
{
  "id": "7c1d…", "name": "Ama Owusu", "phone": "+233245551234", "language": "tw", "isHidden": false,
  "creditLimitMinor": 50000, "balanceMinor": 763, "oldestUnpaidAt": "2026-11-12T09:15:00.000Z",
  "remindersPausedUntil": null, "version": 1, "updatedAt": "…"
}
```

`remindersPausedUntil` (since BE13; a business date or `null`) is **only in the owner's and managers' rows**: associates have no "Remind today", so the field isn't there at all for them. With `balanceMinor`, `oldestUnpaidAt` and the `reminder` rows, it's everything the reminder rule needs.

`balanceMinor` (what the customer owes; **below zero = in credit**, the shop owes them) and `oldestUnpaidAt` are **worked out by the server** (see "How a customer's balance is worked out"); the row comes again whenever they change. Show "Updating…" next to a balance while the phone has unsent sales for that customer (AC19). `creditLimitMinor` `null` = no limit. **Associates** use the balance and limit to warn and stop over-limit credit (AC16) but get no "Who owes" list (Decision 4-6).

**`sale`** (owner and managers: all; an associate: **only their own**; lines and payments inside):

```json
{
  "id": "2f6a…", "receiptNumber": "K7M-0042", "locationId": "c5ba…", "deviceId": "3f1c…", "customerId": "7c1d…", "priceType": "retail",
  "subtotalMinor": 25763, "paidMinor": 25000, "creditMinor": 763,
  "flags": { "belowZeroOnArrival": false, "clockSkew": false, "olderPrice": true, "roundedLine": true },
  "recordedBy": "407f…", "recordedAt": "2026-11-12T09:15:00.000Z", "receivedAt": "2026-11-12T09:15:04.000Z",
  "items": [
    { "id": "91b0…", "productId": "d521…", "sizeId": "6c2e…", "productName": "Black sandal", "sizeLabel": "42",
      "unit": "pair", "unitLabel": null, "unitScale": 1, "quantityUnits": 2, "productVersion": 3, "sizeVersion": 1,
      "setPriceMinor": 12000, "agreedPriceMinor": 11000, "lineTotalMinor": 22000, "priceNote": "Bargained", "unitCostMinor": 8000 }
  ],
  "payments": [ { "id": "b6d2…", "method": "cash", "amountMinor": 20000 }, { "id": "c8e9…", "method": "mobile_money", "amountMinor": 5000 } ]
}
```

- `productName`, `sizeLabel`, `unit`, `unitLabel` and `unitScale` are **copies made when the sale was saved**: show these on the receipt and in sale details, never the product's current name.
- `unitCostMinor` is **only in the owner's rows** (for profit; `null` = no cost price yet, profit "incomplete"). The field isn't there for anyone else.
- `flags`: only the flags this person may see (Enums, "sale flag"); a flag the person may not see is **left out**, not `false`.
- A sale never changes, so its row never comes twice except when re-pulled from 0.

**`correction`** (owner and managers: all; an associate: those they recorded **or** that correct their own sales; since BE10), items inside:

```json
{
  "id": "3d9c…", "receiptNumber": "K7M-0051", "type": "return", "locationId": "c5ba…", "deviceId": "3f1c…",
  "originalSaleId": "2f6a…", "customerId": "7c1d…", "reason": "wrong_size", "note": null,
  "valueInMinor": 12505, "valueOutMinor": 0, "debtReducedMinor": 763, "refundMinor": 11742, "refundMethod": "cash", "refundExcessMinor": 0,
  "keptAsCreditMinor": 0, "noRefundMinor": 0, "extraPaidMinor": 0, "extraPaidMethod": null, "extraCreditMinor": 0,
  "flags": { "overReturn": false, "refundCheck": false, "afterReturnPeriod": false, "afterDayClose": false, "methodDisabled": false, "clockSkew": false },
  "recordedBy": "407f…", "recordedAt": "…", "receivedAt": "…",
  "items": [
    { "id": "8e41…", "direction": "in", "originalSaleItemId": "91b0…", "productId": "d521…", "sizeId": "6c2e…",
      "productName": "Black sandal", "sizeLabel": "42", "unit": "pair", "unitLabel": null, "unitScale": 1,
      "originalCorrectionItemId": null, "quantityUnits": 1, "priceMinor": 11000, "lineValueMinor": 11000, "priceNote": null, "condition": "restock",
      "productVersion": null, "sizeVersion": null, "setPriceMinor": null }
  ]
}
```

**`refundExcessMinor`** (owner and manager only; **not in an associate's rows**): how much of `refundMinor` went back **beyond the rules**, worked out when the correction arrived: `refundMinor` minus what was paid for that sale (its payments, repayments of its debts and money paid in its exchanges, less earlier refunds), never below 0 and **never more than this correction's own `refundMinor`** (an earlier over-refund is counted on its own correction, so a sale's excesses add up to exactly how much more went back than was paid). `0` when the money back was within the rules, including a correction flagged `refundCheck` only because debt on the sale was still owed; `null` for corrections saved before 30 Nov 2026. Never changes afterwards. An item coming back has `originalSaleItemId` (a sale line) **or** `originalCorrectionItemId` (an item that went out in an exchange), never both. A sale's state comes from its corrections: "Exchanged" if any is an exchange, else "Returned" when every line is fully returned, "Partly returned" otherwise. Items going out (`direction: "out"`) carry `productVersion`, `sizeVersion`, `setPriceMinor`, `priceMinor` (the agreed price), `priceNote` and, **for the owner only**, `unitCostMinor`; items coming back have `null` there and no cost. The extra-paid and exchange fields stay 0/`null` for returns. `flags`: only those this person may see. Never changed, so a row never comes twice except when re-pulled from 0.

**`repayment`** (owner and managers: all; an associate: their own, never a reversal):

```json
{
  "id": "5a1b…", "customerId": "7c1d…", "deviceId": "3f1c…", "receiptNumber": "K7M-0043", "amountMinor": 5000, "method": "mobile_money",
  "note": "MoMo ref 8812", "correctsRepaymentId": null, "correctionReason": null,
  "flags": { "overpaid": false, "methodDisabled": false, "afterDayClose": false, "clockSkew": false },
  "recordedBy": "407f…", "recordedAt": "…", "receivedAt": "…"
}
```

A reversal has `correctsRepaymentId` and `correctionReason`; show the original with "Corrected" and the reason under it. `flags` only those this person may see.

**`reminder`** (owner and managers; since BE13): a reminder that was sent (Send tapped), for the reminder rule.

```json
{ "id": "5c7e…", "customerId": "7c1d…", "channel": "whatsapp", "flags": { "clockSkew": false }, "recordedBy": "407f…", "recordedAt": "2026-11-18T09:30:00.000Z", "receivedAt": "2026-11-18T09:30:04.000Z" }
```

Never changed, so a row with a known `id` never comes twice except when re-pulled from 0. Show "Reminder sent N days ago" from the customer's latest one (with `teamMember` for who sent it).

**`expenseCategory`** (everyone; since BE11): `{ "id": "1e2f…", "name": "Porters", "isActive": true, "version": 1, "updatedAt": "…" }`. Offer only active ones; keep hidden ones for showing past expenses' names.

**`expense`** (owner and managers: all, with reversals; an associate: their own, never a reversal; since BE11):

```json
{
  "id": "4c5d…", "locationId": "c5ba…", "categoryId": "1e2f…", "description": "Two porters", "amountMinor": 2000, "method": "cash",
  "spentOn": null, "businessDate": "2026-11-30", "correctsExpenseId": null, "correctionReason": null,
  "flags": { "methodDisabled": false, "afterDayClose": false, "clockSkew": false },
  "recordedBy": "407f…", "recordedAt": "…", "receivedAt": "…"
}
```

`businessDate` is the day it counts on (above). A reversal has `correctsExpenseId` and `correctionReason`; show the original with "Reversed" and the reason under it. Never changed, so a row never comes twice except when re-pulled from 0.

**`dayClose`** (owner and managers; since BE12): a close of a shop's day, its counted lines inside.

```json
{
  "id": "e1f2…", "locationId": "c5ba…", "deviceId": "3f1c…", "businessDate": "2026-12-01", "closeNumber": 1,
  "replacesDayCloseId": null, "replaceReason": null, "startingCashMinor": 2000, "notes": null,
  "flags": { "closedTwice": false, "clockSkew": false }, "closedBy": "5d6e…", "recordedAt": "…", "receivedAt": "…",
  "lines": [
    { "method": "cash", "expectedMinor": 15500, "countedMinor": 15000, "differenceMinor": -500, "differenceReason": "wrong_change", "differenceNote": null },
    { "method": "mobile_money", "expectedMinor": 9000, "countedMinor": 9000, "differenceMinor": 0, "differenceReason": null, "differenceNote": null }
  ]
}
```

The close **in effect** for a shop and day is the one with the highest `closeNumber`; show it with the earlier ones beneath it ("Closed again: [reason]"). `expectedMinor` is what the closing phone expected then; `differenceMinor` = counted − expected. Pre-fill the next close's "Change I started with" from the latest close's `startingCashMinor`. Never changed, so a row never comes twice except when re-pulled from 0.

**`debtWriteOff`** (owner and managers): `{ "id", "customerId", "amountMinor", "reason", "note", "correctsDebtWriteOffId", "correctionReason", "recordedBy", "recordedAt", "receivedAt" }`. A reversal copies the original's reason and note.

**`openingDebt`** (owner and managers): `{ "id", "customerId", "amountMinor", "owedSince": "2026-10-11", "note", "correctsOpeningDebtId", "correctionReason", "recordedBy", "recordedAt", "receivedAt" }`.

## Enums and flags

| Enum | Values | Words to show |
|---|---|---|
| `language` | `en`, `tw` (from `GET /api/reference`) | English, Twi |
| payment method | `cash`, `mobile_money` (the business's `paymentMethods`) | Cash, MoMo (names from `GET /api/reference` for the business's country) |
| `role` | `owner`, `manager`, `associate` | Owner, Manager, Sales associate |
| business `status` | `active`, `closing` | (nothing), Closing on [date] |
| member `status` | `active`, `invited`, `declined`, `removed` | (nothing), Waiting for them to accept, Declined, Removed |
| product `type` | `clothing`, `shoes`, `fabric`, `other` | Clothing, Shoes, Fabric, Other |
| product `unit` | `piece`, `pair`, `set`, `dozen`, `yard`, `custom` | piece/pieces, pair/pairs, set/sets, dozen, yard/yards ("2.5 yards"), the shop's own word (`unitLabel`) |
| product warning | `WHOLESALE_ABOVE_RETAIL`, `BELOW_COST` (owner only), `PRODUCT_NAME_DUPLICATE`, `SIZE_LABEL_DUPLICATE` | See `product.upsert` and `size.upsert` |
| stock movement `type` | `opening`, `restock`, `sale`, `return_in`, `exchange_in`, `exchange_out`, `removal` (BE7 sends the first, second and last; the others come with sales and corrections) | Starting stock, Added, Sold, Returned, Exchanged in, Exchanged out, Removed |
| removal `reason` | `damaged`, `lost`, `supplier_return`, `used`, `other` | Damaged, Lost or stolen, Returned to supplier, Used or given away, Other |
| count `reason` | `damaged`, `lost_or_stolen`, `miscounted_before`, `other` | Damaged, Lost or stolen, Miscounted before, Other |
| movement flag | `belowZeroOnArrival`, `clockSkew` | "Stock was below zero when this arrived", "The phone's clock looked wrong" |
| count check (worked out) | `countCheck` | "Check this count: a sale near the count time arrived late" |
| `priceType` | `retail`, `wholesale` | Retail, Wholesale |
| write-off `reason` | `moved`, `died`, `disputed`, `other` | Moved away, Died, Disputed, Other |
| repayment flag (who sees it) | `overpaid` (owner, manager), `methodDisabled` (owner, manager), `afterDayClose` (owner, manager; since BE12), `clockSkew` (everyone who sees it) | "More than was owed: the customer is in credit", "Paid with a method that was switched off", "Arrived after the day was closed", "The phone's clock looked wrong" |
| customer warning | `CUSTOMER_PHONE_DUPLICATE` | "[name] already has this number" |
| expense category warning | `EXPENSE_CATEGORY_DUPLICATE` | "You already have a category with this name" |
| expense flag (who sees it) | `methodDisabled` (owner, manager), `afterDayClose` (owner, manager), `clockSkew` (everyone who sees it) | "Paid with a method that was switched off", "Arrived after the day was closed", "The phone's clock looked wrong" |
| reminder `channel` | `whatsapp`, `sms` | WhatsApp, SMS |
| close difference `reason` | `wrong_change`, `expense_not_recorded`, `counted_wrong`, `unknown`, `other` (with a note) | Gave wrong change, Expense not recorded, Counted wrong, Don't know, Other |
| day-close flag (who sees it) | `closedTwice` (owner, manager), `clockSkew` (owner, manager) | "Closed twice: check which count is right", "The phone's clock looked wrong" |
| things to check `type` (`GET /api/reports/day`) | `sale`, `correction`, `repayment`, `expense`, `stockMovement` (a removal), `stockCount` (flag `countCheck`), `dayClose` | Sale, Return or exchange, Repayment, Expense, Stock removed, Count to check, Day close |
| history entry `type` | `sale`, `repayment`, `repayment_reversal`, `write_off`, `write_off_reversal`, `opening_debt`, `opening_debt_reversal`, `return`, `exchange` (BE10) | Sale, Repayment, Repayment corrected, Debt written off, Write-off reversed, Owed before Shop Book, Debt brought forward corrected, Return, Exchange |
| correction `type` | `return`, `exchange` | Return, Exchange |
| correction item `direction` | `in`, `out` | Coming back, Going out |
| correction `reason` | `wrong_size`, `wrong_item`, `faulty`, `changed_mind`, `seller_mistake`, `other` | Wrong size, Wrong item, Faulty, Customer changed mind, Seller's mistake, Other |
| correction item `condition` | `restock`, `damaged` | Back in stock, Damaged |
| correction flag (who sees it) | `overReturn` (owner, manager), `refundCheck` (owner, manager), `afterReturnPeriod` (owner, manager), `methodDisabled` (owner, manager), `afterDayClose` (owner, manager), `clockSkew` (everyone who sees it); exchanges also `belowZeroOnArrival` (everyone), `belowCost` (**owner only**), `olderPrice` (owner, manager), `roundedLine` (owner, manager) | "Returned more than was sold", "Refund to check", "After return period", "Paid with a method that was switched off", "Arrived after the day was closed", "The phone's clock looked wrong", "Stock was below zero when this arrived", "Sold below cost", "Older price used", "A half-yard price was rounded" |
| sale flag (who sees it) | `belowZeroOnArrival` (everyone who sees the sale), `clockSkew` (same), `overCreditLimit` (owner, manager), `afterDayClose` (owner, manager), `belowCost` (**owner only**), `olderPrice` (owner, manager), `roundedLine` (owner, manager), `methodDisabled` (owner, manager) | "Stock was below zero when this arrived", "The phone's clock looked wrong", "Over credit limit", "Arrived after the day was closed", "Sold below cost", "Older price used", "A half-yard price was rounded", "Paid with a method that was switched off" |
