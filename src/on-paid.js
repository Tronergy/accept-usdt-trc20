// Put your own code here: unlock an account, send a file, write an e-mail.
//
// It runs after the payment is final on TRON. If it throws, or the app stops in the middle, it runs again
// later, also when it takes longer than a minute. So it must be safe to run twice for the same invoice.id.

/** The demo only says what would happen. A simulated payment never runs your code. */
export async function onPaidInDemo(invoice) {
  console.log(`DEMO, no real payment: onPaid would run now for ${invoice.title}, ${invoice.amount} USDT`)
}

export async function onPaid(invoice) {
  console.log(`Paid: ${invoice.title}, ${invoice.amount} USDT, reference ${invoice.reference ?? 'none'}, transaction ${invoice.paidTx}`)
}
