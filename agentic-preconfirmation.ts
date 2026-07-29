import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { ExactEvmScheme, toClientEvmSigner } from "@x402/evm";
import { appendPaymentIdentifierToExtensions } from "@x402/extensions/payment-identifier";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  isAddress,
  keccak256,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { MAX_PAYMENT_AMOUNT, NETWORK } from "./lib/constants.js";
import "dotenv/config";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function privateKeyFromEnv(): Hex {
  const name = process.env.PAYER_PRIVATE_KEY_ENV?.trim() || "PAYER_PRIVATE_KEY";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new Error("PAYER_PRIVATE_KEY_ENV must name a valid environment variable");

  const value = requiredEnv(name);
  if (!/^0x[0-9a-fA-F]{64}$/.test(value))
    throw new Error(`${name} must be a 32-byte 0x-prefixed hex value`);
  return value as Hex;
}

function transferRecipient(): Hex {
  const value = requiredEnv("TRANSFER_TO_ADDRESS");
  if (!isAddress(value))
    throw new Error("TRANSFER_TO_ADDRESS must be a valid Ethereum address");
  return getAddress(value);
}

function transferValue(): bigint {
  const value = process.env.TRANSFER_VALUE_WEI?.trim() || "1";
  if (!/^[1-9][0-9]*$/.test(value))
    throw new Error("TRANSFER_VALUE_WEI must be a positive integer");
  return BigInt(value);
}

function preconfirmationUrl(): string {
  const url = new URL("https://x402.ethgas.com/v1/preconfirmations");
  return url.toString();
}

async function responseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function logRequest(url: string): void {
  const { host, pathname, search } = new URL(url);
  console.error(`Request: host=${host} endpoint=${pathname}${search}`);
}

function logResponse(response: Response, body: unknown): void {
  console.error(
    `Response: HTTP ${response.status} ${response.statusText}: ${JSON.stringify(body)}`,
  );
}

