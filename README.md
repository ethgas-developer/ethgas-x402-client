# ETHGas x402 preconfirmation client

1. Use Node.js 22 or newer.
2. Copy `.env.example` to `.env` and set `ETHEREUM_RPC_URL`, `PAYER_PRIVATE_KEY`, and `TRANSFER_TO_ADDRESS`.
3. Install dependencies with `npm install`.
4. Run `npm run preconfirm`.

The script signs an Ethereum mainnet transaction locally, requests a 402 challenge from `PRECONFIRMATION_URL`, signs the x402 payment payload with the payer wallet, and retries the request. It does not broadcast the signed transfer itself.

`PAYER_PRIVATE_KEY` needs enough ETH for the eventual transfer and enough WETH/Permit2 authorization for the quoted x402 payment. The response and decoded payment challenge are logged; treat execution logs and the raw signed transaction as sensitive operational data.

For safety, the client rejects x402 EIP-2612 and ERC-20 approval-sponsoring extensions. It exposes only typed-data signing to the x402 SDK, so it cannot create or send a separate token-approval transaction.
