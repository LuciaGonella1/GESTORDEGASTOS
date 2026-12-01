const amountFormat = new Intl.NumberFormat("es-AR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function parseAmount(input) {
  if (typeof input !== "string") return NaN;
  const match = /^(-?)(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(input.trim());
  if (!match) return NaN;
  const [, sign, whole, decimal = ""] = match;
  const cents = Number(whole.replaceAll(".", "")) * 100 + Number(decimal.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > 99999999999) return NaN;
  return sign && cents ? -cents : cents;
}

export function formatAmount(cents) {
  return amountFormat.format(cents / 100);
}
