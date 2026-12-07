/**
 * Return the requested language when it is present, otherwise use the other
 * stored language. Database menu content is user-managed, so UI translations
 * must never depend on item IDs or a frontend translation map.
 */
export function getLocalizedText(record, englishField, hindiField, language = 'en') {
  const english = readText(record?.[englishField]);
  const hindi = readText(record?.[hindiField]);

  if (language === 'hi') return hindi || english;
  return english || hindi;
}

export function matchesLocalizedSearch(record, fields, query) {
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;

  return fields.some((field) =>
    readText(record?.[field]).toLocaleLowerCase().includes(normalizedQuery)
  );
}

function readText(value) {
  return typeof value === 'string' ? value.trim() : '';
}
