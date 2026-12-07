export function newRuleId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function ensureRuleIds(rules) {
  const used = new Set();
  return rules.map(rule => {
    let { id } = rule;
    while (id == null || id === '' || used.has(String(id))) id = newRuleId();
    used.add(String(id));
    return { ...rule, id };
  });
}
