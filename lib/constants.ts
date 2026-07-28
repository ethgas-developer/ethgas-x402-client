/** x402 network identifier for Ethereum mainnet. */
export const NETWORK = "eip155:1" as const;

/**
 * Maximum x402 payment in the payment token's smallest unit (wei for WETH).
 * Zero fails closed: no paid request is accepted until this source constant is
 * deliberately raised to an appropriate ceiling.
 */
export const MAX_PAYMENT_AMOUNT = 1000000000000000000n;
