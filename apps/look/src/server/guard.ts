/// What Open HeyClicky never pictures or fetches. Ported from Smart Jelly's
/// guard.rs: its protected apps (password managers), crypto wallets and
/// exchanges, and the banking, crypto and identity-document sites it never
/// reads. Lists, as the original keeps them: these are names of apps and
/// sites, not a reading of what someone meant.

/// Password managers and similar apps whose screens are never read.
const PROTECTED_APPS = ["1Password", "1Password 7", "1Password 8", "Bitwarden", "Vault", "KeePassXC", "LastPass", "Keychain Access"];

/// Wallets and exchanges, by their app's name.
const CRYPTO_APPS = [
  "Ledger Live", "Ledger Wallet", "Trezor Suite", "Exodus", "Electrum", "Sparrow", "Wasabi Wallet", "BlueWallet",
  "Atomic Wallet", "Bitcoin Core", "Feather Wallet", "Monero GUI Wallet", "Coinbase", "Coinbase Wallet", "Binance",
  "Kraken", "Kraken Pro", "OKX", "Bybit", "KuCoin", "Bitget", "Crypto.com", "Phantom", "MetaMask", "Trust Wallet",
  "Rabby Wallet", "Rainbow", "Zerion", "Frame", "Keplr", "Backpack", "Uniswap", "WazirX", "CoinDCX", "CoinSwitch",
  "ZebPay", "Mudrex", "Giottus", "Bitbns", "Unocoin",
];

const BANKING_HOSTS = [
  "chase.com", "wellsfargo.com", "citi.com", "barclays.co.uk", "barclays.com", "hsbc.com", "hsbc.co.in", "hsbc.co.uk",
  "kotak.com", "onlinesbi.sbi", "sbi.co.in", "americanexpress.com", "capitalone.com", "discover.com", "schwab.com",
  "fidelity.com", "vanguard.com", "robinhood.com", "coinbase.com", "binance.com", "zerodha.com", "groww.in", "upstox.com",
  "revolut.com", "wise.com", "monzo.com", "n26.com", "paypal.com", "billdesk.com", "payu.in", "ccavenue.com",
  "paytm.com", "phonepe.com", "checkout.stripe.com", "checkout.razorpay.com", "api.razorpay.com", "cred.club",
];

const CRYPTO_HOSTS = [
  "binance.com", "kraken.com", "okx.com", "bybit.com", "kucoin.com", "gemini.com", "bitget.com", "gate.io", "htx.com",
  "mexc.com", "bitfinex.com", "bitstamp.net", "wazirx.com", "zebpay.com", "mudrex.com", "giottus.com", "bitbns.com",
  "metamask.io", "phantom.app", "phantom.com", "rabby.io", "rainbow.me", "zerion.io", "ledger.com", "trezor.io",
  "exodus.com", "electrum.org", "keplr.app", "backpack.app", "safe.global", "uniswap.org", "pancakeswap.finance",
  "1inch.io", "curve.fi", "aave.com", "lido.fi", "jup.ag", "raydium.io", "hyperliquid.xyz", "pump.fun",
  "polymarket.com", "opensea.io", "blur.io", "magiceden.io", "etherscan.io", "bscscan.com", "solscan.io",
  "polygonscan.com", "arbiscan.io", "basescan.org", "blockchain.com", "mempool.space", "blockstream.info",
  "dexscreener.com", "dextools.io", "debank.com", "walletconnect.com", "reown.com", "binance.us", "mudrex.co",
];

const DOCUMENT_HOSTS = ["uidai.gov.in", "digilocker.gov.in", "incometax.gov.in", "passportindia.gov.in", "onlineservices.proteantech.in", "ssa.gov"];

function cryptoApp(name: string): boolean {
  if (CRYPTO_APPS.some((a) => a.toLowerCase() === name.toLowerCase())) return true;
  const lower = name.toLowerCase();
  return lower.includes("wallet") || lower.includes("crypto") || lower.includes("bitcoin");
}

/// Whether an app is one Open HeyClicky never pictures, by its name.
export function neverReadApp(name: string): boolean {
  const n = name.trim();
  if (!n) return false;
  return PROTECTED_APPS.some((p) => p.toLowerCase() === n.toLowerCase()) || cryptoApp(n);
}

/// The app a shared screen belongs to, by what the browser calls it: a
/// window's title often leads with or ends with its app ("1Password -
/// Vault"), so each part is checked as an app name. Null when it is fine.
export function neverReadShare(label: string): string | null {
  const parts = [label, ...label.split(/\s[-–—|:]\s/)].map((p) => p.trim()).filter(Boolean);
  return parts.find((p) => neverReadApp(p)) ?? null;
}

function urlHost(url: string): string | null {
  const rest = url.includes("://") ? url.slice(url.indexOf("://") + 3) : url;
  const host = (rest.split(/[/?#]/)[0] ?? "").split("@").pop()!.split(":")[0].toLowerCase();
  return host || null;
}

const onList = (host: string, list: string[]) => list.some((d) => host === d || host.endsWith(`.${d}`));

/// A banking site, by its address.
export function bankingUrl(url: string): boolean {
  const host = urlHost(url);
  if (!host) return false;
  const labels = host.split(".");
  const bankInHost = labels.slice(0, -1).some((l) => l.includes("bank"));
  return bankInHost || labels[0] === "netbanking" || onList(host, BANKING_HOSTS);
}

/// A crypto site, by its address.
export function cryptoUrl(url: string): boolean {
  const host = urlHost(url);
  if (!host) return false;
  const named = host.split(".").slice(0, -1).some((l) => l.includes("crypto") || l.includes("wallet") || l.includes("coin") || l.includes("bitcoin"));
  return named || onList(host, CRYPTO_HOSTS);
}

/// Any site Open HeyClicky never reads: banking, crypto or identity documents.
export function neverReadUrl(url: string): boolean {
  const host = urlHost(url);
  return bankingUrl(url) || cryptoUrl(url) || (!!host && onList(host, DOCUMENT_HOSTS));
}
