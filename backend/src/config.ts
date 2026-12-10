import "dotenv/config";

const port = Number(process.env.PORT ?? 3000);
const dexterAuthBaseUrl =
  process.env.DEXTER_AUTH_BASE_URL ?? "https://dexter-dapi.bkash.com";
const dexterReportBaseUrl =
  process.env.DEXTER_REPORT_BASE_URL ?? "https://dexter.bkash.com";
const dexterAuthUrl = new URL(dexterAuthBaseUrl);
const dexterReportUrl = new URL(dexterReportBaseUrl);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (dexterAuthUrl.protocol !== "https:" || dexterReportUrl.protocol !== "https:") {
  throw new Error("Dexter API base URLs must use HTTPS.");
}

export const config = {
  port,
  dexterAuthBaseUrl: dexterAuthUrl.origin,
  dexterReportBaseUrl: dexterReportUrl.origin,
  dexterAuthPublicKey: process.env.DEXTER_AUTH_PUBLIC_KEY ?? "",
  secureCookies: process.env.NODE_ENV === "production",
};
