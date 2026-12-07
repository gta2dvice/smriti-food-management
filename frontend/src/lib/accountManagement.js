export function normalizeEmailAddress(value) {
  return String(value || '').trim().toLowerCase();
}

export function isValidEmailAddress(value) {
  const email = normalizeEmailAddress(value);
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
