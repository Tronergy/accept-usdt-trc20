# Accept USDT (TRC-20) in your own app

![The invoice page: amount, address, QR code and status](docs/screen.png)

A small web app for people who want to be paid in USDT on TRON, without a payment company.

- **Invoice page:** a link with the amount, address and QR code. It turns to "Paid" by itself.
- **Pay people:** paste a list of names, addresses and amounts. You pay from your own wallet, and the app ticks off each payment when it is final on TRON.
- **No private key.** The app knows only your public address. The USDT goes straight to your wallet, and nobody else holds it.
- **For your own shop too:** create invoices with one HTTP request and run your code when one is paid.

Made for Replit, Cursor, Claude Code, Codex and similar tools: [AGENTS.md](AGENTS.md) tells a coding assistant what it can change and what it must leave alone.

## Try it

[Open the demo in StackBlitz](https://stackblitz.com/github/Tronergy/accept-usdt-trc20/tree/main). Wait for the server to start, then choose **Open Preview in new tab**. If prompted, select **Connect to Project**. Sign in with the temporary password printed in the terminal. Create an invoice, open it and choose **Simulate the payment**. No real funds are involved.

To run locally, use Node.js 22 or newer.

```sh
git clone https://github.com/Tronergy/accept-usdt-trc20.git
cd accept-usdt-trc20
npm install
npm start
```

Open http://localhost:3000 and sign in with the password from the terminal. Without settings it is a demo: you can make an invoice and simulate its payment, and no real address is shown. The demo does not run `src/on-paid.js`.

On Replit, open [replit.com/import](https://replit.com/import), choose GitHub and paste the address of this repository.

Or tell your coding assistant:

> Clone https://github.com/Tronergy/accept-usdt-trc20, read AGENTS.md, start the demo and show me one paid invoice. Then help me set RECEIVE_ADDRESS and ADMIN_PASSWORD. Never ask me for a private key.

## Take real payments

Set these as secrets of your host, or in a file named `.env`. All settings are in [.env.example](.env.example).

| Setting | What it is |
|---|---|
| `RECEIVE_ADDRESS` | Your TRON address, from your own wallet. Best is one that receives nothing else |
| `ADMIN_PASSWORD` | At least 12 characters |
| `DATABASE_URL` | PostgreSQL. Needed on hosts that delete files at each deploy, such as Replit deployments. Without it the data is in the folder `data` |
| `TRONGRID_API_KEY` | Optional and free. Payments are found faster |

Then make an invoice for 1 USDT and pay it yourself before a customer does.

## Create invoices from your shop

Set `API_TOKEN` to a random text of at least 24 characters.

```sh
curl -X POST https://YOUR-APP/api/invoices \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Order 1042","amount":"25.00","reference":"1042","hours":2}'
```

The answer has `payPath`, the page for your customer. The same `reference` always gives the same invoice, so you can repeat the request after an error. Put what should happen after the payment into [src/on-paid.js](src/on-paid.js).

## What you should know

- **Each invoice has its own amount**, for example 25.014 for a price of 25. A USDT transfer has no field for a message, so the last digits show which invoice it pays. Up to 90 invoices with the same price can wait at once.
- **Some exchanges round the amount or take their fee from it.** Such a payment is shown to you under "Payments without an invoice", and you choose where it belongs.
- **A payment counts when it is final**, usually after about a minute.
- **USDT payments cannot be taken back.** For a refund you send a new payment. Ask the customer for an address, because the sending address can belong to an exchange.
- **Your host has to run.** If it sleeps, payments are found when somebody opens the invoice or your desk.
- Style the pages as you like in `public/`. The fonts Archivo and Martian Mono are under the SIL Open Font License, texts beside the files.
- You are responsible for taxes and the rules in your country.

## The network fee

The sender of a USDT transfer pays the TRON network in TRX. A transfer needs 64,285 energy if the recipient holds USDT, and 130,285 if it holds none. Without energy, the wallet burns TRX for it. The app reads both live, and shows the cost before you or your customer pay. **Keep a little USDT on your receiving address:** then your customers need about half the energy.

Renting the energy first is usually cheaper than burning TRX. The app shows the live price of Tronergy and a link to order. We are Tronergy: we wrote this app and we sell that energy. Set `FEE_PROVIDER=none` to hide it, or add another seller in [src/fee-provider.js](src/fee-provider.js). Everything else works the same without us. The app sends us no invoices and no names. It asks our public price address for a price, and an order link holds the two TRON addresses of the transfer.

## Built with

[Hono](https://hono.dev), [PGlite](https://pglite.dev) or PostgreSQL, [qrcode](https://github.com/soldair/node-qrcode) and [tron-tx-verdict](https://github.com/Tronergy/tron-tx-verdict), which checks on two TRON nodes that a payment is final and exact. `npm test` runs all tests without the network.

If you need more coins or a plugin for a shop system, look at [Bitcart](https://github.com/bitcart/bitcart) or [BTCPay Server with the USDT plugin](https://github.com/btcpayserver-tether/BTCPayServer.Plugins.USDt).

MIT licence.
