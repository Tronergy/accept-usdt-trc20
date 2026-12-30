# Rules for coding assistants

This app takes USDT (TRC-20) payments to the owner's wallet and helps them pay people. Real money depends on it. Run `npm test` before and after every change. The tests use a chain in memory and never touch the network.

## Never

1. **Never add a private key, a seed phrase or signing.** The app knows only public addresses. That is why a break-in cannot empty a wallet. If the owner wants automatic payouts, build a separate service with its own small wallet and say what can go wrong.
2. **Never mark an invoice or payout as paid without `chain.verify()`.** Not from a customer's message, a screenshot, a transaction ID alone or the TronGrid list. The only other way is `invoices.assign()`, where the owner decides which invoice a payment belongs to. Call `watcher.confirm()` before it.
3. **Never use floats for money.** Amounts are BigInt millionths of a USDT. Read them with `parseUsdt`, show them with `formatUsdt`. Never use `Number(amount)` or `parseFloat`.
4. **Never change the amount that the customer sees.** The last digits find the invoice. Do not round, shorten or reformat it, and keep the copy button.
5. **Never make `RECEIVE_ADDRESS` or `PAYOUT_ADDRESS` editable in the web page.** Someone with the password could send all payments to themselves.
6. **Never take away the unique indexes, the `received` table or the time a used amount stays reserved** (`HOLD`). They stop one payment from counting twice or for the wrong invoice.
7. **Never turn "could not read" into "not paid" or into zero.** Show that it is unknown and try again. Fees are `null` when they are unknown.
8. Never put text from people into `innerHTML`. Use `el()` or `textContent`.
9. Never write secrets into code, logs or the browser. They belong in the host's secrets, see `.env.example`.

## Where to change what

| The owner wants | Change |
|---|---|
| Something to happen after a payment | `src/on-paid.js`. It can run twice for one invoice, so make it safe to repeat |
| Another look | `public/`. Keep the element IDs, or change the script with them |
| Another language | The texts are in `public/*.html`, `public/*.js` and the error messages in `src/` |
| Invoices from their own shop | `POST /api/invoices`, see README. Always send `reference`, the order number |
| Another seller of energy, or none | `src/fee-provider.js`, or `FEE_PROVIDER=none` |
| Another network or token | `NETWORKS` in `src/config.js`. This code expects 6 decimals |
| New data | Add to `SCHEMA` in `src/db.js`. Only add: old databases stay in use. The same SQL must run on PostgreSQL and PGlite |

## How a payment is found

1. `invoices.create` gives the invoice its own amount, the price plus 0.001 to 0.099, never a round cent.
2. `watcher.js` reads the confirmed transfers from TronGrid. This only proposes a payment.
3. `chain.verify` asks the nodes if the transaction is final and moved exactly this amount.
4. `invoices.settle` saves the transaction ID and the invoice in one database transaction.
5. `onPaid` runs. If it fails, it runs again.

Payouts work the same way: the owner sends from their own wallet, and the app finds the transfer.

## Before you say that it works

- `npm test` passes, and new money logic has a test that fails without your change.
- You opened the demo (`npm start` without `RECEIVE_ADDRESS`), made an invoice and simulated its payment.
- Tell the owner to try one small real payment before customers use it. Do not send money yourself.
