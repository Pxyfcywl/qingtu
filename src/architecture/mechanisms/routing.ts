// Mirrors the official noaux_tc selection rule. These arrays contain affinity
// scores after sigmoid, before the selection-only correction bias.
export function routeExperts(affinity: number[], bias: number[], config = { experts: 256, groups: 8, keptGroups: 4, topK: 8, routeScale: 2.5 }) {
  const selection = affinity.map((score, e) => score + (bias[e] ?? 0));
  const descending = (scores: number[], ids: number[]) =>
    ids.sort((a, b) => scores[b] - scores[a] || a - b);
  const width = config.experts / config.groups;
  const groupScores = Array.from({ length: config.groups }, (_, g) =>
    descending(
      selection,
      Array.from({ length: width }, (_, e) => g * width + e),
    )
      .slice(0, 2)
      .reduce((sum, e) => sum + selection[e], 0),
  );
  const groups = descending(
    groupScores,
    Array.from({ length: config.groups }, (_, g) => g),
  ).slice(0, config.keptGroups);
  const ids = descending(
    selection,
    groups.flatMap((g) => Array.from({ length: width }, (_, e) => g * width + e)),
  ).slice(0, config.topK);
  const total = ids.reduce((sum, e) => sum + affinity[e], 0);
  return {
    selection,
    groupScores,
    groups,
    ids,
    coefficients: ids.map((e) => total > 0 ? (config.routeScale * affinity[e]) / total : 0),
  };
}
