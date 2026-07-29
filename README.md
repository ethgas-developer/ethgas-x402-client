# ETHGas x402 preconfirmation client

1. Use Node.js 22 or newer.
2. Copy `.env.example` to `.env` and set `ETHEREUM_RPC_URL`, `PAYER_PRIVATE_KEY`, and `TRANSFER_TO_ADDRESS`.
3. Install dependencies with `npm install`.
4. Run `npm run preconfirm`.

The script signs a simple ETH transfer transaction for Ethereum mainnet locally, requests a 402 challenge from https://x402.ethgas.com/v1/preconfirmations, signs the x402 payment payload with the payer wallet, and submit back to the above endpoint. It does not broadcast the signed transfer itself.

`PAYER_PRIVATE_KEY` needs enough ETH for the eventual transfer and enough WETH/Permit2 authorization for the quoted x402 payment. The response and decoded payment challenge are logged; treat execution logs and the raw signed transaction as sensitive operational data.

For safety, the client rejects x402 EIP-2612 and ERC-20 approval-sponsoring extensions. It exposes only typed-data signing to the x402 SDK, so it cannot create or send a separate token-approval transaction.

## Paid-retry errors

The client first reports a server-provided reason from `PAYMENT-RESPONSE`, `PAYMENT-REQUIRED`, or the JSON error body. If a paid retry returns empty `412 Precondition Failed`, it reports the endpoint's defined reason:

`PERMIT2_ALLOWANCE_REQUIRED`: the payer has too little WETH allowance for canonical Permit2. Approve sufficient WETH to Permit2, then request a fresh preconfirmation payment. This approval is separate from the x402 typed-data signature; this client deliberately does not create it. Visit [Etherscan](https://etherscan.io/address/0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2#writeContract) to approve max amount of WETH for Permit2 [0x000000000022D473030F116dDEE9F6B43aC78BA3](https://etherscan.io/address/0x000000000022d473030f116ddee9f6b43ac78ba3)
