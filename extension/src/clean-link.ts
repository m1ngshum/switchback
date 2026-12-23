const trackingKeys = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
  "fbclid", "gclid", "dclid", "msclkid", "twclid", "ttclid", "igshid",
  "mc_cid", "mc_eid"
]);

const signatureKeys = new Set([
  "sig", "signature", "signed", "token", "access_token", "auth", "hmac", "hash",
  "expires", "policy", "key-pair-id", "awsaccesskeyid", "googleaccessid"
]);

export function cleanLink(original: string) {
  const fragmentAt = original.indexOf("#");
  const queryEnd = fragmentAt < 0 ? original.length : fragmentAt;
  const queryAt = original.indexOf("?");
  const unchanged = {url: original, removed: [] as string[], protected: false};
  if (queryAt < 0 || queryAt > queryEnd) return unchanged;

  const query = original.slice(queryAt + 1, queryEnd);
  const fields = query.split("&");
  let keys: string[];
  try {
    keys = fields.map(field => decodeURIComponent(field.split("=", 1)[0]).toLowerCase());
  } catch {
    return {...unchanged, protected: true};
  }
  // Refuse to rewrite ambiguous queries and recognizable signed or access links.
  if (query.includes(";") || keys.some(key =>
    signatureKeys.has(key) || key.startsWith("x-amz-") || key.startsWith("x-goog-")
  )) return {...unchanged, protected: true};

  const removed = [...new Set(keys.filter(key => trackingKeys.has(key)))];
  if (removed.length === 0) return unchanged;
  const retained = fields.filter((_, index) => !trackingKeys.has(keys[index]));
  const suffix = retained.length > 0 ? "?" + retained.join("&") : "";
  return {url: original.slice(0, queryAt) + suffix + original.slice(queryEnd), removed, protected: false};
}