function decodeBase64Json(encoded: string): unknown | undefined {
  try {
    return JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failureReasonFromPayload(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;

  const error = payload.error;
  if (typeof error === "string" && error) return error;
  if (isRecord(error)) return failureReasonFromPayload(error);

  const code =
    typeof payload.errorReason === "string"
      ? payload.errorReason
      : typeof payload.code === "string"
        ? payload.code
        : undefined;
  const message =
    typeof payload.errorMessage === "string"
      ? payload.errorMessage
      : typeof payload.message === "string"
        ? payload.message
        : undefined;
  return [code, message].filter(Boolean).join(": ") || undefined;
}

function paymentFailureReason(response: Response, body: unknown): string | undefined {
  for (const name of ["payment-response", "payment-required"]) {
    const encoded = response.headers.get(name);
    if (!encoded) continue;
    const reason = failureReasonFromPayload(decodeBase64Json(encoded));
    if (reason) return reason;
  }
  return failureReasonFromPayload(body);
}

function fallbackFailureReason(status: number): string | undefined {
  if (status === 412) {
    return (
      "PERMIT2_ALLOWANCE_REQUIRED: the payer's WETH allowance to canonical " +
      "Permit2 is too small; approve sufficient WETH to Permit2, then retry"
    );
  }
  return undefined;
}

function rejectApprovalSponsoringExtensions(extensions: object | undefined): void {
  for (const extension of [
    "eip2612GasSponsoring",
    "erc20ApprovalGasSponsoring",
  ]) {
    if (extensions && Object.hasOwn(extensions, extension)) {
      throw new Error(`Refusing unsupported x402 extension: ${extension}`);
    }
  }
}

function rejectPaymentsOverLimit(
  accepts: readonly { amount: string }[],
  maximumAmount: bigint,
): void {
  for (const { amount } of accepts) {
    if (!/^(0|[1-9][0-9]*)$/.test(amount))
      throw new Error("x402 payment amount must be a non-negative integer");
    if (BigInt(amount) > maximumAmount)
      throw new Error(
        `x402 payment amount ${amount} exceeds MAX_PAYMENT_AMOUNT ${maximumAmount}`,
      );
  }
}

async function main() {
  const rpcUrl = requiredEnv("ETHEREUM_RPC_URL");
  const account = privateKeyToAccount(privateKeyFromEnv());
  const transport = http(rpcUrl);
  const publicClient = createPublicClient({ chain: mainnet, transport });
  const walletClient = createWalletClient({
    account,
    chain: mainnet,
    transport,
  });

  const chainId = await publicClient.getChainId();
  if (chainId !== mainnet.id)
    throw new Error(`ETHEREUM_RPC_URL returned chain ID ${chainId}; expected 1`);

  const request = await walletClient.prepareTransactionRequest({
    account,
    chain: mainnet,
    to: transferRecipient(),
    value: transferValue(),
    data: "0x",
  });
  const rawSignedTransaction = await walletClient.signTransaction(request);
  const transactionHash = keccak256(rawSignedTransaction);
  const url = preconfirmationUrl();
  const body = JSON.stringify({ rawSignedTransaction });
  const requestInit: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  };

  console.error(`Created signed ETH transfer ${transactionHash}`);
  logRequest(url);
  const unpaidResponse = await fetch(url, requestInit);
  const unpaidBody = await responseBody(unpaidResponse);
  logResponse(unpaidResponse, unpaidBody);
  if (unpaidResponse.status !== 402) {
    throw new Error(
      `Expected HTTP 402, received ${unpaidResponse.status}: ${JSON.stringify(unpaidBody)}`,
    );
  }
  const paymentRequiredHeader = unpaidResponse.headers.get("payment-required");
  console.error(
    `Decoded PAYMENT-REQUIRED:\n${JSON.stringify(
      paymentRequiredHeader && decodeBase64Json(paymentRequiredHeader),
      null,
      2,
    )}`,
  );

  // Keep only typed-data signing. The omitted optional capabilities prevent the
  // SDK from creating EIP-2612 permits or signed ERC-20 approval transactions.
  const signerCapabilities = toClientEvmSigner(account);
  const signer = {
    address: signerCapabilities.address,
    signTypedData: signerCapabilities.signTypedData,
  };
  const coreClient = new x402Client().register(
    NETWORK,
    new ExactEvmScheme(signer),
  );
  const httpClient = new x402HTTPClient(coreClient);
  const paymentRequired = httpClient.getPaymentRequiredResponse(
    (name) => unpaidResponse.headers.get(name),
    unpaidBody,
  );
  rejectApprovalSponsoringExtensions(paymentRequired.extensions);
  rejectPaymentsOverLimit(paymentRequired.accepts, MAX_PAYMENT_AMOUNT);

  const extensions = paymentRequired.extensions ?? {};
  appendPaymentIdentifierToExtensions(extensions);
  paymentRequired.extensions = extensions;

  const paymentPayload = await httpClient.createPaymentPayload(paymentRequired);
  const paymentHeaders = httpClient.encodePaymentSignatureHeader(paymentPayload);
  logRequest(url);
  const paidResponse = await fetch(url, {
    ...requestInit,
    headers: {
      ...requestInit.headers,
      ...paymentHeaders,
    },
  });
  const paidBody = await responseBody(paidResponse);
  logResponse(paidResponse, paidBody);

  if (!paidResponse.ok) {
    const paymentError =
      paymentFailureReason(paidResponse, paidBody) ??
      fallbackFailureReason(paidResponse.status) ??
      "the server provided no x402 or application error code";
    throw new Error(
      `Paid retry failed: HTTP ${paidResponse.status} ${paidResponse.statusText}. Reason: ${paymentError}. Response: ${JSON.stringify(paidBody)}`,
    );
  }

  const settlement = httpClient.getPaymentSettleResponse((name) =>
    paidResponse.headers.get(name),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
