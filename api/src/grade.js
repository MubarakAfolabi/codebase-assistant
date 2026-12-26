// Grades one evaluation result.
//   answerable question: "correct" = ok and a cited file is one of the expected files;
//                        "wrong" = ok but cites none of them; "refused" = not_sure or unverified.
//   not-covered question: "correct" = not_sure or unverified; "made_up" = ok.
export function gradeResult(question, result) {
  const answered = result.status === "ok";
  if (question.covered === false) return answered ? "made_up" : "correct";
  if (!answered) return "refused";
  const cited = (result.sources ?? []).map((s) => s.path);
  return question.files.some((f) => cited.includes(f)) ? "correct" : "wrong";
}

export function summarise(rows) {
  const count = (g, covered) =>
    rows.filter((r) => r.grade === g && (r.covered !== false) === covered)
      .length;
  const answerable = rows.filter((r) => r.covered !== false).length;
  const notCovered = rows.length - answerable;
  return {
    answerable,
    correct: count("correct", true),
    wrong: count("wrong", true),
    refused: count("refused", true),
    notCovered,
    declinedOk: count("correct", false),
    madeUp: count("made_up", false),
  };
}
