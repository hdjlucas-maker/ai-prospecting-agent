const digitsOnly = value => String(value ?? "").replace(/\D/g, "");

export function normalizeBrazilianPhone(value) {
  let digits = digitsOnly(value);

  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }

  if (digits.length !== 10 && digits.length !== 11) return null;

  const areaCode = Number(digits.slice(0, 2));
  const subscriber = digits.slice(2);

  if (areaCode < 11 || areaCode > 99) return null;
  if (subscriber.length === 9 && subscriber[0] !== "9") return null;
  if (subscriber.length === 8 && !/^[2-5]/.test(subscriber)) return null;

  return "55" + digits;
}

export function buildWhatsAppUrl(phone, message = "") {
  const normalized = normalizeBrazilianPhone(phone);
  if (!normalized) return null;

  const text = String(message);
  return "https://wa.me/" + normalized + (text ? "?text=" + encodeURIComponent(text) : "");
}
